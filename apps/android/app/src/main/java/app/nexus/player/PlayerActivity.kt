package app.nexus.player

import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import java.lang.ref.WeakReference
import android.content.res.Configuration
import android.graphics.Rect
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Rational
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.ImageView
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.Lifecycle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import java.util.Date

/**
 * Native player (Media3 ExoPlayer): HLS, DASH, MPEG-TS and progressive files, adaptive bitrate, manual
 * quality limited to the renditions the stream offers, audio and subtitle tracks, aspect modes.
 *
 * Live: debounced zapping (CH±, D-pad up/down with hidden controls, buttons, channel panel), numeric
 * entry limited to the list the web app sent, mini-guide, timeshift controls only for a real DVR window.
 * VOD: seek bar, progress reported back to the web app, autoplay of the next episode.
 * Reliability: classified errors (provider / network / player), bounded reconnects with visible
 * attempts, start timeout, live-edge recovery, decoder re-prepare then decoder fallback, offline
 * detection with automatic resume. Picture-in-picture hides every overlay.
 *
 * Nothing here logs stream URLs, header values or credentials.
 */
@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {
    private lateinit var view: PlayerView
    private lateinit var title: TextView
    private lateinit var subtitle: TextView
    private lateinit var logo: ImageView
    private lateinit var statusPanel: View
    private lateinit var statusText: TextView
    private lateinit var messagePanel: View
    private lateinit var messageTitle: TextView
    private lateinit var message: TextView
    private lateinit var zapCard: View
    private lateinit var zapNumber: TextView
    private lateinit var zapName: TextView
    private lateinit var zapHint: TextView
    private lateinit var numberBox: View
    private lateinit var numberDigits: TextView
    private lateinit var numberMessage: TextView
    private lateinit var upNext: View
    private lateinit var upNextCount: TextView
    private lateinit var upNextTitle: TextView
    private lateinit var channelScrim: View
    private lateinit var channelList: ListView
    private lateinit var channelAdapter: ChannelAdapter
    private lateinit var guideScrim: View
    private lateinit var guideList: ListView
    private lateinit var guideAdapter: GuideAdapter

    private var player: ExoPlayer? = null
    private lateinit var request: PlayRequest
    private var currentIndex = 0
    private val planner = RecoveryPlanner()
    private val zapper = ZapController(ZAP_DELAY_MS)
    private val numberEntry = NumberEntry()
    private val main = Handler(Looper.getMainLooper())
    private var offline = false
    private var resizeIndex = 0
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    /** VOD resume position (ms) after background, rotation, process death or a reconnect. */
    private var savedPositionMs: Long = C.TIME_UNSET
    /** Set after repeated decoder failures: the other decoder order, for this player session. */
    private var decoderOverride: DecoderPreference? = null
    private var dvr = false
    /** "Don't ask again" ticked in this session (also sent to the web app's settings). */
    private var externalConfirmed = false
    /** The control that opened a panel, to give focus back when it closes. */
    private var panelOpener: View? = null
    private var statusKind = StatusKind.NONE
    private var upNextIndex = -1
    private var upNextSeconds = 0
    private var inPip = false
    /** Overlays the viewer should see once picture-in-picture ends. */
    private val pipHidden = mutableSetOf<View>()
    private val timeFormat by lazy { android.text.format.DateFormat.getTimeFormat(this) }

    private enum class StatusKind { NONE, LOADING, BUFFERING, RECONNECTING, RECOVERING, OFFLINE }

    private val reconnectRunnable = Runnable { reconnect() }
    private val watchdogRunnable = Runnable {
        val p = player
        if (p != null && p.playbackState != Player.STATE_READY && p.playbackState != Player.STATE_IDLE) handleFailure(PlaybackCause.SLOW_START)
    }
    private val healthyRunnable = Runnable { if (player?.isPlaying == true) planner.healthy() }
    private val zapRunnable = object : Runnable {
        override fun run() {
            val target = zapper.poll(SystemClock.uptimeMillis())
            if (target != null) switchTo(target) else if (zapper.pending) main.postDelayed(this, 50)
        }
    }
    private val hideZapRunnable = Runnable { zapCard.visibility = View.GONE }
    private val numberCommitRunnable = Runnable { commitNumber() }
    private val hideNumberRunnable = Runnable { numberBox.visibility = View.GONE }
    private val upNextTick = object : Runnable {
        override fun run() {
            upNextSeconds--
            if (upNextSeconds <= 0) startUpNext() else { renderUpNext(); main.postDelayed(this, 1_000) }
        }
    }
    private val guideRefresh = object : Runnable {
        override fun run() {
            if (guideScrim.visibility == View.VISIBLE) { guideAdapter.notifyDataSetChanged(); main.postDelayed(this, 30_000) }
        }
    }

    /** Native strings follow the language chosen in the app (NexusBridge.setLocale), not only the device. */
    override fun attachBaseContext(newBase: Context) {
        super.attachBaseContext(PlayerSettingsStore.localized(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        request = readRequest(intent) ?: run { finish(); return }
        // One player at a time: a player left in picture-in-picture lives in its own task, so a new
        // play request starts a second instance there (singleTop only sees its own task). Close the old one.
        current?.get()?.takeIf { it !== this && !it.isFinishing }?.finish()
        current = WeakReference(this)
        currentIndex = request.index
        if (savedInstanceState != null) {
            currentIndex = resumeIndex(savedInstanceState.getInt(STATE_INDEX, request.index), request.index, request.items.size)
            savedPositionMs = savedInstanceState.getLong(STATE_POSITION, C.TIME_UNSET)
        } else if (!request.live) {
            savedPositionMs = request.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET
        }
        setContentView(R.layout.activity_player)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersive()
        bindViews()
        resizeIndex = request.prefs.aspect.ordinal.coerceIn(0, RESIZE_MODES.size - 1)
        view.resizeMode = RESIZE_MODES[resizeIndex]

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    numberEntry.isOpen -> numberBackspace()
                    guideScrim.visibility == View.VISIBLE -> hideGuide()
                    channelScrim.visibility == View.VISIBLE -> hideChannelPanel()
                    else -> finish()
                }
            }
        })
        // Keep the controls and overlays clear of a camera cutout / rounded corners (the video may use them).
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            val c = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemGestures())
            val base = (12 * resources.displayMetrics.density).toInt()
            view.findViewById<View>(R.id.nx_top)?.updatePadding(left = base + c.left, top = base + c.top, right = base + c.right)
            view.findViewById<View>(androidx.media3.ui.R.id.exo_bottom_bar)?.updatePadding(left = base + c.left, right = base + c.right, bottom = base + c.bottom)
            insets
        }
        configureControls()
    }

    private fun readRequest(intent: Intent): PlayRequest? {
        val json = PlayRequestStore.get(this, intent.getStringExtra(EXTRA_TOKEN)) ?: intent.getStringExtra(EXTRA_REQUEST) ?: return null
        return runCatching { PlayRequest.parse(json) }.getOrNull()?.takeIf { it.items.isNotEmpty() && it.index >= 0 }
    }

    private fun bindViews() {
        view = findViewById(R.id.player_view)
        statusPanel = findViewById(R.id.nx_status)
        statusText = findViewById(R.id.nx_status_text)
        messagePanel = findViewById(R.id.message_panel)
        messageTitle = findViewById(R.id.message_title)
        message = findViewById(R.id.message)
        zapCard = findViewById(R.id.nx_zap)
        zapNumber = findViewById(R.id.nx_zap_number)
        zapName = findViewById(R.id.nx_zap_name)
        zapHint = findViewById(R.id.nx_zap_hint)
        numberBox = findViewById(R.id.nx_number)
        numberDigits = findViewById(R.id.nx_number_digits)
        numberMessage = findViewById(R.id.nx_number_message)
        upNext = findViewById(R.id.nx_up_next)
        upNextCount = findViewById(R.id.nx_up_next_count)
        upNextTitle = findViewById(R.id.nx_up_next_title)
        // Controls live inside the PlayerView (layout/nexus_player_controls.xml) and fade with it.
        title = view.findViewById(R.id.nx_title)
        subtitle = view.findViewById(R.id.nx_subtitle)
        logo = view.findViewById(R.id.nx_logo)
        view.findViewById<View>(R.id.nx_back).setOnClickListener { finish() }
        view.findViewById<View>(R.id.nx_quality).setOnClickListener { showQualityDialog() }
        view.findViewById<View>(R.id.nx_channels).setOnClickListener { showChannelPanel(it) }
        view.findViewById<View>(R.id.nx_guide).setOnClickListener { showGuide(it) }
        view.findViewById<View>(R.id.nx_aspect).setOnClickListener { cycleAspect() }
        view.findViewById<View>(R.id.nx_external).setOnClickListener { openExternal() }
        view.findViewById<View>(R.id.nx_prev).setOnClickListener { zap(-1) }
        view.findViewById<View>(R.id.nx_next).setOnClickListener { zap(+1) }
        view.findViewById<View>(R.id.nx_go_live).setOnClickListener { player?.let { it.seekToDefaultPosition(); it.play() }; updateGoLive() }
        view.setControllerVisibilityListener(object : PlayerView.ControllerVisibilityListener {
            override fun onVisibilityChanged(visibility: Int) { if (visibility == View.VISIBLE) updateGoLive() }
        })
        findViewById<Button>(R.id.retry).setOnClickListener { manualRetry() }
        findViewById<Button>(R.id.next).setOnClickListener { hideMessage(); switchTo(wrapIndex(currentIndex + 1, request.items.size)) }
        findViewById<Button>(R.id.message_back).setOnClickListener { finish() }
        findViewById<Button>(R.id.nx_up_next_play).setOnClickListener { startUpNext() }
        findViewById<Button>(R.id.nx_up_next_cancel).setOnClickListener { cancelUpNext(); view.showController() }

        channelScrim = findViewById(R.id.channel_scrim)
        channelList = findViewById(R.id.channel_list)
        channelAdapter = ChannelAdapter()
        channelList.adapter = channelAdapter
        channelList.setOnItemClickListener { _, _, position, _ -> hideChannelPanel(); if (position != currentIndex) switchTo(position) }
        channelScrim.setOnClickListener { hideChannelPanel() }
        findViewById<View>(R.id.channel_close).setOnClickListener { hideChannelPanel() }

        guideScrim = findViewById(R.id.guide_scrim)
        guideList = findViewById(R.id.guide_list)
        guideAdapter = GuideAdapter()
        guideList.adapter = guideAdapter
        // Selecting another channel zaps to it without leaving the player; the playing one just closes the guide.
        guideList.setOnItemClickListener { _, _, position, _ -> hideGuide(); if (position != currentIndex) switchTo(position) }
        guideScrim.setOnClickListener { hideGuide() }
        findViewById<View>(R.id.guide_close).setOnClickListener { hideGuide() }
    }

    /**
     * Only the controls that apply: live hides seek/time unless the stream has a real DVR window,
     * channel buttons only with a list to zap through, VOD hides channel buttons and the guide.
     */
    private fun configureControls() {
        val live = request.live
        val zappable = live && request.items.size > 1
        val seekable = !live || dvr
        fun show(id: Int, visible: Boolean) { view.findViewById<View>(id)?.visibility = if (visible) View.VISIBLE else View.GONE }
        show(R.id.nx_prev, zappable)
        show(R.id.nx_next, zappable)
        show(R.id.nx_channels, zappable)
        show(R.id.nx_guide, live)
        show(R.id.nx_external, request.prefs.externalPlayer != ExternalPlayerMode.OFF)
        show(androidx.media3.ui.R.id.exo_progress, seekable)
        show(androidx.media3.ui.R.id.exo_position, seekable)
        show(androidx.media3.ui.R.id.exo_duration, !live)
        show(R.id.nx_time_separator, !live)
        show(R.id.nx_live_badge, live)
        view.setShowRewindButton(seekable)
        view.setShowFastForwardButton(seekable)
        view.setShowPreviousButton(false)
        view.setShowNextButton(false)
        val listName = if (zappable) getString(R.string.player_channel_count, request.listName ?: getString(R.string.player_all_channels), request.items.size) else ""
        view.findViewById<TextView>(R.id.nx_list_name).text = listName
        findViewById<TextView>(R.id.channel_list_name).text = listName
        findViewById<TextView>(R.id.guide_list_name).text = listName
        channelAdapter.notifyDataSetChanged()
        updateGoLive()
    }

    override fun onStart() {
        super.onStart()
        if (player == null) initPlayer()
        registerNetwork()
    }

    override fun onStop() {
        super.onStop()
        unregisterNetwork()
        if (!isInPictureInPictureMode) {
            rememberPosition()
            reportProgress()
            releasePlayer()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        rememberPosition()
        outState.putInt(STATE_INDEX, currentIndex)
        outState.putLong(STATE_POSITION, savedPositionMs)
    }

    private fun rememberPosition() {
        val p = player ?: return
        // Live streams always resume at the live edge; VOD resumes where it stopped.
        if (!request.live && p.playbackState != Player.STATE_IDLE) savedPositionMs = p.currentPosition
    }

    /** Leaves {key, positionMs, durationMs} for the web app's "Continue watching" (drained by MainActivity). */
    private fun reportProgress(finished: Boolean = false) {
        if (request.live) return
        val p = player ?: return
        val item = request.items.getOrNull(currentIndex) ?: return
        val duration = p.duration
        if (duration == C.TIME_UNSET || duration <= 0) return
        val position = if (finished) duration else p.currentPosition
        PlayerEvents.progress(item.key, position, duration)?.let { PlayerSettingsStore.queueEvent(this, it) }
    }

    /** A new play request while this activity is alive (e.g. from picture-in-picture). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = readRequest(intent) ?: return
        reportProgress()
        setIntent(intent)
        request = next
        currentIndex = next.index
        savedPositionMs = if (next.live) C.TIME_UNSET else next.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET
        planner.reset()
        zapper.cancel()
        numberEntry.cancel()
        numberBox.visibility = View.GONE
        decoderOverride = null
        dvr = false
        resizeIndex = next.prefs.aspect.ordinal.coerceIn(0, RESIZE_MODES.size - 1)
        view.resizeMode = RESIZE_MODES[resizeIndex]
        hideMessage()
        cancelUpNext()
        hideChannelPanel()
        hideGuide()
        releasePlayer()
        configureControls()
        initPlayer()
    }

    private fun initPlayer() {
        val prefs = request.prefs
        val headers = LinkedHashMap(prefs.headers)
        request.referrer?.let { if (headers.keys.none { k -> k.equals("Referer", true) }) headers["Referer"] = it }
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true) // many providers redirect https → http
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            // Settings override > provider hint (#EXTVLCOPT) > NEXUS default.
            .setUserAgent(prefs.userAgent ?: request.userAgent ?: "NEXUS/${BuildConfig.VERSION_NAME} (Android; Media3)")
            .setDefaultRequestProperties(headers)

        val b = prefs.bufferFor(request.live)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(b.minMs, b.maxMs, b.playbackMs, b.rebufferMs)
            .build()
        val renderers = DefaultRenderersFactory(this)
            .setEnableDecoderFallback(true)
            .setMediaCodecSelector(codecSelector(decoderOverride ?: prefs.decoder))

        val exo = ExoPlayer.Builder(this, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .setLoadControl(loadControl)
            // Audio focus: pauses for calls and other apps; pauses when headphones are unplugged.
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
            .setPreferredAudioLanguage(prefs.audioLanguage)
            .setPreferredTextLanguage(prefs.subtitleLanguage)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !prefs.subtitles)
            .build()
        exo.addListener(listener)
        view.player = exo
        player = exo
        val status = if (statusKind == StatusKind.RECOVERING) statusText.text.toString() else null
        playItem(resumeIndex(currentIndex, request.index, request.items.size), if (request.live) C.TIME_UNSET else savedPositionMs, status)
    }

    /** AUTO keeps Media3's order; HARDWARE / SOFTWARE put those decoders first (Media3 still falls back). */
    private fun codecSelector(pref: DecoderPreference): MediaCodecSelector = when (pref) {
        DecoderPreference.AUTO -> MediaCodecSelector.DEFAULT
        DecoderPreference.SOFTWARE -> MediaCodecSelector.PREFER_SOFTWARE
        DecoderPreference.HARDWARE -> MediaCodecSelector { mimeType, secure, tunneling ->
            MediaCodecSelector.DEFAULT.getDecoderInfos(mimeType, secure, tunneling).sortedByDescending { it.hardwareAccelerated }
        }
    }

    /**
     * Loads one item. A single MediaItem at a time: setMediaItem replaces whatever was loading, so two
     * loads never run at once, and a live stream that ends is reconnected instead of advancing.
     */
    private fun playItem(index: Int, startMs: Long, status: String? = null) {
        val p = player ?: return
        val item = request.items.getOrNull(index) ?: return
        currentIndex = index
        main.removeCallbacks(reconnectRunnable)
        main.removeCallbacks(healthyRunnable)
        cancelUpNext()
        hideMessage()
        if (dvr) { dvr = false; configureControls() }
        p.setMediaItem(toMediaItem(item), startMs)
        p.prepare()
        p.playWhenReady = true
        startWatchdog()
        showStatus(status ?: getString(R.string.player_loading), if (status != null) StatusKind.RECOVERING else StatusKind.LOADING)
        updateTitle()
        if (request.live) showZapCard(index, guideAt(item.programmes, System.currentTimeMillis()).now?.title)
    }

    /** Viewer-initiated change of item: fresh recovery budget, live edge. */
    private fun switchTo(index: Int) {
        if (index !in request.items.indices) return
        zapper.cancel()
        main.removeCallbacks(zapRunnable)
        reportProgress()
        planner.reset()
        savedPositionMs = C.TIME_UNSET
        playItem(index, C.TIME_UNSET)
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
        if (request.live) b.setLiveConfiguration(MediaItem.LiveConfiguration.Builder().setTargetOffsetMs(LIVE_TARGET_OFFSET_MS).build())
        return b.build()
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            when (state) {
                Player.STATE_READY -> {
                    main.removeCallbacks(watchdogRunnable)
                    hideStatus()
                    hideMessage()
                    main.removeCallbacks(healthyRunnable)
                    main.postDelayed(healthyRunnable, HEALTHY_AFTER_MS)
                    if (zapCard.visibility == View.VISIBLE && !zapper.pending) { main.removeCallbacks(hideZapRunnable); main.postDelayed(hideZapRunnable, 2_500) }
                    updateLiveWindow()
                }
                Player.STATE_BUFFERING -> if (statusKind == StatusKind.NONE) showStatus(getString(R.string.player_buffering), StatusKind.BUFFERING)
                Player.STATE_ENDED -> {
                    main.removeCallbacks(watchdogRunnable)
                    // A live stream has no end: treat it as a drop and reconnect.
                    if (request.live) handleFailure(PlaybackCause.STREAM_ENDED) else onVodEnded()
                }
                else -> Unit
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            updatePip(isPlaying)
            updateGoLive()
            if (!isPlaying && player?.playWhenReady == false) reportProgress()
        }

        override fun onTimelineChanged(timeline: Timeline, reason: Int) = updateLiveWindow()

        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) = updateGoLive()

        // Subtitles / quality buttons only when the stream offers a choice (no dead buttons).
        override fun onTracksChanged(tracks: Tracks) {
            view.setShowSubtitleButton(tracks.groups.any { it.type == C.TRACK_TYPE_TEXT && it.length > 0 })
            val hasVideoChoice = tracks.groups.any { it.type == C.TRACK_TYPE_VIDEO && it.length > 1 }
            view.findViewById<View>(R.id.nx_quality)?.visibility = if (hasVideoChoice) View.VISIBLE else View.GONE
        }

        override fun onPlayerError(error: PlaybackException) {
            main.removeCallbacks(watchdogRunnable)
            main.removeCallbacks(healthyRunnable)
            handleFailure(classifyPlaybackError(error.errorCode, httpStatusOf(error)))
        }
    }

    /** HTTP status of the failed request, looking a few causes deep. */
    private fun httpStatusOf(error: Throwable): Int? {
        var t: Throwable? = error
        var depth = 0
        while (t != null && depth < 4) {
            if (t is HttpDataSource.InvalidResponseCodeException) return t.responseCode
            t = t.cause
            depth++
        }
        return null
    }

    /** Applies the recovery plan: reconnect with backoff, live edge, decoder recovery, wait for network or stop. */
    private fun handleFailure(cause: PlaybackCause) {
        val p = player ?: return
        if (!request.live && p.currentPosition > 0) savedPositionMs = p.currentPosition
        when (val action = planner.onError(cause, offline)) {
            RecoveryAction.SeekToLiveEdge -> { p.seekToDefaultPosition(); p.prepare(); startWatchdog() }
            is RecoveryAction.Retry -> {
                if (p.playbackState != Player.STATE_IDLE) p.stop()
                showStatus(getString(R.string.player_reconnecting, action.attempt, action.max), StatusKind.RECONNECTING)
                main.removeCallbacks(reconnectRunnable)
                main.postDelayed(reconnectRunnable, action.delayMs)
            }
            RecoveryAction.ReprepareDecoder -> {
                showStatus(getString(R.string.player_decoder_restart), StatusKind.RECOVERING)
                reconnect()
            }
            RecoveryAction.SwitchDecoder -> {
                showStatus(getString(R.string.player_decoder_switch), StatusKind.RECOVERING)
                decoderOverride = (decoderOverride ?: request.prefs.decoder).fallback()
                // Not from inside the player's own callback.
                main.post { releasePlayer(); initPlayer() }
            }
            RecoveryAction.WaitForNetwork -> {
                if (p.playbackState != Player.STATE_IDLE) p.stop()
                showStatus(getString(R.string.player_offline), StatusKind.OFFLINE)
            }
            is RecoveryAction.GiveUp -> {
                if (p.playbackState != Player.STATE_IDLE) p.stop()
                showError(action.cause)
            }
        }
    }

    /** Prepares again: live returns to the live edge, VOD to the previous position. */
    private fun reconnect() {
        val p = player ?: return
        main.removeCallbacks(reconnectRunnable)
        if (request.live) p.seekToDefaultPosition() else if (savedPositionMs != C.TIME_UNSET) p.seekTo(savedPositionMs)
        p.prepare()
        p.play()
        startWatchdog()
    }

    private fun manualRetry() {
        planner.reset()
        hideMessage()
        showStatus(getString(R.string.player_loading), StatusKind.LOADING)
        reconnect()
    }

    private fun startWatchdog() {
        main.removeCallbacks(watchdogRunnable)
        main.postDelayed(watchdogRunnable, START_TIMEOUT_MS)
    }

    /** Timeshift controls appear only when the live stream exposes a real seekable window. */
    private fun updateLiveWindow() {
        val p = player ?: return
        if (!request.live) return
        val timeline = p.currentTimeline
        var windowMs = 0L
        if (!timeline.isEmpty && p.currentMediaItemIndex < timeline.windowCount) {
            val w = timeline.getWindow(p.currentMediaItemIndex, Timeline.Window())
            if (w.durationMs != C.TIME_UNSET) windowMs = w.durationMs
        }
        val has = hasDvrWindow(true, p.isCurrentMediaItemDynamic, p.isCurrentMediaItemSeekable, windowMs)
        if (has != dvr) { dvr = has; configureControls() }
        updateGoLive()
    }

    private fun updateGoLive() {
        val p = player
        val behind = p != null && dvr && p.isCurrentMediaItemLive && isBehindLive(p.currentLiveOffset.let { if (it == C.TIME_UNSET) -1 else it }, LIVE_TARGET_OFFSET_MS)
        view.findViewById<View>(R.id.nx_go_live)?.visibility = if (behind) View.VISIBLE else View.GONE
    }

    private fun updateTitle() {
        val item = request.items.getOrNull(currentIndex) ?: return
        title.text = item.title.ifBlank { getString(R.string.player_channel_fallback, currentIndex + 1) }
        val now = if (request.live) guideAt(item.programmes, System.currentTimeMillis()).now else null
        subtitle.text = listOfNotNull(item.number?.let { getString(R.string.player_channel_number, it) }, now?.title).joinToString(" · ")
        subtitle.visibility = if (subtitle.text.isNullOrEmpty()) View.GONE else View.VISIBLE
        logo.visibility = View.GONE
        logo.setImageDrawable(null)
        item.logo?.let { url ->
            val key = item.key
            LogoLoader.load(url) { bitmap ->
                if (bitmap != null && request.items.getOrNull(currentIndex)?.key == key) { logo.setImageBitmap(bitmap); logo.visibility = View.VISIBLE }
            }
        }
        channelAdapter.notifyDataSetChanged()
        guideAdapter.notifyDataSetChanged()
    }

    // ---------- overlays ----------

    /** Shows or hides an overlay; in picture-in-picture it stays hidden and is restored afterwards. */
    private fun setOverlay(v: View, visible: Boolean) {
        if (inPip) { if (visible) pipHidden.add(v) else pipHidden.remove(v); v.visibility = View.GONE; return }
        v.visibility = if (visible) View.VISIBLE else View.GONE
    }

    private fun showStatus(text: String, kind: StatusKind) {
        statusKind = kind
        statusText.text = text
        setOverlay(statusPanel, true)
    }

    private fun hideStatus() {
        statusKind = StatusKind.NONE
        setOverlay(statusPanel, false)
    }

    private fun showError(cause: PlaybackCause) {
        hideStatus()
        val archive = if (request.catchup) catchupFailure(cause) else null
        if (archive != null) {
            messageTitle.setText(R.string.player_error_catchup)
            message.setText(
                when (archive) {
                    CatchupFailure.REFUSED -> R.string.player_err_catchup_refused
                    CatchupFailure.GONE -> R.string.player_err_catchup_gone
                    CatchupFailure.TIMEOUT -> R.string.player_err_catchup_timeout
                    CatchupFailure.SERVER -> R.string.player_err_catchup_server
                },
            )
        } else {
            showGenericError(cause)
        }
        findViewById<View>(R.id.next).visibility = if (request.live && request.items.size > 1) View.VISIBLE else View.GONE
        setOverlay(messagePanel, true)
        view.hideController()
        findViewById<View>(R.id.retry).requestFocus()
    }

    private fun showGenericError(cause: PlaybackCause) {
        messageTitle.setText(
            when (cause.source) {
                ErrorSource.PROVIDER -> R.string.player_error_provider
                ErrorSource.NETWORK -> R.string.player_error_network
                ErrorSource.PLAYER -> R.string.player_error_player
                ErrorSource.UNKNOWN -> R.string.player_error_unknown
            },
        )
        message.setText(
            when (cause) {
                PlaybackCause.ACCESS_DENIED -> R.string.player_err_access_denied
                PlaybackCause.NOT_FOUND -> R.string.player_err_not_found
                PlaybackCause.SERVER_ERROR -> R.string.player_err_server
                PlaybackCause.BAD_MANIFEST -> R.string.player_err_bad_manifest
                PlaybackCause.STREAM_ENDED -> R.string.player_err_stream_ended
                PlaybackCause.NETWORK -> R.string.player_err_network
                PlaybackCause.SLOW_START -> R.string.player_err_slow_start
                PlaybackCause.DECODER -> R.string.player_err_decoder
                PlaybackCause.UNSUPPORTED -> R.string.player_err_unsupported
                PlaybackCause.BEHIND_LIVE_WINDOW, PlaybackCause.UNKNOWN -> R.string.player_err_unknown
            },
        )
    }

    private fun hideMessage() = setOverlay(messagePanel, false)

    /** Channel identification / switch feedback: number, name and what is on (or "Switching channel…"). */
    private fun showZapCard(index: Int, hint: String?) {
        val item = request.items.getOrNull(index) ?: return
        zapNumber.text = item.number?.toString().orEmpty()
        zapNumber.visibility = if (item.number != null) View.VISIBLE else View.GONE
        zapName.text = item.title.ifBlank { getString(R.string.player_channel_fallback, index + 1) }
        zapHint.text = hint.orEmpty()
        zapHint.visibility = if (hint.isNullOrEmpty()) View.GONE else View.VISIBLE
        main.removeCallbacks(hideZapRunnable)
        setOverlay(zapCard, true)
        main.postDelayed(hideZapRunnable, 6_000)
    }

    // ---------- zapping and numeric entry ----------

    /** Debounced: the target shows at once, playback starts after a short pause in the presses. */
    private fun zap(delta: Int) {
        if (!request.live || request.items.size < 2) return
        val target = zapper.press(currentIndex, delta, request.items.size, SystemClock.uptimeMillis())
        showZapCard(target, getString(R.string.player_switching))
        main.removeCallbacks(zapRunnable)
        main.postDelayed(zapRunnable, ZAP_DELAY_MS)
    }

    private fun zapAllowed() = request.live && request.items.size > 1 && !view.isControllerFullyVisible && !panelOpen() &&
        !numberEntry.isOpen && messagePanel.visibility != View.VISIBLE

    private fun panelOpen() = channelScrim.visibility == View.VISIBLE || guideScrim.visibility == View.VISIBLE

    private fun pressDigit(digit: Int) {
        if (!numberEntry.press(digit)) return
        main.removeCallbacks(hideNumberRunnable)
        numberMessage.visibility = View.GONE
        numberDigits.text = numberEntry.digits
        setOverlay(numberBox, true)
        main.removeCallbacks(numberCommitRunnable)
        main.postDelayed(numberCommitRunnable, request.prefs.numberTimeoutMs)
    }

    private fun numberBackspace() {
        main.removeCallbacks(numberCommitRunnable)
        if (numberEntry.backspace()) {
            numberDigits.text = numberEntry.digits
            main.postDelayed(numberCommitRunnable, request.prefs.numberTimeoutMs)
        } else {
            setOverlay(numberBox, false)
        }
    }

    /** Jumps to that number in the list the web app sent; never to a channel outside it. */
    private fun commitNumber() {
        main.removeCallbacks(numberCommitRunnable)
        val n = numberEntry.commit() ?: run { setOverlay(numberBox, false); return }
        val index = indexOfChannelNumber(request.items.map { it.number }, n)
        if (index >= 0) {
            setOverlay(numberBox, false)
            if (index != currentIndex) switchTo(index)
        } else {
            numberDigits.text = n.toString()
            numberMessage.text = getString(R.string.player_number_missing, n)
            numberMessage.visibility = View.VISIBLE
            main.postDelayed(hideNumberRunnable, 2_500)
        }
    }

    // ---------- panels ----------

    private fun showChannelPanel(opener: View?) {
        if (!request.live || request.items.size < 2) return
        hideGuide(restoreFocus = false)
        panelOpener = opener
        view.hideController()
        channelAdapter.notifyDataSetChanged()
        setOverlay(channelScrim, true)
        channelList.setItemChecked(currentIndex, true)
        channelList.setSelection((currentIndex - 3).coerceAtLeast(0))
        channelList.requestFocus()
    }

    private fun hideChannelPanel(restoreFocus: Boolean = true) {
        if (channelScrim.visibility != View.VISIBLE) return
        setOverlay(channelScrim, false)
        if (restoreFocus) restoreFocus()
    }

    private fun showGuide(opener: View?) {
        if (!request.live) return
        hideChannelPanel(restoreFocus = false)
        panelOpener = opener
        view.hideController()
        guideAdapter.notifyDataSetChanged()
        setOverlay(guideScrim, true)
        guideList.setItemChecked(currentIndex, true)
        guideList.setSelection((currentIndex - 1).coerceAtLeast(0))
        guideList.requestFocus()
        main.removeCallbacks(guideRefresh)
        main.postDelayed(guideRefresh, 30_000)
    }

    private fun hideGuide(restoreFocus: Boolean = true) {
        main.removeCallbacks(guideRefresh)
        if (guideScrim.visibility != View.VISIBLE) return
        setOverlay(guideScrim, false)
        if (restoreFocus) restoreFocus()
    }

    /** Focus goes back to the control that opened the panel (or to the player). */
    private fun restoreFocus() {
        val opener = panelOpener
        panelOpener = null
        if (opener != null) {
            view.showController()
            opener.post { opener.requestFocus() }
        } else {
            view.requestFocus()
        }
    }

    private fun toggleGuide(opener: View? = null) {
        if (guideScrim.visibility == View.VISIBLE) hideGuide() else showGuide(opener)
    }

    private fun formatSlot(p: GuideProgramme) =
        getString(R.string.player_guide_slot, timeFormat.format(Date(p.start)), timeFormat.format(Date(p.stop)), p.title)

    private inner class ChannelAdapter : BaseAdapter() {
        override fun getCount() = request.items.size
        override fun getItem(position: Int) = request.items[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.item_nx_channel, parent, false)
            val item = request.items[position]
            row.findViewById<TextView>(R.id.nx_row_number).text = item.number?.toString().orEmpty()
            row.findViewById<TextView>(R.id.nx_row_name).text = item.title.ifBlank { getString(R.string.player_channel_fallback, position + 1) }
            val playing = position == currentIndex
            row.findViewById<View>(R.id.nx_row_playing).visibility = if (playing) View.VISIBLE else View.GONE
            row.findViewById<TextView>(R.id.nx_row_name).setTextColor(getColor(if (playing) R.color.champagne else R.color.ivory))
            return row
        }
    }

    /** Mini-guide rows: only what the provider's guide says; an honest empty state otherwise. */
    private inner class GuideAdapter : BaseAdapter() {
        override fun getCount() = request.items.size
        override fun getItem(position: Int) = request.items[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.item_nx_guide, parent, false)
            val item = request.items[position]
            val playing = position == currentIndex
            val g = guideAt(item.programmes, System.currentTimeMillis())
            row.findViewById<TextView>(R.id.nx_guide_number).text = item.number?.toString().orEmpty()
            row.findViewById<TextView>(R.id.nx_guide_name).apply {
                text = item.title.ifBlank { getString(R.string.player_channel_fallback, position + 1) }
                setTextColor(getColor(if (playing) R.color.champagne else R.color.ivory))
            }
            val nowView = row.findViewById<TextView>(R.id.nx_guide_now)
            val progress = row.findViewById<ProgressBar>(R.id.nx_guide_progress)
            val nextView = row.findViewById<TextView>(R.id.nx_guide_next)
            val laterView = row.findViewById<TextView>(R.id.nx_guide_later)
            if (g.now == null && g.next == null) {
                nowView.visibility = View.VISIBLE
                nowView.text = getString(R.string.player_guide_empty)
                nowView.setTextColor(getColor(R.color.muted))
                progress.visibility = View.GONE
                nextView.visibility = View.GONE
                laterView.visibility = View.GONE
                return row
            }
            nowView.setTextColor(getColor(R.color.ivory))
            nowView.visibility = if (g.now != null) View.VISIBLE else View.GONE
            progress.visibility = if (g.now != null) View.VISIBLE else View.GONE
            g.now?.let {
                nowView.text = "${getString(R.string.player_guide_now)} · ${formatSlot(it)}"
                progress.progress = (g.progress * 1000).toInt()
            }
            nextView.visibility = if (g.next != null) View.VISIBLE else View.GONE
            g.next?.let { nextView.text = "${getString(R.string.player_guide_next)} · ${formatSlot(it)}" }
            val later = if (playing) g.later.take(4) else emptyList()
            laterView.visibility = if (later.isEmpty()) View.GONE else View.VISIBLE
            laterView.text = if (later.isEmpty()) "" else (listOf(getString(R.string.player_guide_later)) + later.map { formatSlot(it) }).joinToString("\n")
            return row
        }
    }

    // ---------- VOD: next episode ----------

    private fun onVodEnded() {
        reportProgress(finished = true)
        savedPositionMs = C.TIME_UNSET
        val next = nextAutoplayIndex(request.live, request.autoNext, currentIndex, request.items.size)
        if (next == null) { view.showController(); return }
        upNextIndex = next
        upNextSeconds = UP_NEXT_SECONDS
        upNextTitle.text = request.items[next].title
        renderUpNext()
        setOverlay(upNext, true)
        findViewById<View>(R.id.nx_up_next_play).requestFocus()
        main.removeCallbacks(upNextTick)
        main.postDelayed(upNextTick, 1_000)
    }

    private fun renderUpNext() { upNextCount.text = getString(R.string.player_next_episode_in, upNextSeconds) }

    private fun cancelUpNext() {
        main.removeCallbacks(upNextTick)
        upNextIndex = -1
        if (::upNext.isInitialized) setOverlay(upNext, false)
    }

    private fun startUpNext() {
        val next = upNextIndex
        cancelUpNext()
        if (next >= 0) switchTo(next)
    }

    // ---------- dialogs ----------

    /** Lists only the video renditions present in the stream; "Auto" restores adaptive selection. */
    private fun showQualityDialog() {
        val p = player ?: return
        val hasVideo = p.currentTracks.groups.any { it.type == C.TRACK_TYPE_VIDEO && it.length > 0 }
        if (!hasVideo) return
        TrackSelectionDialogBuilder(this, getString(R.string.player_quality), p, C.TRACK_TYPE_VIDEO)
            .setTheme(R.style.ThemeOverlay_Nexus_Dialog)
            .setAllowAdaptiveSelections(true)
            .setShowDisableOption(false)
            .build()
            .show()
    }

    private fun cycleAspect() {
        resizeIndex = (resizeIndex + 1) % RESIZE_MODES.size
        view.resizeMode = RESIZE_MODES[resizeIndex]
        Toast.makeText(this, getString(R.string.player_aspect_changed, getString(ASPECT_LABELS[resizeIndex])), Toast.LENGTH_SHORT).show()
    }

    /**
     * "Open in another app": the stream address may carry the provider's credentials, so the viewer
     * confirms first unless they opted out ("Don't ask again", sent back to the web app's settings).
     */
    private fun openExternal() {
        val item = request.items.getOrNull(currentIndex) ?: return
        when {
            request.prefs.externalPlayer == ExternalPlayerMode.OFF -> return
            request.prefs.externalPlayer == ExternalPlayerMode.DIRECT || externalConfirmed -> launchExternal(item)
            else -> {
                val content = layoutInflater.inflate(R.layout.dialog_nx_external, findViewById<ViewGroup>(android.R.id.content), false)
                val dontAsk = content.findViewById<CheckBox>(R.id.nx_external_dont_ask)
                AlertDialog.Builder(this, R.style.ThemeOverlay_Nexus_Dialog)
                    .setTitle(R.string.player_external_title)
                    .setView(content)
                    .setPositiveButton(R.string.player_external_continue) { _, _ ->
                        if (dontAsk.isChecked) {
                            externalConfirmed = true
                            PlayerSettingsStore.queueEvent(this, PlayerEvents.pref("externalPlayer", "direct"))
                        }
                        launchExternal(item)
                    }
                    .setNegativeButton(R.string.player_cancel, null)
                    .show()
            }
        }
    }

    private fun launchExternal(item: PlayItem) {
        val mime = when (detectStreamKind(item.url)) {
            StreamKind.HLS -> "application/x-mpegURL"
            StreamKind.DASH -> "application/dash+xml"
            StreamKind.PROGRESSIVE -> "video/*"
        }
        val intent = Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse(item.url), mime).putExtra("title", item.title)
        if (intent.resolveActivity(packageManager) == null) {
            Toast.makeText(this, R.string.player_external_none, Toast.LENGTH_LONG).show()
            return
        }
        try {
            startActivity(Intent.createChooser(intent, getString(R.string.player_external_chooser)))
            player?.pause()
        } catch (e: android.content.ActivityNotFoundException) {
            Toast.makeText(this, R.string.player_external_none, Toast.LENGTH_LONG).show()
        }
    }

    // ---------- keys (phones with keyboards, Android TV remotes) ----------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (inPip || player == null) return super.dispatchKeyEvent(event)
        val code = event.keyCode
        val down = event.action == KeyEvent.ACTION_DOWN
        val digit = digitOf(code)
        if (digit != null && request.live) { if (down) pressDigit(digit); return true }
        if (numberEntry.isOpen) {
            when (code) {
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> { if (down) commitNumber(); return true }
                KeyEvent.KEYCODE_DEL, KeyEvent.KEYCODE_BACK -> { if (down) numberBackspace(); return true }
            }
        }
        when (code) {
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> if (request.live) { if (down) zap(+1); return true }
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> if (request.live) { if (down) zap(-1); return true }
            KeyEvent.KEYCODE_MEDIA_NEXT -> if (request.live) { if (down) zap(+1); return true }
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> if (request.live) { if (down) zap(-1); return true }
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_INFO, KeyEvent.KEYCODE_GUIDE -> {
                if (down && event.repeatCount == 0) { if (request.live) toggleGuide() else view.showController() }
                return true
            }
            // With a panel focused the PlayerView does not see media keys: handle them here.
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                val p = player ?: return true
                if (down && event.repeatCount == 0) when (code) {
                    KeyEvent.KEYCODE_MEDIA_PLAY -> p.play()
                    KeyEvent.KEYCODE_MEDIA_PAUSE -> p.pause()
                    else -> if (p.isPlaying) p.pause() else p.play()
                }
                return true
            }
            // Android TV: with the controls hidden, D-pad up/down changes channel (live only).
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> if (zapAllowed()) {
                if (down) zap(if (code == KeyEvent.KEYCODE_DPAD_UP) +1 else -1)
                return true
            }
            // Long-press OK with the controls hidden opens the mini-guide.
            KeyEvent.KEYCODE_DPAD_CENTER -> if (down && event.repeatCount == 1 && request.live && !view.isControllerFullyVisible && !panelOpen()) {
                showGuide(null)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun digitOf(code: Int): Int? = when (code) {
        in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> code - KeyEvent.KEYCODE_0
        in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> code - KeyEvent.KEYCODE_NUMPAD_0
        else -> null
    }

    // ---------- picture-in-picture ----------

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        // The PiP window shows only the video: no controls, panels, cards or number box.
        view.useController = !isInPictureInPictureMode
        if (isInPictureInPictureMode) {
            numberEntry.cancel()
            main.removeCallbacks(numberCommitRunnable)
            numberBox.visibility = View.GONE
            zapCard.visibility = View.GONE
            hideChannelPanel(restoreFocus = false)
            hideGuide(restoreFocus = false)
            pipHidden.clear()
            listOf(statusPanel, messagePanel, upNext).forEach { if (it.visibility == View.VISIBLE) { pipHidden.add(it); it.visibility = View.GONE } }
            inPip = true
        } else {
            inPip = false
            pipHidden.forEach { it.visibility = View.VISIBLE }
            pipHidden.clear()
            // The viewer closed the PiP window: the activity is stopped and should not linger.
            if (lifecycle.currentState == Lifecycle.State.CREATED) finish()
        }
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
        // Android 8–11: PiP must be requested here; from 12 on, auto-enter (above) handles it.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Build.VERSION.SDK_INT < Build.VERSION_CODES.S && player?.isPlaying == true) {
            runCatching { enterPictureInPictureMode(pipParams(true)) }
        }
    }

    // ---------- network ----------

    private fun registerNetwork() {
        if (networkCallback != null) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post {
                    if (!offline) return@post
                    offline = false
                    val p = player ?: return@post
                    // Resume automatically: waiting, stopped on a network error, or still trying.
                    val stalled = p.playbackState == Player.STATE_IDLE || statusKind == StatusKind.OFFLINE || statusKind == StatusKind.RECONNECTING
                    if (stalled) { planner.reset(); hideMessage(); showStatus(getString(R.string.player_loading), StatusKind.LOADING); reconnect() } else hideStatus()
                }
            }

            override fun onLost(network: Network) {
                main.post {
                    if (cm.activeNetwork != null) return@post
                    offline = true
                    if (messagePanel.visibility != View.VISIBLE) showStatus(getString(R.string.player_offline), StatusKind.OFFLINE)
                }
            }
        }
        runCatching { cm.registerDefaultNetworkCallback(cb); networkCallback = cb }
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
        listOf(reconnectRunnable, watchdogRunnable, healthyRunnable, zapRunnable, upNextTick).forEach { main.removeCallbacks(it) }
        zapper.cancel()
        player?.removeListener(listener)
        player?.release()
        player = null
        if (::view.isInitialized) view.player = null
    }

    override fun onDestroy() {
        if (::request.isInitialized) {
            // Closing the picture-in-picture window stops the activity while still in PiP (no report in
            // onStop), so "Continue watching" is updated here; a no-op when onStop already released the player.
            rememberPosition()
            reportProgress()
        }
        if (current?.get() === this) {
            current = null
            // The stream list (URLs may carry credentials) is only kept to survive process death.
            if (isFinishing) PlayRequestStore.clear(this, intent.getStringExtra(EXTRA_TOKEN))
        }
        releasePlayer()
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        /** The live player instance, if any (see onCreate). */
        private var current: WeakReference<PlayerActivity>? = null
        /** Token for PlayRequestStore (current). */
        const val EXTRA_TOKEN = "app.nexus.player.REQUEST_TOKEN"
        /** Inline JSON request (older shells / small requests); still accepted. */
        const val EXTRA_REQUEST = "app.nexus.player.REQUEST"
        private const val STATE_INDEX = "index"
        private const val STATE_POSITION = "position"
        private const val ZAP_DELAY_MS = 400L
        private const val START_TIMEOUT_MS = 30_000L
        private const val HEALTHY_AFTER_MS = 15_000L
        private const val LIVE_TARGET_OFFSET_MS = 10_000L
        private const val UP_NEXT_SECONDS = 5
        private val RESIZE_MODES = intArrayOf(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
        )
        private val ASPECT_LABELS = intArrayOf(R.string.aspect_fit, R.string.aspect_fill, R.string.aspect_stretch)
    }
}
