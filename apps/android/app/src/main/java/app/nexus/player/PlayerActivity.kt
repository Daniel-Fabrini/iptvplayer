package app.nexus.player

import android.app.PictureInPictureParams
import android.graphics.Rect
import androidx.annotation.RequiresApi
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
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
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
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
    /** Where to resume after the activity was stopped (background, lock screen) or recreated. */
    private var savedIndex: Int? = null
    private var savedPositionMs: Long = C.TIME_UNSET

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val raw = intent.getStringExtra(EXTRA_REQUEST)
        request = runCatching { PlayRequest.parse(raw ?: "") }.getOrElse { finish(); return }
        savedInstanceState?.let {
            savedIndex = it.getInt(STATE_INDEX, request.index)
            savedPositionMs = it.getLong(STATE_POSITION, C.TIME_UNSET)
        }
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
        findViewById<Button>(R.id.exit_player).setOnClickListener { finish() }
        findViewById<Button>(R.id.quality).setOnClickListener { showQualityDialog() }
        findViewById<Button>(R.id.channels).setOnClickListener { showChannelDialog() }
        findViewById<Button>(R.id.channels).visibility = if (request.live && request.items.size > 1) View.VISIBLE else View.GONE
        aspectButton.setOnClickListener { cycleAspect() }
        findViewById<Button>(R.id.retry).setOnClickListener { retry.reset(); reconnect() }
        findViewById<Button>(R.id.next).setOnClickListener { zap(+1) }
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
        if (!isInPictureInPictureMode) { rememberPosition(); releasePlayer() }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        rememberPosition()
        savedIndex?.let { outState.putInt(STATE_INDEX, it) }
        outState.putLong(STATE_POSITION, savedPositionMs)
    }

    private fun rememberPosition() {
        val p = player ?: return
        savedIndex = p.currentMediaItemIndex
        // Live streams always resume at the live edge; VOD resumes where it stopped.
        savedPositionMs = if (request.live) C.TIME_UNSET else p.currentPosition
    }

    /** A new play request while this activity is alive (e.g. from picture-in-picture). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = runCatching { PlayRequest.parse(intent.getStringExtra(EXTRA_REQUEST) ?: "") }.getOrNull() ?: return
        setIntent(intent)
        request = next
        savedIndex = null
        savedPositionMs = C.TIME_UNSET
        retry.reset()
        hideMessage()
        releasePlayer()
        initPlayer()
        findViewById<View>(R.id.next).visibility = if (request.items.size > 1) View.VISIBLE else View.GONE
        findViewById<View>(R.id.channels).visibility = if (request.live && request.items.size > 1) View.VISIBLE else View.GONE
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
            // Pause for calls / other apps, and when headphones are unplugged.
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        exo.addListener(listener)
        val index = resumeIndex(savedIndex, request.index, request.items.size)
        val startMs = when {
            savedIndex != null -> savedPositionMs
            else -> request.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET
        }
        exo.setMediaItems(request.items.map(::toMediaItem), index, startMs)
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
            main.removeCallbacksAndMessages(null) // a reconnect scheduled for the previous channel must not fire
            retry.reset()
            hideMessage()
            updateTitle()
        }

        override fun onPlaybackStateChanged(state: Int) {
            if (state == Player.STATE_READY) { retry.reset(); hideMessage() }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) = updatePip(isPlaying)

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
            val status = (error.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode
            when (classifyHttpStatus(status)) {
                FailureKind.ACCESS_DENIED -> { showMessage(getString(R.string.player_access_denied)); return }
                FailureKind.NOT_FOUND -> { showMessage(getString(R.string.player_not_found)); return }
                else -> Unit
            }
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

    /** Lets viewers jump directly to any channel in the current live playlist. */
    private fun showChannelDialog() {
        if (!request.live || request.items.size < 2) return
        val current = player?.currentMediaItemIndex ?: request.index
        val labels = request.items.mapIndexed { index, item ->
            val number = item.number?.let { "$it  " }.orEmpty()
            number + item.title.ifBlank { "Channel ${index + 1}" }
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(R.string.player_channels)
            .setSingleChoiceItems(labels, current) { dialog, which ->
                val p = player
                if (p != null && which in 0 until p.mediaItemCount) {
                    p.seekToDefaultPosition(which)
                    if (p.playbackState == Player.STATE_IDLE) p.prepare()
                    p.play()
                }
                dialog.dismiss()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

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
        if (player == null) return super.onKeyDown(keyCode, event)
        return when (keyCode) {
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> { zap(+1); true }
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> { zap(-1); true }
            // Android TV: with the controls hidden, D-pad up/down changes channel (live only).
            KeyEvent.KEYCODE_DPAD_UP -> if (zapAllowed()) { zap(+1); true } else super.onKeyDown(keyCode, event)
            KeyEvent.KEYCODE_DPAD_DOWN -> if (zapAllowed()) { zap(-1); true } else super.onKeyDown(keyCode, event)
            else -> super.onKeyDown(keyCode, event)
        }
    }

    /** Changes channel (wrapping) and restarts playback even if the player stopped on an error. */
    private fun zap(delta: Int) {
        val p = player ?: return
        val n = p.mediaItemCount
        if (n < 2) return
        p.seekToDefaultPosition(((p.currentMediaItemIndex + delta) % n + n) % n)
        if (p.playbackState == Player.STATE_IDLE) p.prepare()
        p.play()
    }

    private fun zapAllowed() = request.live && request.items.size > 1 && !view.isControllerFullyVisible

    /** PlayerView consumes D-pad keys to show its controls; zapping must be handled before it. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && (event.keyCode == KeyEvent.KEYCODE_DPAD_UP || event.keyCode == KeyEvent.KEYCODE_DPAD_DOWN) && zapAllowed()) {
            return onKeyDown(event.keyCode, event)
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        // The PiP window shows only the video.
        view.useController = !isInPictureInPictureMode
        findViewById<View>(R.id.top_bar).visibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
        findViewById<View>(R.id.exit_player).visibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
        if (isInPictureInPictureMode) messagePanel.visibility = View.GONE
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun pipParams(playing: Boolean): PictureInPictureParams {
        val b = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9))
        val r = Rect()
        if (view.getGlobalVisibleRect(r) && !r.isEmpty) b.setSourceRectHint(r)
        // Android 12+: going home with the gesture/button enters PiP smoothly while playing.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(playing)
        return b.build()
    }

    private fun updatePip(playing: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isFinishing) runCatching { setPictureInPictureParams(pipParams(playing)) }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Before Android 12 PiP must be requested here; from 12 on, auto-enter (above) handles it.
        if (Build.VERSION.SDK_INT in Build.VERSION_CODES.O until Build.VERSION_CODES.S && player?.isPlaying == true) {
            runCatching { enterPictureInPictureMode(pipParams(true)) }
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
        private const val STATE_INDEX = "index"
        private const val STATE_POSITION = "position"
        private val RESIZE_MODES = intArrayOf(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
        )
        private val ASPECT_LABELS = intArrayOf(R.string.aspect_fit, R.string.aspect_fill, R.string.aspect_stretch)
    }
}
