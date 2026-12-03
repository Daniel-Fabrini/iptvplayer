package app.nexus.player

import android.app.PictureInPictureParams
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder

/**
 * Native player (Media3 ExoPlayer): HLS, DASH, MPEG-TS and progressive files, adaptive bitrate,
 * manual quality limited to the renditions the stream actually offers, audio and subtitle tracks
 * (Media3 controller), aspect modes, previous/next channel via the playlist, reconnection with
 * backoff, offline detection and picture-in-picture. No DRM circumvention, no stream capture.
 */
@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {
    private lateinit var view: PlayerView
    private lateinit var title: TextView
    private lateinit var messagePanel: LinearLayout
    private lateinit var message: TextView
    private lateinit var aspectButton: Button
    private var player: ExoPlayer? = null
    private lateinit var request: PlayRequest
    private val retry = RetryPolicy()
    private val main = Handler(Looper.getMainLooper())
    private var offline = false
    private var resizeIndex = 0
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val raw = intent.getStringExtra(EXTRA_REQUEST)
        request = runCatching { PlayRequest.parse(raw ?: "") }.getOrElse { finish(); return }
        setContentView(R.layout.activity_player)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersive()

        view = findViewById(R.id.player_view)
        title = findViewById(R.id.title)
        messagePanel = findViewById(R.id.message_panel)
        message = findViewById(R.id.message)
        aspectButton = findViewById(R.id.aspect)
        val topBar = findViewById<View>(R.id.top_bar)
        view.setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> topBar.visibility = v })
        findViewById<Button>(R.id.quality).setOnClickListener { showQualityDialog() }
        aspectButton.setOnClickListener { cycleAspect() }
        findViewById<Button>(R.id.retry).setOnClickListener { retry.reset(); reconnect() }
        findViewById<Button>(R.id.next).setOnClickListener { player?.seekToNextMediaItem() }
        findViewById<Button>(R.id.next).visibility = if (request.items.size > 1) View.VISIBLE else View.GONE
    }

    override fun onStart() {
        super.onStart()
        if (player == null) initPlayer()
        registerNetwork()
    }

    override fun onStop() {
        super.onStop()
        unregisterNetwork()
        if (!isInPictureInPictureMode) releasePlayer()
    }

    private fun initPlayer() {
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true) // many providers redirect https → http
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setUserAgent(request.userAgent ?: "NEXUS/${BuildConfig.VERSION_NAME} (Android; Media3)")
        request.referrer?.let { http.setDefaultRequestProperties(mapOf("Referer" to it)) }

        val loadControl = DefaultLoadControl.Builder()
            // Live: start quickly, keep a moderate buffer to ride out network jitter.
            .setBufferDurationsMs(15_000, 50_000, 1_500, 3_000)
            .build()

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .setLoadControl(loadControl)
            .build()
        exo.addListener(listener)
        exo.setMediaItems(request.items.map(::toMediaItem), request.index, request.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET)
        exo.repeatMode = if (request.live) Player.REPEAT_MODE_ALL else Player.REPEAT_MODE_OFF
        exo.playWhenReady = true
        exo.prepare()
        view.player = exo
        player = exo
        updateTitle()
    }

    private fun toMediaItem(item: PlayItem): MediaItem {
        val b = MediaItem.Builder()
            .setUri(item.url)
            .setMediaId(item.key)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(item.title).build())
        when (detectStreamKind(item.url)) {
            StreamKind.HLS -> b.setMimeType(MimeTypes.APPLICATION_M3U8)
            StreamKind.DASH -> b.setMimeType(MimeTypes.APPLICATION_MPD)
            StreamKind.PROGRESSIVE -> Unit // ExoPlayer sniffs MPEG-TS / MP4 / MKV
        }
        if (request.live) b.setLiveConfiguration(MediaItem.LiveConfiguration.Builder().setTargetOffsetMs(10_000).build())
        return b.build()
    }

    private val listener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            retry.reset()
            hideMessage()
            updateTitle()
        }

        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_READY) { retry.reset(); hideMessage() }
        }

        override fun onPlayerError(error: PlaybackException) {
            val p = player ?: return
            if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                p.seekToDefaultPosition(); p.prepare(); return
            }
            if (offline) { showMessage(getString(R.string.player_offline)); return }
            val unsupported = error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED ||
                error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED
            if (unsupported) { showMessage(getString(R.string.player_unsupported)); return }
            val delay = retry.next()
            if (delay == null) { showMessage(getString(R.string.player_unavailable)); return }
            showMessage(getString(R.string.player_retrying, retry.attempts, retry.max), buttons = false)
            main.postDelayed({ reconnect() }, delay)
        }
    }

    private fun reconnect() {
        val p = player ?: return
        if (request.live) p.seekToDefaultPosition()
        p.prepare()
        p.play()
    }

    private fun updateTitle() {
        val item = request.items.getOrNull(player?.currentMediaItemIndex ?: request.index) ?: return
        title.text = listOfNotNull(item.number?.toString(), item.title.ifBlank { null }).joinToString("  ")
    }

    private fun showMessage(text: String, buttons: Boolean = true) {
        message.text = text
        findViewById<View>(R.id.retry).visibility = if (buttons) View.VISIBLE else View.GONE
        findViewById<View>(R.id.next).visibility = if (buttons && request.items.size > 1) View.VISIBLE else View.GONE
        messagePanel.visibility = View.VISIBLE
    }

    private fun hideMessage() { messagePanel.visibility = View.GONE }

    /** Lists only the video renditions present in the stream; "Auto" restores adaptive selection. */
    private fun showQualityDialog() {
        val p = player ?: return
        val hasVideo = p.currentTracks.groups.any { it.type == C.TRACK_TYPE_VIDEO && it.length > 0 }
        if (!hasVideo) return
        TrackSelectionDialogBuilder(this, getString(R.string.player_quality), p, C.TRACK_TYPE_VIDEO)
            .setAllowAdaptiveSelections(true)
            .setShowDisableOption(false)
            .build()
            .show()
    }

    private fun cycleAspect() {
        resizeIndex = (resizeIndex + 1) % RESIZE_MODES.size
        view.resizeMode = RESIZE_MODES[resizeIndex]
        aspectButton.setText(ASPECT_LABELS[resizeIndex])
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val p = player ?: return super.onKeyDown(keyCode, event)
        return when (keyCode) {
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> { p.seekToNextMediaItem(); true }
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> { p.seekToPreviousMediaItem(); true }
            else -> super.onKeyDown(keyCode, event)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && player?.isPlaying == true) {
            runCatching { enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build()) }
        }
    }

    private fun registerNetwork() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post { if (offline) { offline = false; hideMessage(); retry.reset(); reconnect() } }
            }

            override fun onLost(network: Network) {
                main.post { if (cm.activeNetwork == null) { offline = true; showMessage(getString(R.string.player_offline), buttons = false) } }
            }
        }
        cm.registerDefaultNetworkCallback(cb)
        networkCallback = cb
    }

    private fun unregisterNetwork() {
        val cb = networkCallback ?: return
        runCatching { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(cb) }
        networkCallback = null
    }

    private fun enterImmersive() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun releasePlayer() {
        main.removeCallbacksAndMessages(null)
        player?.removeListener(listener)
        player?.release()
        player = null
        view.player = null
    }

    override fun onDestroy() {
        releasePlayer()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_REQUEST = "app.nexus.player.REQUEST"
        private val RESIZE_MODES = intArrayOf(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
        )
        private val ASPECT_LABELS = intArrayOf(R.string.aspect_fit, R.string.aspect_fill, R.string.aspect_stretch)
    }
}
