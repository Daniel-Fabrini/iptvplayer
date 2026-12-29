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
import android.util.Log
import android.util.Rational
import android.view.Display
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.app.UiModeManager
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.media.AudioManager
import android.provider.Settings
import android.content.res.ColorStateList
import android.view.Surface
import android.view.SurfaceView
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
import androidx.media3.common.VideoSize
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.TrackSelectionParameters
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.dash.manifest.DashManifest
import androidx.media3.exoplayer.hls.HlsManifest
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.DefaultTrackNameProvider
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
import java.io.File
import java.text.NumberFormat
import java.util.Date
import java.util.Locale

/**
 * Native player (Media3 ExoPlayer): HLS, DASH, MPEG-TS and progressive files, adaptive bitrate, manual
 * quality limited to the renditions the stream offers, audio and subtitle tracks, aspect modes.
 *
 * Live: debounced zapping (CH±, D-pad up/down with hidden controls, buttons, channel panel), numeric
 * entry limited to the list the web app sent, mini-guide, timeshift controls only for a real DVR window,
 * "Quality" for a channel with several versions (FHD / HD / SD…, sent by the web app): another version plays
 * through the zap path (switchTo) and the choice goes back to the web app, which remembers it.
 * VOD: seek bar, progress reported back to the web app, autoplay of the next episode. When the build has an
 * OpenSubtitles.com key, the app's own CC (subtitles panel: the file's subtitles, Off, "Search subtitles online") can add
 * a subtitle found online as a side-loaded track (see "online subtitles" below).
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
    private lateinit var statusTitle: TextView
    private lateinit var statusChip: View
    private lateinit var statusChipText: TextView
    private lateinit var statusChipSpinner: View
    /** The current item has played (a frame or READY) since it was loaded: stalls are then shown discreetly. */
    private var firstFrameShown = false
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
    /** Live EPG info bar inside the controls (fades with them) and the standalone one shown after a zap. */
    private lateinit var infoCtrl: View
    private lateinit var infoOverlay: View
    private lateinit var upNextCount: TextView
    private lateinit var upNextTitle: TextView
    private lateinit var channelScrim: View
    private lateinit var channelList: ListView
    private lateinit var channelAdapter: ChannelAdapter
    private lateinit var guideScrim: View
    private lateinit var guideList: ListView
    private lateinit var channelClose: View
    private lateinit var guideClose: View
    private lateinit var guideAdapter: GuideAdapter
    private lateinit var qualityScrim: View
    private lateinit var qualityList: ListView
    private lateinit var qualityClose: View
    private lateinit var qualityAdapter: QualityAdapter
    private lateinit var variantsButton: Button
    /** Online subtitles (OpenSubtitles.com): the app's CC for VOD and its side panel (the options, then the search results). */
    private lateinit var subtitlesButton: View
    private lateinit var subtitlesScrim: View
    private lateinit var subtitlesList: ListView
    private lateinit var subtitlesClose: View
    private lateinit var subtitlesTitle: TextView
    private lateinit var subtitlesListName: TextView
    private lateinit var subtitlesAdapter: SubtitlesAdapter

    private var player: ExoPlayer? = null
    private lateinit var request: PlayRequest
    private var currentIndex = 0
    private val planner = RecoveryPlanner()
    private val zapper = ZapController(ZAP_DELAY_MS)
    private val numberEntry = NumberEntry()
    private val main = Handler(Looper.getMainLooper())
    private var offline = false
    /** Picture size for the current item: the viewer's per-channel override, else the Settings default. */
    private var aspectPref = AspectPref.AUTO
    /** NexusStart timing: when the viewer asked (activity start / new intent / channel switch) and when prepare ran. */
    private var tapAt = 0L
    private var prepareAt = 0L
    /** StreamInfoStore key of the current item, and whether this start used the cached info. */
    private var infoKey: String? = null
    private var infoFromCache = false
    /** False for the one retry after cached info failed: that start takes the playlist URL. */
    private var useInfoCache = true
    /** URL requested for the current item and the one it landed on after redirects (from NexusHttp.onOpened). */
    @Volatile private var requestedUrl: String? = null
    @Volatile private var resolvedUrl: String? = null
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
    /** Orientation requested before the player forced landscape (restored on exit). */
    private var previousOrientation: Int? = null
    private var touchPlayer = false
    private var swipe: SwipeGesture? = null
    private var gestureInsets = IntArray(4)
    private var swipeIndicator: LinearLayout? = null
    private var swipeIcon: ImageView? = null
    private var swipeBar: ProgressBar? = null
    private val hideSwipeIndicator = Runnable { swipeIndicator?.animate()?.alpha(0f)?.setDuration(250)?.withEndAction { swipeIndicator?.visibility = View.GONE }?.start() }
    /** Overlays the viewer should see once picture-in-picture ends. */
    private val pipHidden = mutableSetOf<View>()
    /** Episodes: the series' remembered tracks (updated when the viewer picks another one). */
    private var seriesPref: SeriesTracks? = null
    /** Item whose remembered tracks were already applied (once per item). */
    private var tracksAppliedKey: String? = null
    /** Parameters this activity set itself, so only the viewer's own changes are remembered. */
    private var ownTrackParams: TrackSelectionParameters? = null
    private var userTrackChange = false
    private var lastAudioChoice: TrackChoice? = null
    private var lastTextChoice: TrackChoice? = null
    /** Zap measurement: elapsedRealtime when the current live item was requested (0 = nothing pending). */
    private var zapStartedAt = 0L
    private var zapIsStart = true
    /** Auto frame rate: item already handled, and the display mode to restore (API < 30 path). */
    private var frameRateKey: String? = null
    private var displayModeChanged = false
    private var surfaceFrameRateSet = false
    private val pipSupported by lazy {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    }
    private val timeFormat by lazy { android.text.format.DateFormat.getTimeFormat(this) }

    private val reconnectRunnable = Runnable { reconnect() }
    /** "Quality" rule: the version being opened did not start in time (VariantFallback). */
    private val fallback = VariantFallback()
    /** When the version being watched for was opened, and how much media it had buffered at the last deadline check. */
    private var fallbackArmedAt = 0L
    private var fallbackBufferedMs = 0L
    private val fallbackRunnable = Runnable { onFallbackTimeout() }
    // Online subtitles, this player session only.
    private var subtitleRows: List<SubRow> = emptyList()
    private var subtitleResultsMode = false
    /** Item key with a search or a download running (one at a time). */
    private var subtitleBusy: String? = null
    /** Ranked results per item key: reopening the panel does not search again. */
    private val subtitleResults = HashMap<String, List<SubtitleResult>>()
    /** The online subtitle side-loaded per item key (picked now, or remembered and still cached). */
    private val onlineSubs = HashMap<String, OnlineSub>()
    /** File id the web app remembers per item key (0 = none) as far as this session knows: a change is reported once. */
    private val rememberedOnline = HashMap<String, Long>()
    /** Item whose side-loaded subtitle is selected as soon as its track appears. */
    private var onlineSelectKey: String? = null
    /** This player's NexusHttp factory (initPlayer), for an item that also reads a subtitle file from the cache. */
    private var streamHttp: HttpDataSource.Factory? = null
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
    private val hideInfoRunnable = Runnable { infoOverlay.visibility = View.GONE }
    /** Keeps the info bar's progress / "now" current while it is on screen. */
    private val infoRefresh = object : Runnable {
        override fun run() {
            if (infoOverlay.visibility == View.VISIBLE || view.isControllerFullyVisible) { updateInfoBars(); main.postDelayed(this, 30_000) }
        }
    }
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
        tapAt = SystemClock.elapsedRealtime()
        // Licence decided natively (LicenseRuntime): a locked app never plays, whatever the web layer sent.
        if (LicenseRuntime.locked(this)) { finish(); return }
        request = readRequest(intent) ?: run { finish(); return }
        // One player at a time: a player left in picture-in-picture lives in its own task, so a new
        // play request starts a second instance there (singleTop only sees its own task). Close the old one.
        current?.get()?.takeIf { it !== this && !it.isFinishing }?.finish()
        current = WeakReference(this)
        currentIndex = request.index
        seriesPref = request.series
        // Incognito subtitles of an earlier player (closed abnormally) never outlive it.
        if (OpenSubtitles.available) OpenSubtitles.client(this).cache.clearSession()
        if (savedInstanceState != null) {
            currentIndex = resumeIndex(savedInstanceState.getInt(STATE_INDEX, request.index), request.index, request.items.size)
            savedPositionMs = savedInstanceState.getLong(STATE_POSITION, C.TIME_UNSET)
        } else if (!request.live) {
            savedPositionMs = request.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET
        }
        setContentView(R.layout.activity_player)
        applyPhoneOrientation()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersive()
        bindViews()
        if (touchPlayer) compactControlsForPhone()
        // Re-decide AUTO whenever the view changes shape (rotation, PiP, multi-window).
        view.addOnLayoutChangeListener { _, l, t, rr, b, ol, ot, orr, ob -> if (rr - l != orr - ol || b - t != ob - ot) applyAspect() }
        NexusHttp.onOpened = { requested, final ->
            if (requestedUrl == requested.toString() && resolvedUrl == null) resolvedUrl = final.toString()
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    numberEntry.isOpen -> numberBackspace()
                    subtitlesScrim.visibility == View.VISIBLE -> if (subtitleResultsMode) showSubtitleOptions() else hideSubtitlesPanel()
                    qualityScrim.visibility == View.VISIBLE -> hideQualityPanel()
                    guideScrim.visibility == View.VISIBLE -> hideGuide()
                    channelScrim.visibility == View.VISIBLE -> hideChannelPanel()
                    else -> finish()
                }
            }
        })
        // Keep the controls and overlays clear of a camera cutout / rounded corners (the video may use them).
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            val c = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemGestures())
            gestureInsets = intArrayOf(c.left, c.top, c.right, c.bottom)
            val base = (12 * resources.displayMetrics.density).toInt()
            view.findViewById<View>(R.id.nx_top)?.updatePadding(left = base + c.left, top = base + c.top, right = base + c.right)
            view.findViewById<View>(androidx.media3.ui.R.id.exo_bottom_bar)?.updatePadding(left = base + c.left, right = base + c.right, bottom = base + c.bottom)
            val side = (16 * resources.displayMetrics.density).toInt()
            val foot = (20 * resources.displayMetrics.density).toInt()
            infoOverlay.updatePadding(left = side + c.left, right = side + c.right, bottom = foot + c.bottom)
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
        statusTitle = findViewById(R.id.nx_status_title)
        statusChip = findViewById(R.id.nx_status_chip)
        statusChipText = findViewById(R.id.nx_status_chip_text)
        statusChipSpinner = findViewById(R.id.nx_status_chip_spinner)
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
        infoOverlay = findViewById(R.id.nx_info_overlay)
        infoCtrl = view.findViewById(R.id.nx_info_ctrl)
        // Controls live inside the PlayerView (layout/nexus_player_controls.xml) and fade with it.
        title = view.findViewById(R.id.nx_title)
        subtitle = view.findViewById(R.id.nx_subtitle)
        logo = view.findViewById(R.id.nx_logo)
        view.findViewById<View>(R.id.nx_back).setOnClickListener { finish() }
        findViewById<View>(R.id.nx_status_back).setOnClickListener { finish() }
        view.findViewById<View>(R.id.nx_quality).setOnClickListener { showQualityDialog() }
        view.findViewById<View>(R.id.nx_channels).setOnClickListener { showChannelPanel(it) }
        variantsButton = view.findViewById(R.id.nx_variants)
        variantsButton.setOnClickListener { showQualityPanel(it) }
        view.findViewById<View>(R.id.nx_guide).setOnClickListener { showGuide(it) }
        view.findViewById<View>(R.id.nx_pip_guide).setOnClickListener { openGuideInPip() }
        view.findViewById<View>(R.id.nx_aspect).setOnClickListener { cycleAspect() }
        view.findViewById<View>(R.id.nx_external).setOnClickListener { openExternal() }
        view.findViewById<View>(R.id.nx_prev).setOnClickListener { zap(-1) }
        view.findViewById<View>(R.id.nx_next).setOnClickListener { zap(+1) }
        view.findViewById<View>(R.id.nx_go_live).setOnClickListener { player?.let { it.seekToDefaultPosition(); it.play() }; updateGoLive() }
        view.setControllerVisibilityListener(object : PlayerView.ControllerVisibilityListener {
            override fun onVisibilityChanged(visibility: Int) {
                if (visibility != View.VISIBLE) return
                updateGoLive()
                // The controls carry their own info bar: never two banners at once.
                if (request.live) { hideInfoOverlay(); updateInfoBars(); main.removeCallbacks(infoRefresh); main.postDelayed(infoRefresh, 30_000) }
            }
        })
        findViewById<Button>(R.id.retry).setOnClickListener { manualRetry() }
        findViewById<Button>(R.id.next).setOnClickListener { hideMessage(); switchTo(wrapIndex(currentIndex + 1, request.items.size)) }
        findViewById<Button>(R.id.nx_try_variant).setOnClickListener {
            val next = request.items.getOrNull(currentIndex)?.nextVariant() ?: return@setOnClickListener
            hideMessage()
            switchVariant(next)
        }
        findViewById<Button>(R.id.message_back).setOnClickListener { finish() }
        findViewById<Button>(R.id.nx_up_next_play).setOnClickListener { startUpNext() }
        findViewById<Button>(R.id.nx_up_next_cancel).setOnClickListener { cancelUpNext(); view.showController() }

        channelScrim = findViewById(R.id.channel_scrim)
        channelList = findViewById(R.id.channel_list)
        channelAdapter = ChannelAdapter()
        channelList.adapter = channelAdapter
        channelList.setOnItemClickListener { _, _, position, _ -> hideChannelPanel(); if (position != currentIndex) switchTo(position) }
        channelScrim.setOnClickListener { hideChannelPanel() }
        channelClose = findViewById(R.id.channel_close)
        channelClose.setOnClickListener { hideChannelPanel() }

        guideScrim = findViewById(R.id.guide_scrim)
        guideList = findViewById(R.id.guide_list)
        guideAdapter = GuideAdapter()
        guideList.adapter = guideAdapter
        // Selecting another channel zaps to it without leaving the player; the playing one just closes the guide.
        guideList.setOnItemClickListener { _, _, position, _ -> hideGuide(); if (position != currentIndex) switchTo(position) }
        guideScrim.setOnClickListener { hideGuide() }
        guideClose = findViewById(R.id.guide_close)
        guideClose.setOnClickListener { hideGuide() }

        qualityScrim = findViewById(R.id.quality_scrim)
        qualityList = findViewById(R.id.quality_list)
        qualityAdapter = QualityAdapter()
        qualityList.adapter = qualityAdapter
        // Another version plays at once (the channel-change path); the one playing just closes the panel.
        qualityList.setOnItemClickListener { _, _, position, _ ->
            hideQualityPanel()
            val item = request.items.getOrNull(currentIndex) ?: return@setOnItemClickListener
            item.variants.getOrNull(position)?.takeIf { it.key != item.key }?.let { switchVariant(it) }
        }
        qualityScrim.setOnClickListener { hideQualityPanel() }
        qualityClose = findViewById(R.id.quality_close)
        qualityClose.setOnClickListener { hideQualityPanel() }

        subtitlesButton = view.findViewById(R.id.nx_subtitles)
        subtitlesButton.setOnClickListener { showSubtitlesPanel(it) }
        subtitlesScrim = findViewById(R.id.subtitles_scrim)
        subtitlesTitle = findViewById(R.id.subtitles_title)
        subtitlesListName = findViewById(R.id.subtitles_list_name)
        subtitlesList = findViewById(R.id.subtitles_list)
        subtitlesAdapter = SubtitlesAdapter()
        subtitlesList.adapter = subtitlesAdapter
        subtitlesList.setOnItemClickListener { _, _, position, _ -> onSubtitleRow(subtitleRows.getOrNull(position)) }
        subtitlesScrim.setOnClickListener { hideSubtitlesPanel() }
        subtitlesClose = findViewById(R.id.subtitles_close)
        subtitlesClose.setOnClickListener { hideSubtitlesPanel() }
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
        show(R.id.nx_pip_guide, live && canOpenGuideInPip())
        show(R.id.nx_external, request.prefs.externalPlayer != ExternalPlayerMode.OFF)
        show(androidx.media3.ui.R.id.exo_progress, seekable)
        show(androidx.media3.ui.R.id.exo_position, seekable)
        show(androidx.media3.ui.R.id.exo_duration, !live)
        show(R.id.nx_time_separator, !live)
        show(R.id.nx_live_badge, live)
        // Live: channel + programme live in the bottom info bar; the top bar keeps Back and the actions.
        show(R.id.nx_title_box, !live)
        phoneSpacer?.visibility = if (live) View.VISIBLE else View.GONE
        // Phones keep the banner inside the bottom bar too, in the compact layout (compactControlsForPhone).
        show(R.id.nx_info_ctrl, live)
        view.setShowRewindButton(seekable)
        view.setShowFastForwardButton(seekable)
        view.setShowPreviousButton(false)
        view.setShowNextButton(false)
        val listName = if (zappable) getString(R.string.player_channel_count, request.listName ?: getString(R.string.player_all_channels), request.items.size) else ""
        view.findViewById<TextView>(R.id.nx_list_name).text = listName
        findViewById<TextView>(R.id.channel_list_name).text = listName
        findViewById<TextView>(R.id.guide_list_name).text = listName
        channelAdapter.notifyDataSetChanged()
        updateVariantsButton()
        updateSubtitlesButton()
        updateGoLive()
    }

    override fun onStart() {
        super.onStart()
        if (player == null) initPlayer()
        registerNetwork()
    }

    override fun onPause() {
        super.onPause()
        // Closing (Back / finish): the Live TV screen resumes before this activity's onStop, and its preview may
        // open a connection right away. Release now so the provider never sees two connections at once.
        if (isFinishing && !isInPictureInPictureMode) releaseForExit()
    }

    private fun releaseForExit() {
        stopFallback()
        if (player == null) return
        restoreFrameRate()
        rememberPosition()
        reportProgress()
        releasePlayer()
    }

    override fun onStop() {
        super.onStop()
        unregisterNetwork()
        if (!isInPictureInPictureMode) {
            stopFallback()
            restoreFrameRate()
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
        if (request.live || request.incognito) return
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
        if (LicenseRuntime.locked(this)) { finish(); return }
        val next = readRequest(intent) ?: return
        tapAt = SystemClock.elapsedRealtime()
        reportProgress()
        setIntent(intent)
        request = next
        currentIndex = next.index
        seriesPref = next.series
        zapIsStart = true
        savedPositionMs = if (next.live) C.TIME_UNSET else next.startAtSec?.let { (it * 1000).toLong() } ?: C.TIME_UNSET
        planner.reset()
        zapper.cancel()
        numberEntry.cancel()
        numberBox.visibility = View.GONE
        decoderOverride = null
        dvr = false
        hideMessage()
        cancelUpNext()
        hideChannelPanel()
        hideGuide()
        hideQualityPanel()
        hideSubtitlesPanel()
        subtitleBusy = null
        subtitleResults.clear()
        onlineSubs.clear()
        rememberedOnline.clear()
        onlineSelectKey = null
        stopFallback()
        releasePlayer()
        configureControls()
        initPlayer()
    }

    private fun initPlayer() {
        val prefs = request.prefs
        val headers = LinkedHashMap(prefs.headers)
        request.referrer?.let { if (headers.keys.none { k -> k.equals("Referer", true) }) headers["Referer"] = it }
        // Shared across zaps and with the preview (NexusHttp): no factory rebuilt per channel, sockets reused.
        // Settings override > provider hint (#EXTVLCOPT) > NEXUS default.
        val http = NexusHttp.factory(prefs.userAgent ?: request.userAgent ?: "NEXUS/${BuildConfig.VERSION_NAME} (Android; Media3)", headers)
        streamHttp = http

        val b = prefs.bufferFor(request.live)
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(b.minMs, b.maxMs, b.playbackMs, b.rebufferMs)
            .build()
        val renderers = DefaultRenderersFactory(this)
            .setEnableDecoderFallback(true)
            .setMediaCodecSelector(codecSelector(decoderOverride ?: prefs.decoder))

        val startIndex = resumeIndex(currentIndex, request.index, request.items.size)
        // The Live TV preview of this very channel may hand over its prepared player: no second load.
        val wanted = request.items.getOrNull(startIndex)?.let { PreviewHandoffLogic.keyOf(it.url, prefs, request.userAgent, request.referrer) }
        val adopted = PreviewHandoff.take { offered ->
            PreviewHandoffLogic.accepts(offered, wanted, request.live, request.catchup,
                (decoderOverride ?: prefs.decoder) == DecoderPreference.AUTO, prefs.buffer != null)
        }
        val audio = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build()
        val exo = adopted?.apply {
            setAudioAttributes(audio, true)
            setHandleAudioBecomingNoisy(true)
            setWakeMode(C.WAKE_MODE_NETWORK)
            volume = 1f
        } ?: ExoPlayer.Builder(this, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .setLoadControl(loadControl)
            // Audio focus: pauses for calls and other apps; pauses when headphones are unplugged.
            .setAudioAttributes(audio, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
        exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
            .setPreferredAudioLanguage(prefs.audioLanguage)
            .setPreferredTextLanguage(prefs.subtitleLanguage)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !prefs.subtitles)
            .build()
        // Auto frame rate on Android 11+: this activity sets the surface frame rate itself (FIXED_SOURCE),
        // so Media3's own default hint is turned off to avoid two conflicting requests.
        if (afrEnabled() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) exo.setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_OFF)
        exo.addListener(listener)
        view.player = exo
        player = exo
        val status = if (statusKind == StatusKind.RECOVERING) statusText.text.toString() else null
        playItem(startIndex, if (request.live) C.TIME_UNSET else savedPositionMs, status, adopted = adopted != null)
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
    private fun playItem(index: Int, startMs: Long, status: String? = null, adopted: Boolean = false, automatic: Boolean = false) {
        val p = player ?: return
        val item = request.items.getOrNull(index) ?: return
        currentIndex = index
        when (fallback.onStart(item, request.live, request.catchup, automatic)) {
            VariantFallback.Start.ARM -> {
                main.removeCallbacks(fallbackRunnable)
                fallbackArmedAt = SystemClock.elapsedRealtime()
                fallbackBufferedMs = 0L
                main.postDelayed(fallbackRunnable, VariantFallback.AUTO_SWITCH_MS)
            }
            VariantFallback.Start.OFF -> main.removeCallbacks(fallbackRunnable)
            VariantFallback.Start.KEEP -> Unit
        }
        main.removeCallbacks(reconnectRunnable)
        main.removeCallbacks(healthyRunnable)
        cancelUpNext()
        hideMessage()
        if (dvr) { dvr = false; configureControls() }
        tracksAppliedKey = null
        frameRateKey = null
        // Zap time: from this request to the first rendered frame (onRenderedFirstFrame). The same
        // ExoPlayer instance is reused for every channel: setMediaItem replaces the previous stream.
        zapStartedAt = if (request.live && !adopted) SystemClock.elapsedRealtime() else 0L
        firstFrameShown = false
        aspectPref = AspectOverrideStore.get(this, aspectKey(item)) ?: request.prefs.aspect
        applyAspect()
        // A player handed over by the preview already has this stream loaded: keep it, no setMediaItem / prepare.
        if (!adopted) {
            // Remembered from the last good start of this channel: final URL (no redirect hop) and container
            // (MIME type set, no guessing). Dropped on the first error (handleFailure).
            val key = StreamInfo.keyOf(item.key, item.url)
            val cached = if (useInfoCache) StreamInfoStore.get(this, key) else null
            infoKey = key
            infoFromCache = cached != null
            useInfoCache = true
            val url = cached?.finalUrl ?: item.url
            requestedUrl = url
            resolvedUrl = null
            if (tapAt == 0L) tapAt = SystemClock.elapsedRealtime()
            prepareAt = SystemClock.elapsedRealtime()
            // An online subtitle chosen for this film / episode joins its MediaItem (side-loaded track); such an item is
            // loaded through sideLoadingSourceFactory, every other one through setMediaItem as always.
            val sub = onlineSubtitleFor(item)
            val sideLoad = if (sub != null) sideLoadingSourceFactory() else null
            val mediaItem = toMediaItem(item, url, cached?.kind, if (sideLoad != null) sub else null)
            onlineSelectKey = if (sideLoad != null) item.key else null
            if (sideLoad == null) p.setMediaItem(mediaItem, startMs) else p.setMediaSource(sideLoad.createMediaSource(mediaItem), startMs)
            p.prepare()
        } else {
            infoKey = null
            tapAt = 0L
        }
        p.playWhenReady = true
        startWatchdog()
        showStatus(status ?: getString(R.string.player_loading), if (status != null) StatusKind.RECOVERING else StatusKind.LOADING)
        updateTitle()
        if (request.live) showInfoOverlay()
        if (adopted) {
            // Events that already happened on the preview: replay them so status, buttons and tracks are right.
            listener.onTracksChanged(p.currentTracks)
            if (p.playbackState == Player.STATE_READY) listener.onPlaybackStateChanged(Player.STATE_READY)
        }
    }

    /** Viewer-initiated change of item: fresh recovery budget, live edge. */
    private fun switchTo(index: Int, status: String? = null, automatic: Boolean = false) {
        if (index !in request.items.indices) return
        zapper.cancel()
        main.removeCallbacks(zapRunnable)
        reportProgress()
        planner.reset()
        savedPositionMs = C.TIME_UNSET
        tapAt = SystemClock.elapsedRealtime()
        playItem(index, C.TIME_UNSET, status, automatic = automatic)
    }

    private fun toMediaItem(item: PlayItem, url: String = item.url, knownKind: StreamKind? = null, sub: OnlineSub? = null): MediaItem {
        val b = MediaItem.Builder()
            .setUri(url)
            .setMediaId(item.key)
            .setMediaMetadata(MediaMetadata.Builder().setTitle(item.title).build())
        // The online subtitle file (cacheDir), its MIME type from the file (SubRip / WebVTT), language and label.
        if (sub != null) {
            b.setSubtitleConfigurations(
                listOf(
                    MediaItem.SubtitleConfiguration.Builder(Uri.fromFile(sub.file))
                        .setMimeType(sub.spec.mimeType)
                        .setLanguage(sub.spec.language)
                        .setLabel(sub.spec.label)
                        .setId(sub.spec.id)
                        .build(),
                ),
            )
        }
        when (knownKind ?: detectStreamKind(item.url)) {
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
                    firstFrameShown = true
                    hideStatus()
                    if (player?.playWhenReady == false) showStatus(getString(R.string.player_paused), StatusKind.PAUSED)
                    hideMessage()
                    main.removeCallbacks(healthyRunnable)
                    main.postDelayed(healthyRunnable, HEALTHY_AFTER_MS)
                    if (zapCard.visibility == View.VISIBLE && !zapper.pending) { main.removeCallbacks(hideZapRunnable); main.postDelayed(hideZapRunnable, 2_500) }
                    updateLiveWindow()
                    rememberStreamInfo()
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
            // Paused by the viewer: a discreet indicator (never over the centred controls).
            val p = player
            if (isPlaying && clearsWhenPlaying(statusKind)) { firstFrameShown = true; hideStatus() }
            if (isPlaying) settleFallback()
            else if (!isPlaying && p != null && !p.playWhenReady && p.playbackState == Player.STATE_READY && statusKind == StatusKind.NONE) showStatus(getString(R.string.player_paused), StatusKind.PAUSED)
            updatePip(isPlaying)
            updateGoLive()
            if (!isPlaying && player?.playWhenReady == false) reportProgress()
        }

        override fun onTimelineChanged(timeline: Timeline, reason: Int) = updateLiveWindow()

        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) = updateGoLive()

        // Subtitles / quality buttons only when the stream offers a choice (no dead buttons). VOD with online subtitles: the
        // app's CC (nx_subtitles) instead of Media3's, even when the file has no subtitle track.
        override fun onTracksChanged(tracks: Tracks) {
            val online = onlineSubtitlesOffered()
            view.setShowSubtitleButton(!online && tracks.groups.any { it.type == C.TRACK_TYPE_TEXT && it.length > 0 })
            updateSubtitlesButton()
            val hasVideoChoice = tracks.groups.any { it.type == C.TRACK_TYPE_VIDEO && it.length > 1 }
            view.findViewById<View>(R.id.nx_quality)?.visibility = if (hasVideoChoice) View.VISIBLE else View.GONE
            onSeriesTracks(tracks)
            selectOnlineSubtitle(tracks)
            applyFrameRate(tracks)
        }

        // Only parameters this activity did not set itself are the viewer's choice (track dialogs).
        override fun onTrackSelectionParametersChanged(parameters: TrackSelectionParameters) {
            if (seriesPref != null && parameters != ownTrackParams) userTrackChange = true
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) = applyAspect()

        override fun onRenderedFirstFrame() {
            firstFrameShown = true
            settleFallback()
            if (tapAt > 0L && prepareAt >= tapAt) {
                val kind = request.items.getOrNull(currentIndex)?.let { detectStreamKind(requestedUrl ?: it.url).name } ?: "?"
                Log.i(START_TAG, StartupLogic.startLine(kind, request.live, prepareAt - tapAt, SystemClock.elapsedRealtime() - prepareAt, infoFromCache))
                tapAt = 0L
            }
            val started = zapStartedAt
            if (started <= 0L) return
            zapStartedAt = 0L
            if (!request.incognito) PlayerEvents.zap(SystemClock.elapsedRealtime() - started, zapIsStart, System.currentTimeMillis())?.let { PlayerSettingsStore.queueEvent(this@PlayerActivity, it) }
            zapIsStart = false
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
        // The remembered URL / container may be stale (expired redirect token, provider change): forget it and
        // start again on the normal path at once, without spending the recovery budget.
        val key = infoKey
        if (infoFromCache && key != null) {
            StreamInfoStore.invalidate(this, key)
            infoFromCache = false
            useInfoCache = false
            Log.i(START_TAG, "cached stream info failed ($cause): retrying the playlist URL")
            main.post { if (player === p) playItem(currentIndex, if (request.live) C.TIME_UNSET else savedPositionMs, adopted = false) }
            return
        }
        infoKey?.let { StreamInfoStore.invalidate(this, it) }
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
        subtitle.text = listOfNotNull(item.number?.let { getString(R.string.player_channel_number, it) }, now?.title, item.detail?.takeIf { !request.live }).joinToString(" · ")
        subtitle.visibility = if (subtitle.text.isNullOrEmpty()) View.GONE else View.VISIBLE
        val logos = listOf(infoCtrl, infoOverlay).map { it.findViewById<ImageView>(R.id.nx_info_logo) }
        (logos + logo).forEach { it.visibility = View.GONE; it.setImageDrawable(null) }
        item.logo?.let { url ->
            val key = item.key
            LogoLoader.load(url) { bitmap ->
                if (bitmap != null && request.items.getOrNull(currentIndex)?.key == key) {
                    // Live shows the logo in the info bar; the top-bar logo is for VOD only.
                    (if (request.live) logos else listOf(logo)).forEach { it.setImageBitmap(bitmap); it.visibility = View.VISIBLE }
                }
            }
        }
        updateInfoBars()
        updateVariantsButton()
        updateSubtitlesButton()
        channelAdapter.notifyDataSetChanged()
        guideAdapter.notifyDataSetChanged()
    }

    // ---------- live EPG info bar ----------

    private fun updateInfoBars() {
        if (!::infoCtrl.isInitialized) return
        val bar = infoBarFor(
            request.live, request.items.getOrNull(currentIndex), getString(R.string.player_channel_fallback, currentIndex + 1),
            System.currentTimeMillis(), InfoBarText { timeFormat.format(Date(it)) },
        ) ?: return
        bindInfoBar(infoCtrl, bar)
        bindInfoBar(infoOverlay, bar)
    }

    /** Fills one info bar; rows without guide data are hidden, never filled with placeholders. */
    private fun bindInfoBar(root: View, bar: InfoBar) {
        fun gone(v: View, hide: Boolean) { v.visibility = if (hide) View.GONE else View.VISIBLE }
        root.findViewById<TextView>(R.id.nx_info_number).apply { text = bar.number.orEmpty(); gone(this, bar.number == null) }
        root.findViewById<TextView>(R.id.nx_info_name).text = bar.name
        gone(root.findViewById(R.id.nx_info_now_row), bar.now == null)
        gone(root.findViewById(R.id.nx_info_progress), bar.now == null)
        bar.now?.let { now ->
            root.findViewById<TextView>(R.id.nx_info_now).text = now.title
            root.findViewById<TextView>(R.id.nx_info_now_time).text = listOfNotNull(
                now.time, bar.minutesLeft?.let { resources.getQuantityString(R.plurals.player_info_left, it, it) },
            ).joinToString(" · ")
            root.findViewById<ProgressBar>(R.id.nx_info_progress).progress = bar.progress
        }
        root.findViewById<TextView>(R.id.nx_info_next).apply {
            text = bar.next?.let { "${getString(R.string.player_guide_next)} · ${it.time}  ${it.title}" }.orEmpty()
            gone(this, bar.next == null)
        }
    }

    /** Cable-box banner at the bottom after a channel change or on Info, while the controls are hidden. */
    private fun showInfoOverlay() {
        if (!request.live || inPip) return
        main.removeCallbacks(hideZapRunnable)
        zapCard.visibility = View.GONE
        if (view.isControllerFullyVisible) { updateInfoBars(); return }
        updateInfoBars()
        main.removeCallbacks(hideInfoRunnable)
        (infoOverlay.layoutParams as? android.view.ViewGroup.MarginLayoutParams)?.let { lp ->
            if (lp.bottomMargin != 0) { lp.bottomMargin = 0; infoOverlay.layoutParams = lp }
        }
        setOverlay(infoOverlay, true)
        main.postDelayed(hideInfoRunnable, INFO_BAR_MS)
        main.removeCallbacks(infoRefresh)
        main.postDelayed(infoRefresh, 30_000)
    }

    /**
     * Phones (short landscape): one bottom area — EPG banner on the left, the buttons row (live badge, CC, audio,
     * quality, aspect, external) on its right, the time bar (DVR / VOD) above. Media3's PlayerControlView switches
     * to "minimal mode" (hides the whole bottom bar) when height <= centre controls + 2 × bottom bar; stacking banner,
     * time bar and buttons made the bar ~185dp, so on a 360–412dp tall phone it was dropped. Side by side it is
     * about 14 + max(banner ~76, buttons 48) (+26 time bar) ≈ 90–116dp: 80 + 2 × 116 = 312dp < 360dp. TV unchanged.
     */
    private fun compactControlsForPhone() {
        val bar = view.findViewById<android.widget.LinearLayout>(androidx.media3.ui.R.id.exo_bottom_bar) ?: return
        val info = bar.findViewById<View>(R.id.nx_info_ctrl) ?: return
        val buttons = bar.findViewById<View>(R.id.nx_buttons_row) ?: return
        val dp = resources.displayMetrics.density
        bar.removeView(info)
        bar.removeView(buttons)
        val row = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
        }
        row.addView(info, android.widget.LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = (12 * dp).toInt() })
        row.addView(buttons, android.widget.LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        bar.addView(row, android.widget.LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        bar.setPadding((16 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (4 * dp).toInt())
        // "Todos os canais · 401 canais" needs the width the banner now uses (the channel panel still shows it).
        buttons.findViewById<View>(R.id.nx_list_name)?.visibility = View.GONE
        info.findViewById<ImageView>(R.id.nx_info_logo)?.layoutParams?.let { it.width = (36 * dp).toInt(); it.height = (36 * dp).toInt() }
        info.findViewById<TextView>(R.id.nx_info_number)?.textSize = 20f
        // Tool buttons (CC, audio, quality, aspect, external) go to the top bar, right-aligned, with the same
        // 48dp circle style and ivory glyphs as Back / guide / channels; the bottom area keeps only the banner,
        // the live badge and (DVR / VOD) the time. Media3 keeps its references to exo_subtitle / exo_settings.
        val top = view.findViewById<android.widget.LinearLayout>(R.id.nx_top) ?: return
        val group = buttons as ViewGroup
        val tools = (0 until group.childCount).mapNotNull { group.getChildAt(it) as? android.widget.ImageButton }
        val spacer = View(this)
        top.addView(spacer, android.widget.LinearLayout.LayoutParams(0, 1, 1f))
        phoneSpacer = spacer
        for (b in tools) {
            group.removeView(b)
            top.addView(b, android.widget.LinearLayout.LayoutParams(b.layoutParams.width, b.layoutParams.height).apply { marginStart = (8 * dp).toInt() })
        }
    }

    /** Phones: pushes the top bar's tool buttons to the right when there is no (VOD) title taking the space. */
    private var phoneSpacer: View? = null

    private fun hideInfoOverlay() {
        main.removeCallbacks(hideInfoRunnable)
        setOverlay(infoOverlay, false)
    }

    // ---------- per-series audio / subtitle memory ----------

    private class TrackRef(val option: TrackOption, val group: Tracks.Group, val index: Int)

    private fun trackRefs(tracks: Tracks, type: Int): List<TrackRef> {
        val out = ArrayList<TrackRef>()
        for (g in tracks.groups) {
            if (g.type != type) continue
            for (i in 0 until g.length) {
                if (!g.isTrackSupported(i)) continue
                val f = g.getTrackFormat(i)
                out += TrackRef(TrackOption(out.size, f.language, f.label), g, i)
            }
        }
        return out
    }

    /** What is selected now: a track, subtitles off (text tracks exist, none or only forced selected), or unknown. */
    private fun selectedChoice(tracks: Tracks, type: Int): TrackChoice? {
        val refs = trackRefs(tracks, type)
        if (refs.isEmpty()) return null
        val selected = refs.firstOrNull { r ->
            r.group.isTrackSelected(r.index) && (type != C.TRACK_TYPE_TEXT || (r.group.getTrackFormat(r.index).selectionFlags and C.SELECTION_FLAG_FORCED) == 0)
        }
        return if (selected == null) (if (type == C.TRACK_TYPE_TEXT) TrackChoice(off = true) else null) else TrackMemory.choiceOf(selected.option)
    }

    /**
     * Episodes: applies the series' remembered tracks once per item when a matching track exists (else the
     * global preferences set in initPlayer stay), then reports the viewer's own changes to the web app.
     */
    private fun onSeriesTracks(tracks: Tracks) {
        val s = seriesPref ?: return
        val p = player ?: return
        val key = request.items.getOrNull(currentIndex)?.key ?: return
        if (tracksAppliedKey != key) {
            val audio = trackRefs(tracks, C.TRACK_TYPE_AUDIO)
            val text = trackRefs(tracks, C.TRACK_TYPE_TEXT)
            if (audio.isEmpty() && text.isEmpty()) return
            tracksAppliedKey = key
            userTrackChange = false
            val b = p.trackSelectionParameters.buildUpon()
            var changed = false
            if (audio.size > 1) TrackMemory.pickTrack(audio.map { it.option }, s.audio)?.let { id ->
                val r = audio[id]
                b.setOverrideForType(TrackSelectionOverride(r.group.mediaTrackGroup, r.index)); changed = true
            }
            when (val sub = if (text.isEmpty()) null else TrackMemory.pickSubtitle(text.map { it.option }, s.subtitle)) {
                SubtitlePick.Off -> { b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true); changed = true }
                is SubtitlePick.Track -> {
                    val r = text[sub.id]
                    b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false).setOverrideForType(TrackSelectionOverride(r.group.mediaTrackGroup, r.index)); changed = true
                }
                null -> Unit
            }
            if (changed) { val params = b.build(); ownTrackParams = params; p.trackSelectionParameters = params }
            lastAudioChoice = null
            lastTextChoice = null
            return
        }
        val audioNow = selectedChoice(tracks, C.TRACK_TYPE_AUDIO)
        val textNow = selectedChoice(tracks, C.TRACK_TYPE_TEXT)
        if (userTrackChange) {
            userTrackChange = false
            val a = audioNow?.takeIf { lastAudioChoice != null && it != lastAudioChoice }
            val t = textNow?.takeIf { lastTextChoice != null && it != lastTextChoice }
            if (a != null || t != null) {
                val next = s.copy(audio = a ?: s.audio, subtitle = t ?: s.subtitle)
                seriesPref = next
                // Both kinds are sent: a newer event for the same series replaces an older one in the queue.
                if (!request.incognito) PlayerEvents.track(next.id, next.audio, next.subtitle)?.let { PlayerSettingsStore.queueEvent(this, it) }
            }
        }
        if (audioNow != null) lastAudioChoice = audioNow
        if (textNow != null) lastTextChoice = textNow
    }

    // ---------- auto frame rate ----------

    private fun afrEnabled() = request.prefs.autoFrameRate != AutoFrameRate.OFF

    @Suppress("DEPRECATION")
    private fun currentDisplay(): Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else windowManager.defaultDisplay

    /** Matches the display to the video frame rate once per item, when the setting is on and the rate is known. */
    private fun applyFrameRate(tracks: Tracks) {
        if (!afrEnabled() || inPip) return
        val key = request.items.getOrNull(currentIndex)?.key ?: return
        if (frameRateKey == key) return
        val fps = tracks.groups.filter { it.type == C.TRACK_TYPE_VIDEO }
            .flatMap { g -> (0 until g.length).filter { g.isTrackSelected(it) }.map { g.getTrackFormat(it).frameRate } }
            .firstOrNull { FrameRateLogic.isUsableFps(it) } ?: return
        frameRateKey = key
        val mode = request.prefs.autoFrameRate
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setSurfaceFrameRateS(fps, mode == AutoFrameRate.ALWAYS)
            else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && mode == AutoFrameRate.SEAMLESS) setSurfaceFrameRateR(fps)
            else if (mode == AutoFrameRate.ALWAYS) switchDisplayMode(fps)
        }
    }

    private fun videoSurface(): Surface? = (view.videoSurfaceView as? SurfaceView)?.holder?.surface?.takeIf { it.isValid }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun setSurfaceFrameRateS(fps: Float, always: Boolean) {
        val surface = videoSurface() ?: return
        surface.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE,
            if (always) Surface.CHANGE_FRAME_RATE_ALWAYS else Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS)
        surfaceFrameRateSet = true
    }

    /** Android 11: the two-argument call only switches when seamless. */
    @RequiresApi(Build.VERSION_CODES.R)
    private fun setSurfaceFrameRateR(fps: Float) {
        val surface = videoSurface() ?: return
        surface.setFrameRate(fps, Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE)
        surfaceFrameRateSet = true
    }

    /** Before Android 12 ("Always"): asks for a display mode with a matching refresh rate at the same resolution. */
    private fun switchDisplayMode(fps: Float) {
        val d = currentDisplay() ?: return
        val toInfo = { m: Display.Mode -> DisplayModeInfo(m.modeId, m.physicalWidth, m.physicalHeight, m.refreshRate) }
        val target = FrameRateLogic.pickMode(d.supportedModes.map(toInfo), toInfo(d.mode), fps) ?: return
        val attrs = window.attributes
        attrs.preferredDisplayModeId = target.id
        window.attributes = attrs
        displayModeChanged = true
    }

    /** Gives the display back its own refresh rate (leaving the player, background). */
    private fun restoreFrameRate() {
        frameRateKey = null
        if (displayModeChanged) {
            displayModeChanged = false
            runCatching { val attrs = window.attributes; attrs.preferredDisplayModeId = 0; window.attributes = attrs }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && surfaceFrameRateSet) {
            surfaceFrameRateSet = false
            runCatching { videoSurface()?.setFrameRate(0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT) }
        }
    }

    // ---------- overlays ----------

    /** Shows or hides an overlay; in picture-in-picture it stays hidden and is restored afterwards. */
    private fun setOverlay(v: View, visible: Boolean) {
        if (inPip) { if (visible) pipHidden.add(v) else pipHidden.remove(v); v.visibility = View.GONE; return }
        v.visibility = if (visible) View.VISIBLE else View.GONE
    }

    /** Shows the status where statusOverlay (PlayerOverlayLogic.kt) puts it: centred loader or top chip. */
    private fun showStatus(text: String, kind: StatusKind) {
        statusKind = kind
        val spec = statusOverlay(kind, firstFrameShown, messagePanel.visibility == View.VISIBLE)
        statusText.text = text
        statusChipText.text = text
        val item = request.items.getOrNull(currentIndex)
        statusTitle.text = item?.title.orEmpty()
        statusTitle.visibility = if (spec.placement == StatusPlacement.CENTER && !item?.title.isNullOrBlank()) View.VISIBLE else View.GONE
        statusChipSpinner.visibility = if (spec.spinner) View.VISIBLE else View.GONE
        setOverlay(statusPanel, spec.placement == StatusPlacement.CENTER)
        // Remote: the loader's Back button holds focus so OK leaves; touch: it is simply tappable.
        if (spec.placement == StatusPlacement.CENTER && !inPip) findViewById<View>(R.id.nx_status_back).requestFocus()
        setOverlay(statusChip, spec.placement == StatusPlacement.CHIP)
        allowController(spec.controllerAllowed)
    }

    private fun hideStatus() {
        statusKind = StatusKind.NONE
        setOverlay(statusPanel, false)
        setOverlay(statusChip, false)
        allowController(true)
    }

    /** No playback controls before the first frame: a key press must not put them over the loader. */
    private fun allowController(allowed: Boolean) {
        if (inPip || !::view.isInitialized) return
        if (!allowed) view.hideController()
        view.useController = allowed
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
        // "A channel may work in SD and not in FHD": with several versions, the next one is one press away.
        val otherVersion = request.live && !request.catchup && request.items.getOrNull(currentIndex)?.nextVariant() != null
        findViewById<View>(R.id.nx_try_variant).visibility = if (otherVersion) View.VISIBLE else View.GONE
        hideInfoOverlay()
        setOverlay(messagePanel, true)
        allowController(false) // the error panel has its own actions (Retry / Next / Back)
        findViewById<View>(R.id.retry).requestFocus()
    }

    private fun showGenericError(cause: PlaybackCause) {
        val panel = errorPanel(cause, offline)
        messageTitle.setText(
            when (panel.source) {
                ErrorSource.PROVIDER -> R.string.player_error_provider
                ErrorSource.NETWORK -> R.string.player_error_network
                ErrorSource.PLAYER -> R.string.player_error_player
                ErrorSource.UNKNOWN -> R.string.player_error_unknown
            },
        )
        message.setText(
            when (panel.message) {
                ErrorMessage.ACCESS_DENIED -> R.string.player_err_access_denied
                ErrorMessage.NOT_FOUND -> R.string.player_err_not_found
                ErrorMessage.SERVER -> R.string.player_err_server
                ErrorMessage.BAD_MANIFEST -> R.string.player_err_bad_manifest
                ErrorMessage.STREAM_ENDED -> R.string.player_err_stream_ended
                ErrorMessage.DEVICE_OFFLINE -> R.string.player_err_network
                ErrorMessage.PROVIDER_UNREACHABLE -> R.string.player_err_provider_unreachable
                ErrorMessage.SLOW_START -> R.string.player_err_slow_start
                ErrorMessage.DECODER -> R.string.player_err_decoder
                ErrorMessage.UNSUPPORTED -> R.string.player_err_unsupported
                ErrorMessage.UNKNOWN -> R.string.player_err_unknown
            },
        )
    }

    private fun hideMessage() {
        setOverlay(messagePanel, false)
        if (statusKind == StatusKind.NONE) allowController(true)
    }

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

    private fun panelOpen() = channelScrim.visibility == View.VISIBLE || guideScrim.visibility == View.VISIBLE || qualityScrim.visibility == View.VISIBLE ||
        subtitlesPanelOpen()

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
        hideInfoOverlay()
        hideGuide(restoreFocus = false)
        hideQualityPanel(restoreFocus = false)
        panelOpener = opener
        view.hideController()
        channelAdapter.notifyDataSetChanged()
        setOverlay(channelScrim, true)
        channelList.setItemChecked(currentIndex, true)
        trapPanelFocus(true)
        focusPanelRow(channelList, panelInitialRow(currentIndex, request.items.size), initial = true)
    }

    private fun hideChannelPanel(restoreFocus: Boolean = true) {
        if (channelScrim.visibility != View.VISIBLE) return
        setOverlay(channelScrim, false)
        if (!panelOpen()) trapPanelFocus(false)
        if (restoreFocus) restoreFocus()
    }

    private fun showGuide(opener: View?) {
        if (!request.live) return
        hideChannelPanel(restoreFocus = false)
        hideQualityPanel(restoreFocus = false)
        hideInfoOverlay()
        panelOpener = opener
        view.hideController()
        guideAdapter.notifyDataSetChanged()
        setOverlay(guideScrim, true)
        guideList.setItemChecked(currentIndex, true)
        trapPanelFocus(true)
        focusPanelRow(guideList, panelInitialRow(currentIndex, request.items.size), initial = true)
        main.removeCallbacks(guideRefresh)
        main.postDelayed(guideRefresh, 30_000)
    }

    private fun hideGuide(restoreFocus: Boolean = true) {
        main.removeCallbacks(guideRefresh)
        if (guideScrim.visibility != View.VISIBLE) return
        setOverlay(guideScrim, false)
        if (!panelOpen()) trapPanelFocus(false)
        if (restoreFocus) restoreFocus()
    }

    // ---------- "Quality": the versions of the playing channel ----------

    /** The version being opened started: no switch; one reached automatically is kept by the web app for its session. */
    private fun settleFallback() {
        val item = request.items.getOrNull(currentIndex) ?: return
        when (fallback.onPlaying(item.key)) {
            VariantFallback.Settle.NONE -> Unit
            VariantFallback.Settle.OPENED -> main.removeCallbacks(fallbackRunnable)
            VariantFallback.Settle.SWITCHED -> {
                main.removeCallbacks(fallbackRunnable)
                if (!request.incognito) {
                    item.variantGroup?.let { group -> PlayerEvents.variant(group, item.key, automatic = true)?.let { PlayerSettingsStore.queueEvent(this, it) } }
                }
            }
        }
    }

    /**
     * The version being opened has not started within VariantFallback.AUTO_SWITCH_MS: the next version of the channel
     * not tried yet plays through switchTo (which also ends a reconnect cycle of the old one), with "A abrir em FHD…".
     */
    private fun onFallbackTimeout() {
        val item = request.items.getOrNull(currentIndex) ?: return
        val p = player
        if (firstFrameShown || p?.isPlaying == true) { settleFallback(); return }
        if (!fallback.watching(item.key)) return
        // Still loading (media arriving, no error or reconnect): more time, up to VariantFallback.MAX_WAIT_MS. Only a version
        // that is stuck or failing gives way (device test: slow channels were switched before their first frame).
        val buffered = p?.totalBufferedDuration ?: 0L
        val failing = statusKind == StatusKind.RECONNECTING || statusKind == StatusKind.RECOVERING || statusKind == StatusKind.OFFLINE
        val loading = p != null && p.playbackState == Player.STATE_BUFFERING && !failing && buffered > 0L && buffered != fallbackBufferedMs
        fallbackBufferedMs = buffered
        if (VariantFallback.keepsWaiting(loading, SystemClock.elapsedRealtime() - fallbackArmedAt)) {
            main.postDelayed(fallbackRunnable, VariantFallback.RECHECK_MS)
            return
        }
        val next = fallback.onTimeout(item) ?: return
        val index = currentIndex
        val nextRequest = request.withVariantAt(index, next)
        if (nextRequest === request) return
        request = nextRequest
        switchTo(index, getString(R.string.player_opening_variant, next.label), automatic = true)
    }

    private fun stopFallback() {
        main.removeCallbacks(fallbackRunnable)
        fallback.cancel()
    }

    /** "Qualidade · FHD" in the controls, only for a live channel with several versions. */
    private fun updateVariantsButton() {
        if (!::variantsButton.isInitialized) return
        val item = request.items.getOrNull(currentIndex)
        val label = item?.variants?.getOrNull(item.currentVariantIndex())?.label
        val show = request.live && !request.catchup && item != null && item.variants.size > 1 && label != null
        if (show) variantsButton.text = getString(R.string.player_variant_button, label)
        variantsButton.visibility = if (show) View.VISIBLE else View.GONE
    }

    private fun showQualityPanel(opener: View?) {
        val item = request.items.getOrNull(currentIndex) ?: return
        if (!request.live || item.variants.size < 2) return
        hideInfoOverlay()
        hideChannelPanel(restoreFocus = false)
        hideGuide(restoreFocus = false)
        panelOpener = opener
        view.hideController()
        findViewById<TextView>(R.id.quality_list_name).text = item.title
        qualityAdapter.notifyDataSetChanged()
        setOverlay(qualityScrim, true)
        val current = item.currentVariantIndex()
        if (current >= 0) qualityList.setItemChecked(current, true)
        trapPanelFocus(true)
        focusPanelRow(qualityList, panelInitialRow(current, item.variants.size), initial = true)
    }

    private fun hideQualityPanel(restoreFocus: Boolean = true) {
        if (!::qualityScrim.isInitialized || qualityScrim.visibility != View.VISIBLE) return
        setOverlay(qualityScrim, false)
        if (!panelOpen()) trapPanelFocus(false)
        if (restoreFocus) restoreFocus()
    }

    /**
     * Plays another version of the playing channel through the same path as a channel change (switchTo: fresh recovery
     * budget, live edge) and leaves the choice for the web app, which remembers it as the channel's preferred version.
     */
    private fun switchVariant(v: PlayVariant) {
        val index = currentIndex
        val item = request.items.getOrNull(index) ?: return
        val next = request.withVariantAt(index, v)
        if (next === request) return
        request = next
        if (!request.incognito) {
            item.variantGroup?.let { group -> PlayerEvents.variant(group, v.key)?.let { PlayerSettingsStore.queueEvent(this, it) } }
        }
        switchTo(index)
    }

    /**
     * While a side panel is open the PlayerView (and its controller) can take no focus, so a focus search
     * leaving the list can never land on the seek bar or the top-bar buttons underneath.
     */
    private fun trapPanelFocus(open: Boolean) {
        view.descendantFocusability = if (open) ViewGroup.FOCUS_BLOCK_DESCENDANTS else ViewGroup.FOCUS_AFTER_DESCENDANTS
    }

    /** Selects and focuses [row], keeping it on screen; one-row moves scroll only as far as needed. */
    private fun focusPanelRow(list: ListView, row: Int, initial: Boolean = false) {
        if (row < 0) { list.requestFocus(); return }
        if (!list.hasFocus()) list.requestFocus()
        val minTop = list.paddingTop
        if (initial) {
            list.setSelectionFromTop(row, minTop + (PANEL_INITIAL_OFFSET_DP * resources.displayMetrics.density).toInt())
            return
        }
        val child = list.getChildAt(row - list.firstVisiblePosition)
        val top = if (child != null) {
            child.top.coerceIn(minTop, (list.height - list.paddingBottom - child.height).coerceAtLeast(minTop))
        } else if (row > list.selectedItemPosition) {
            (list.height - list.paddingBottom - (list.getChildAt(0)?.height ?: 0)).coerceAtLeast(minTop)
        } else {
            minTop
        }
        list.setSelectionFromTop(row, top)
    }

    /**
     * D-pad while a side panel is open (see panelKeyAction in PanelKeyLogic.kt). Returns null for keys the
     * panel leaves alone; panel keys are consumed on both down and up so the PlayerView never sees them.
     */
    private fun handlePanelKey(event: KeyEvent): Boolean? {
        val (list, close) = when {
            subtitlesScrim.visibility == View.VISIBLE -> subtitlesList to subtitlesClose
            qualityScrim.visibility == View.VISIBLE -> qualityList to qualityClose
            guideScrim.visibility == View.VISIBLE -> guideList to guideClose
            channelScrim.visibility == View.VISIBLE -> channelList to channelClose
            else -> return null
        }
        // The row "playing" in this list: the channel, (Quality) the version, or (Subtitles) the subtitle on.
        val playingRow = when {
            list === qualityList -> request.items.getOrNull(currentIndex)?.currentVariantIndex() ?: 0
            list === subtitlesList -> selectedSubtitleRow()
            else -> currentIndex
        }
        val key = when (event.keyCode) {
            KeyEvent.KEYCODE_DPAD_UP -> PanelKey.UP
            KeyEvent.KEYCODE_DPAD_DOWN -> PanelKey.DOWN
            KeyEvent.KEYCODE_DPAD_LEFT -> PanelKey.LEFT
            KeyEvent.KEYCODE_DPAD_RIGHT -> PanelKey.RIGHT
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> PanelKey.OK
            else -> return null
        }
        if (event.action != KeyEvent.ACTION_DOWN) return true
        val focused = currentFocus
        val focus = when {
            focused === close -> PanelFocus.CLOSE
            focused != null && (focused === list || isDescendant(list, focused)) -> PanelFocus.LIST
            else -> PanelFocus.OUTSIDE
        }
        // Long-press OK repeats: act once.
        if (key == PanelKey.OK && event.repeatCount > 0) return true
        when (val action = panelKeyAction(key, focus, list.selectedItemPosition, playingRow, list.count)) {
            is PanelAction.SelectRow -> focusPanelRow(list, action.index)
            is PanelAction.Activate -> list.performItemClick(list.getChildAt(action.index - list.firstVisiblePosition), action.index, action.index.toLong())
            PanelAction.FocusClose -> close.requestFocus()
            PanelAction.Close -> close.performClick()
            PanelAction.Consume -> Unit
            PanelAction.PassThrough -> return null
        }
        return true
    }

    private fun isDescendant(parent: View, child: View): Boolean {
        var p = child.parent
        while (p is View) { if (p === parent) return true; p = p.parent }
        return false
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
            // What is on now, from the guide the web app sent (same guideAt as the mini-guide); hidden without one.
            val now = guideAt(item.programmes, System.currentTimeMillis()).now
            row.findViewById<TextView>(R.id.nx_row_now).apply { text = now?.title.orEmpty(); visibility = if (now == null) View.GONE else View.VISIBLE }
            return row
        }
    }

    /** "Quality" rows (the channel list's row layout): the version's label, its own channel name, and "playing". */
    private inner class QualityAdapter : BaseAdapter() {
        private fun variants() = request.items.getOrNull(currentIndex)?.variants.orEmpty()
        override fun getCount() = variants().size
        override fun getItem(position: Int) = variants()[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.item_nx_channel, parent, false)
            val v = variants()[position]
            val playing = v.key == request.items.getOrNull(currentIndex)?.key
            row.findViewById<TextView>(R.id.nx_row_number).visibility = View.GONE
            row.findViewById<TextView>(R.id.nx_row_name).apply {
                text = v.label
                setTextColor(getColor(if (playing) R.color.champagne else R.color.ivory))
            }
            row.findViewById<TextView>(R.id.nx_row_now).apply { text = v.title; visibility = if (v.title.isEmpty()) View.GONE else View.VISIBLE }
            row.findViewById<View>(R.id.nx_row_playing).visibility = if (playing) View.VISIBLE else View.GONE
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

    // ---------- online subtitles (OpenSubtitles.com) ----------
    //
    // VOD only, when the build has an OpenSubtitles key (OpenSubtitles.available) and the web app sent what to search
    // (PlayItem.subtitleSearch). The app's CC opens a side panel like "Quality": "Off", the subtitles the player has, and
    // "Search subtitles online", which lists the results (language · release · downloads, "via OpenSubtitles.com"). A
    // result is downloaded off the main thread (OpenSubtitlesClient: cached by file id, so the daily quota is spent once
    // per file), added to the playing item as a side-loaded track through playItem at the current position, and selected
    // with the subtitle list's own selection code. The choice goes to the web app (per profile; never in incognito), which
    // sends it back with the item so it is applied at start when the file is still cached — never downloaded at start.

    /** A subtitle file side-loaded into an item, and its track. */
    private class OnlineSub(val chosen: ChosenSubtitle, val file: File, val spec: SubtitleTrackSpec)

    /** Rows of the subtitles panel: the options page, then the search page (status, results, "Try again"). */
    private sealed class SubRow {
        class Off(val selected: Boolean) : SubRow()
        class Track(val group: Tracks.Group, val index: Int, val name: String, val selected: Boolean) : SubRow()
        object Search : SubRow()
        class Status(val text: String) : SubRow()
        class Result(val result: SubtitleResult) : SubRow()
        object Retry : SubRow()
    }

    /** VOD with online subtitles: the app's CC (nx_subtitles) is offered, even when the file has no subtitles. Live never. */
    private fun onlineSubtitlesOffered(): Boolean =
        OpenSubtitles.available && !request.live && !request.catchup && request.items.getOrNull(currentIndex)?.subtitleSearch != null

    private fun updateSubtitlesButton() {
        if (!::subtitlesButton.isInitialized) return
        subtitlesButton.visibility = if (onlineSubtitlesOffered()) View.VISIBLE else View.GONE
    }

    private fun subtitlesPanelOpen() = ::subtitlesScrim.isInitialized && subtitlesScrim.visibility == View.VISIBLE

    private fun showSubtitlesPanel(opener: View?) {
        if (!onlineSubtitlesOffered()) return
        hideInfoOverlay()
        panelOpener = opener
        view.hideController()
        setOverlay(subtitlesScrim, true)
        trapPanelFocus(true)
        showSubtitleOptions()
    }

    private fun hideSubtitlesPanel(restoreFocus: Boolean = true) {
        if (!subtitlesPanelOpen()) return
        setOverlay(subtitlesScrim, false)
        subtitleResultsMode = false
        if (!panelOpen()) trapPanelFocus(false)
        if (restoreFocus) restoreFocus()
    }

    /** The options page: "Off", the subtitles the player has (the file's and one added online), "Search subtitles online". */
    private fun showSubtitleOptions() {
        subtitleResultsMode = false
        subtitlesTitle.setText(R.string.player_subtitles)
        subtitlesListName.text = request.items.getOrNull(currentIndex)?.title.orEmpty()
        val rows = subtitleOptionRows()
        setSubtitleRows(rows, rows.indexOfFirst { isSelectedRow(it) }.coerceAtLeast(0), checked = true)
    }

    private fun isSelectedRow(row: SubRow) = (row is SubRow.Off && row.selected) || (row is SubRow.Track && row.selected)

    private fun subtitleOptionRows(): List<SubRow> {
        val tracks = player?.currentTracks
        // As Media3's own subtitle list: the supported text tracks, forced ones left out (they cannot be turned off).
        val refs = if (tracks == null) emptyList() else trackRefs(tracks, C.TRACK_TYPE_TEXT).filter { (it.group.getTrackFormat(it.index).selectionFlags and C.SELECTION_FLAG_FORCED) == 0 }
        val names = DefaultTrackNameProvider(resources)
        val rows = ArrayList<SubRow>()
        rows += SubRow.Off(refs.none { it.group.isTrackSelected(it.index) })
        for (r in refs) rows += SubRow.Track(r.group, r.index, names.getTrackName(r.group.getTrackFormat(r.index)), r.group.isTrackSelected(r.index))
        rows += SubRow.Search
        return rows
    }

    private fun setSubtitleRows(rows: List<SubRow>, focus: Int, checked: Boolean = false) {
        subtitleRows = rows
        subtitlesAdapter.notifyDataSetChanged()
        subtitlesList.clearChoices()
        if (checked && focus in rows.indices) subtitlesList.setItemChecked(focus, true)
        focusPanelRow(subtitlesList, panelInitialRow(focus, rows.size), initial = true)
    }

    /** The row D-pad starts from: the subtitle on (options) or the first result (search). */
    private fun selectedSubtitleRow(): Int =
        if (subtitleResultsMode) subtitleRows.indexOfFirst { it is SubRow.Result || it is SubRow.Retry }.coerceAtLeast(0)
        else subtitleRows.indexOfFirst { isSelectedRow(it) }.coerceAtLeast(0)

    private fun onSubtitleRow(row: SubRow?) {
        val p = player ?: return
        when (row) {
            is SubRow.Off -> {
                // Subtitles off as the per-series memory turns them off (onSeriesTracks).
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
                rememberOnlineChoice(null)
                hideSubtitlesPanel()
            }
            is SubRow.Track -> {
                // Media3's own track choice (PlayerControlView's subtitle list).
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                    .setOverrideForType(TrackSelectionOverride(row.group.mediaTrackGroup, row.index))
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    .build()
                val f = row.group.getTrackFormat(row.index)
                val sub = request.items.getOrNull(currentIndex)?.key?.let { onlineSubs[it] }
                rememberOnlineChoice(sub?.takeIf { OpenSubtitlesLogic.matchesTrack(f.id, f.label, it.spec) }?.chosen)
                hideSubtitlesPanel()
            }
            SubRow.Search -> searchSubtitles(force = false)
            SubRow.Retry -> searchSubtitles(force = true)
            is SubRow.Result -> downloadSubtitle(row.result)
            is SubRow.Status, null -> Unit
        }
    }

    /** The search page: the results for this film / episode (searched once per player session), "via OpenSubtitles.com". */
    private fun searchSubtitles(force: Boolean) {
        val item = request.items.getOrNull(currentIndex) ?: return
        val search = item.subtitleSearch ?: return
        val key = item.key
        subtitleResultsMode = true
        subtitlesTitle.setText(R.string.player_subs_online_title)
        subtitlesListName.setText(R.string.player_subs_attribution)
        val known = subtitleResults[key]
        if (known != null && !force) { showSubtitleResults(known, null); return }
        setSubtitleRows(listOf(SubRow.Status(getString(R.string.player_subs_searching))), 0)
        if (subtitleBusy != null) return
        subtitleBusy = key
        val client = OpenSubtitles.client(this)
        OpenSubtitles.background {
            val outcome = client.search(search)
            main.post {
                if (isDestroyed) return@post
                subtitleBusy = null
                when (outcome) {
                    is SearchOutcome.Found -> {
                        val ranked = OpenSubtitlesLogic.rank(outcome.results, search.languages)
                        subtitleResults[key] = ranked
                        if (showingResultsFor(key)) showSubtitleResults(ranked, null)
                    }
                    is SearchOutcome.Failed -> if (showingResultsFor(key)) showSubtitleResults(emptyList(), outcome.failure)
                }
            }
        }
    }

    private fun showingResultsFor(key: String) = subtitlesPanelOpen() && subtitleResultsMode && request.items.getOrNull(currentIndex)?.key == key

    /** The results, after a status row when something went wrong ("Try again" when there is nothing else to pick). */
    private fun showSubtitleResults(results: List<SubtitleResult>, failure: SubtitleFailure?) {
        val rows = ArrayList<SubRow>()
        if (failure != null) rows += SubRow.Status(subtitleFailureText(failure))
        for (r in results) rows += SubRow.Result(r)
        if (results.isEmpty() && failure != null && failure.kind != SubtitleErrorKind.INVALID_KEY) rows += SubRow.Retry
        setSubtitleRows(rows, rows.indexOfFirst { it is SubRow.Result || it is SubRow.Retry }.coerceAtLeast(0))
    }

    private fun downloadSubtitle(r: SubtitleResult) {
        val item = request.items.getOrNull(currentIndex) ?: return
        if (subtitleBusy != null) return
        val key = item.key
        subtitleBusy = key
        setSubtitleRows(listOf(SubRow.Status(getString(R.string.player_subs_downloading))), 0)
        // Cached by file id; incognito keeps it for this player session only.
        val keep = if (request.incognito) SubtitleKeep.SESSION else SubtitleKeep.CACHE
        val client = OpenSubtitles.client(this)
        OpenSubtitles.background {
            val outcome = client.download(r.fileId, keep)
            main.post {
                if (isDestroyed) return@post
                subtitleBusy = null
                when (outcome) {
                    is DownloadOutcome.Saved -> {
                        val file = outcome.file
                        if (file == null || request.items.getOrNull(currentIndex)?.key != key) return@post
                        hideSubtitlesPanel()
                        applyOnlineSubtitle(key, ChosenSubtitle(r.fileId, r.language, r.release.ifBlank { null }, outcome.format), file)
                    }
                    is DownloadOutcome.Failed -> if (showingResultsFor(key)) showSubtitleResults(subtitleResults[key].orEmpty(), outcome.failure)
                }
            }
        }
    }

    /**
     * The downloaded subtitle joins the playing film / episode as a side-loaded track: the item is loaded again at the
     * current position through playItem (the path the stale stream-info retry takes), with the subtitle in its MediaItem
     * (toMediaItem), and the track is selected as soon as it appears (selectOnlineSubtitle).
     */
    private fun applyOnlineSubtitle(key: String, chosen: ChosenSubtitle, file: File) {
        if (request.items.getOrNull(currentIndex)?.key != key) return
        onlineSubs[key] = OnlineSub(chosen, file, OpenSubtitlesLogic.trackSpec(chosen.fileId, chosen.format, chosen.language, subtitleLanguageName(chosen.language)))
        rememberOnlineChoice(chosen)
        // In the background (player released): initPlayer adds it when playback comes back.
        val p = player ?: return
        val position = if (p.playbackState != Player.STATE_IDLE) p.currentPosition else savedPositionMs
        savedPositionMs = position
        playItem(currentIndex, position)
    }

    /**
     * The online subtitle of [item]: the one picked in this session, else the one this profile chose before when its file
     * is still cached. Never downloaded here: no quota is spent when playback starts.
     */
    private fun onlineSubtitleFor(item: PlayItem): OnlineSub? {
        if (request.live || request.catchup || !OpenSubtitles.available) return null
        onlineSubs[item.key]?.let { if (it.file.isFile) return it }
        val chosen = item.subtitleSearch?.chosen ?: return null
        val known = rememberedOnline[item.key]
        if (known != null && known != chosen.fileId) return null // turned off or changed in this session
        val file = OpenSubtitles.client(this).cache.cached(chosen.fileId) ?: return null
        val format = SubtitleCache.formatOf(file)
        val sub = OnlineSub(chosen.copy(format = format), file, OpenSubtitlesLogic.trackSpec(chosen.fileId, format, chosen.language, subtitleLanguageName(chosen.language)))
        onlineSubs[item.key] = sub
        return sub
    }

    /**
     * Media source factory for an item with a side-loaded subtitle: the same DefaultMediaSourceFactory over the same NexusHttp
     * factory as the player's own, which can also read the subtitle file from the app's cache (DefaultDataSource: file://
     * here, http(s) still through NexusHttp). Items without one keep setMediaItem and the player's factory.
     */
    private fun sideLoadingSourceFactory(): DefaultMediaSourceFactory? =
        streamHttp?.let { DefaultMediaSourceFactory(DefaultDataSource.Factory(this, it)) }

    /** After playItem: selects the side-loaded subtitle once its track is known, with the subtitle list's own selection code. */
    private fun selectOnlineSubtitle(tracks: Tracks) {
        val key = onlineSelectKey ?: return
        val p = player ?: return
        val sub = onlineSubs[key]
        if (sub == null || request.items.getOrNull(currentIndex)?.key != key) { onlineSelectKey = null; return }
        val ref = trackRefs(tracks, C.TRACK_TYPE_TEXT).firstOrNull { r ->
            val f = r.group.getTrackFormat(r.index)
            OpenSubtitlesLogic.matchesTrack(f.id, f.label, sub.spec)
        } ?: return
        onlineSelectKey = null
        val params = p.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(ref.group.mediaTrackGroup, ref.index))
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .build()
        ownTrackParams = params
        p.trackSelectionParameters = params
    }

    /** Tells the web app (per profile) which online subtitle this item has now, once per change. Never in incognito. */
    private fun rememberOnlineChoice(chosen: ChosenSubtitle?) {
        val item = request.items.getOrNull(currentIndex) ?: return
        val search = item.subtitleSearch ?: return
        val now = rememberedOnline[item.key] ?: (search.chosen?.fileId ?: 0L)
        val next = chosen?.fileId ?: 0L
        if (next == 0L) onlineSubs.remove(item.key)
        if (next == now) return
        rememberedOnline[item.key] = next
        if (!request.incognito) PlayerEvents.subtitle(item.key, chosen)?.let { PlayerSettingsStore.queueEvent(this, it) }
    }

    private fun subtitleFailureText(f: SubtitleFailure): String = when (f.kind) {
        SubtitleErrorKind.NO_RESULTS -> getString(R.string.player_subs_none, searchLanguagesText())
        SubtitleErrorKind.QUOTA -> f.resetAtMs?.let { getString(R.string.player_subs_quota_reset, timeFormat.format(Date(it))) } ?: getString(R.string.player_subs_quota)
        SubtitleErrorKind.NETWORK -> getString(R.string.player_subs_network)
        SubtitleErrorKind.INVALID_KEY -> getString(R.string.player_subs_invalid_key)
        SubtitleErrorKind.SERVER -> getString(R.string.player_subs_server)
        SubtitleErrorKind.BAD_FILE -> getString(R.string.player_subs_bad_file)
    }

    private fun searchLanguagesText(): String =
        request.items.getOrNull(currentIndex)?.subtitleSearch?.languages.orEmpty().joinToString(", ") { subtitleLanguageName(it) }

    private fun uiLocale(): Locale = resources.configuration.locales[0] ?: Locale.getDefault()

    /** "Português (BR)", "Inglês"…; other codes by the system's language names. */
    private fun subtitleLanguageName(code: String): String = when (code.lowercase(Locale.ROOT)) {
        "pt-br" -> getString(R.string.player_subs_lang_pt_br)
        "pt-pt" -> getString(R.string.player_subs_lang_pt_pt)
        "en" -> getString(R.string.player_subs_lang_en)
        "es" -> getString(R.string.player_subs_lang_es)
        else -> {
            val locale = uiLocale()
            Locale.forLanguageTag(code).getDisplayLanguage(locale).replaceFirstChar { it.titlecase(locale) }.ifBlank { code }
        }
    }

    /** "1 234 downloads · Hearing impaired · Machine-translated". */
    private fun subtitleResultDetail(r: SubtitleResult): String {
        val count = r.downloads.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        val parts = mutableListOf(resources.getQuantityString(R.plurals.player_subs_downloads, count, NumberFormat.getIntegerInstance(uiLocale()).format(r.downloads)))
        if (r.hearingImpaired) parts += getString(R.string.player_subs_hearing_impaired)
        if (r.machineTranslated) parts += getString(R.string.player_subs_machine)
        return parts.joinToString(" · ")
    }

    /** Subtitles panel rows (the channel list's row layout): the subtitle on in Champagne with the "on" tag. */
    private inner class SubtitlesAdapter : BaseAdapter() {
        override fun getCount() = subtitleRows.size
        override fun getItem(position: Int): Any = subtitleRows[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView ?: layoutInflater.inflate(R.layout.item_nx_channel, parent, false)
            val name = row.findViewById<TextView>(R.id.nx_row_name)
            val detail = row.findViewById<TextView>(R.id.nx_row_now)
            var text = ""
            var sub: String? = null
            var active = false
            var status = false
            when (val r = subtitleRows[position]) {
                is SubRow.Off -> { text = getString(R.string.player_subs_off); active = r.selected }
                is SubRow.Track -> { text = r.name; active = r.selected }
                SubRow.Search -> { text = getString(R.string.player_subs_search_online); sub = getString(R.string.player_subs_attribution) }
                is SubRow.Status -> { text = r.text; status = true }
                is SubRow.Result -> {
                    text = "${subtitleLanguageName(r.result.language)} · ${r.result.release.ifBlank { r.result.fileName ?: r.result.fileId.toString() }}"
                    sub = subtitleResultDetail(r.result)
                }
                SubRow.Retry -> text = getString(R.string.player_subs_retry)
            }
            row.findViewById<TextView>(R.id.nx_row_number).visibility = View.GONE
            name.text = text
            name.maxLines = if (status) 8 else 2
            name.setTextColor(getColor(if (active) R.color.champagne else if (status) R.color.muted else R.color.ivory))
            detail.text = sub.orEmpty()
            detail.visibility = if (sub == null) View.GONE else View.VISIBLE
            row.findViewById<TextView>(R.id.nx_row_playing).apply {
                setText(R.string.player_subs_active)
                visibility = if (active) View.VISIBLE else View.GONE
            }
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
        aspectPref = AspectLogic.next(aspectPref)
        request.items.getOrNull(currentIndex)?.let { AspectOverrideStore.put(this, aspectKey(it), aspectPref) }
        applyAspect()
        Toast.makeText(this, getString(R.string.player_aspect_changed, getString(aspectLabel(aspectPref))), Toast.LENGTH_SHORT).show()
    }

    /** Per-channel / per-content key of the manual picture-size override. */
    private fun aspectKey(item: PlayItem) = item.key

    private fun aspectLabel(pref: AspectPref) = when (pref) {
        AspectPref.AUTO -> R.string.aspect_auto
        AspectPref.FIT -> R.string.aspect_fit
        AspectPref.FILL -> R.string.aspect_fill
        AspectPref.STRETCH -> R.string.aspect_stretch
    }

    /** Applies [aspectPref] for the current video and view size (AUTO: AspectLogic). */
    private fun applyAspect() {
        if (!::view.isInitialized) return
        val vs = player?.videoSize ?: VideoSize.UNKNOWN
        val mode = when (AspectLogic.resolve(aspectPref, vs.width, vs.height, vs.pixelWidthHeightRatio, view.width, view.height)) {
            AspectLogic.Resolved.FIT -> AspectRatioFrameLayout.RESIZE_MODE_FIT
            AspectLogic.Resolved.ZOOM -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            AspectLogic.Resolved.STRETCH -> AspectRatioFrameLayout.RESIZE_MODE_FILL
        }
        if (view.resizeMode != mode) view.resizeMode = mode
    }

    /** Remembers what this start resolved (final URL after redirects, container) for the next zap to this channel. */
    private fun rememberStreamInfo() {
        if (request.incognito) { infoKey = null; return }
        val key = infoKey ?: return
        val p = player ?: return
        val item = request.items.getOrNull(currentIndex) ?: return
        if (StreamInfo.keyOf(item.key, item.url) != key) return
        val kind = when (p.currentManifest) {
            is HlsManifest -> StreamKind.HLS
            is DashManifest -> StreamKind.DASH
            else -> StreamKind.PROGRESSIVE
        }
        val final = resolvedUrl ?: requestedUrl ?: item.url
        if (!final.startsWith("http://") && !final.startsWith("https://")) return
        StreamInfoStore.put(this, key, StreamInfo(final, kind))
        infoKey = null // once per start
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
        handlePanelKey(event)?.let { return it }
        when (code) {
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> if (request.live) { if (down) zap(+1); return true }
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> if (request.live) { if (down) zap(-1); return true }
            KeyEvent.KEYCODE_MEDIA_NEXT -> if (request.live) { if (down) zap(+1); return true }
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> if (request.live) { if (down) zap(-1); return true }
            // Info: first press shows the channel / programme banner; pressed again (banner up) opens the guide.
            KeyEvent.KEYCODE_INFO -> if (request.live && !panelOpen() && infoOverlay.visibility != View.VISIBLE && !view.isControllerFullyVisible) {
                if (down && event.repeatCount == 0) showInfoOverlay()
                return true
            }
        }
        when (code) {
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
            main.removeCallbacks(hideInfoRunnable)
            infoOverlay.visibility = View.GONE
            hideChannelPanel(restoreFocus = false)
            hideGuide(restoreFocus = false)
            hideQualityPanel(restoreFocus = false)
            hideSubtitlesPanel(restoreFocus = false)
            pipHidden.clear()
            listOf(statusPanel, statusChip, messagePanel, upNext).forEach { if (it.visibility == View.VISIBLE) { pipHidden.add(it); it.visibility = View.GONE } }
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
        val b = PictureInPictureParams.Builder().setAspectRatio(pipRatio())
        val r = Rect()
        if (view.getGlobalVisibleRect(r) && !r.isEmpty) b.setSourceRectHint(r)
        // Android 12+: going home with the gesture/button enters PiP smoothly while playing.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(playing)
        return b.build()
    }

    /** PiP window shaped like the video (Android accepts 1:2.39 … 2.39:1); 16:9 while unknown. */
    private fun pipRatio(): Rational {
        val vs = player?.videoSize ?: return Rational(16, 9)
        val a = AspectLogic.videoAspect(vs.width, vs.height, vs.pixelWidthHeightRatio) ?: return Rational(16, 9)
        return Rational((a.coerceIn(1f / 2.39f, 2.39f) * 1000).toInt(), 1000)
    }

    private fun updatePip(playing: Boolean) {
        // Devices without the feature (many Android TV / Fire TV boxes) get no PiP at all.
        if (pipSupported && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isFinishing) runCatching { setPictureInPictureParams(pipParams(playing)) }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Android 8–11: PiP must be requested here; from 12 on, auto-enter (above) handles it.
        if (pipSupported && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Build.VERSION.SDK_INT < Build.VERSION_CODES.S && player?.isPlaying == true) {
            runCatching { enterPictureInPictureMode(pipParams(true)) }
        }
    }

    /**
     * "Guide" while watching: Android 12+ moves a picture-in-picture activity into its own task, so the
     * app's Live TV can come to the front while the channel keeps playing in the small window. Earlier
     * versions pin the whole task, so the action is not offered there.
     */
    private fun canOpenGuideInPip() = pipSupported && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    private fun openGuideInPip() {
        if (!canOpenGuideInPip() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val entered = runCatching { enterPictureInPictureMode(pipParams(true)) }.getOrDefault(false)
        if (!entered) return
        val intent = Intent(this, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_ROUTE, ReminderLogic.LIVE_GUIDE_ROUTE)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        // Start the app in ITS task, not the pinned one: some launchers (One UI) otherwise put the app's
        // screen inside the small PiP window while the video stayed full screen.
        val am = getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val appTask = runCatching { am.appTasks.firstOrNull { appTaskId(it.taskInfo) != taskId } }.getOrNull()
        if (appTask != null) {
            runCatching { appTask.moveToFront(); appTask.startActivity(this, intent, null) }
                .onFailure { startActivity(intent) }
        } else {
            startActivity(intent)
        }
    }

    /** TaskInfo.taskId is API 29+; RecentTaskInfo.id carries the same value before that. */
    @Suppress("DEPRECATION")
    private fun appTaskId(info: android.app.ActivityManager.RecentTaskInfo): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.taskId else info.id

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

    private fun isTvDevice(): Boolean =
        (getSystemService(UI_MODE_SERVICE) as? UiModeManager)?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
            packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)

    /** Phones/tablets play in landscape (either way, by the sensor); TV is untouched. */
    private fun applyPhoneOrientation() {
        touchPlayer = shouldForceLandscape(isTvDevice(), packageManager.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN))
        if (!touchPlayer) return
        previousOrientation = requestedOrientation
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    }

    override fun finish() {
        previousOrientation?.let { requestedOrientation = it }
        previousOrientation = null
        super.finish()
    }

    /** Vertical swipes: left half = brightness of this window, right half = media volume (touch only). */
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (!touchPlayer || inPip || player == null || overlayOpen()) { swipe?.up(); return super.dispatchTouchEvent(ev) }
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val d = resources.displayMetrics.density
                val root = window.decorView
                val edge = (24 * d).toInt()
                swipe = SwipeGesture(
                    width = root.width, height = root.height, slopPx = 16 * d,
                    edgeLeft = maxOf(edge, gestureInsets[0]), edgeTop = gestureInsets[1], edgeRight = maxOf(edge, gestureInsets[2]), edgeBottom = gestureInsets[3],
                    // The title bar at the top and the seek bar / buttons at the bottom keep their own touches.
                    excludeTopPx = (72 * d).toInt(), excludeBottomPx = (110 * d).toInt(),
                ).also { it.down(ev.x, ev.y) }
            }
            MotionEvent.ACTION_MOVE -> {
                val g = swipe ?: return super.dispatchTouchEvent(ev)
                val wasEngaged = g.engaged
                val level = g.move(ev.x, ev.y) { currentLevel(it) }
                if (level != null) {
                    if (!wasEngaged) {
                        // The PlayerView saw the start of this touch: cancel it so no tap toggles the controls.
                        val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                        super.dispatchTouchEvent(cancel)
                        cancel.recycle()
                    }
                    applyLevel(g.target, level)
                    return true
                }
                if (g.engaged) return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                val consumed = swipe?.up() == true
                swipe = null
                if (consumed) return true
            }
            MotionEvent.ACTION_POINTER_DOWN -> if (swipe?.engaged == true) return true else swipe?.up()
        }
        return super.dispatchTouchEvent(ev)
    }

    private fun overlayOpen(): Boolean =
        (::guideScrim.isInitialized && guideScrim.visibility == View.VISIBLE) ||
            (::channelScrim.isInitialized && channelScrim.visibility == View.VISIBLE) ||
            (::qualityScrim.isInitialized && qualityScrim.visibility == View.VISIBLE) ||
            subtitlesPanelOpen() ||
            (::messagePanel.isInitialized && messagePanel.visibility == View.VISIBLE)

    private fun audio() = getSystemService(AUDIO_SERVICE) as? AudioManager

    private fun currentLevel(target: SwipeTarget): Float = when (target) {
        SwipeTarget.VOLUME -> audio()?.let { volumeLevel(it.getStreamVolume(AudioManager.STREAM_MUSIC), it.getStreamMaxVolume(AudioManager.STREAM_MUSIC)) } ?: 0f
        SwipeTarget.BRIGHTNESS -> {
            // Reading the system level needs no permission; only this window's brightness is ever changed.
            val system = runCatching { Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS) / 255f }.getOrDefault(0.5f)
            brightnessLevel(window.attributes.screenBrightness, system)
        }
        SwipeTarget.NONE -> 0f
    }

    private fun applyLevel(target: SwipeTarget, level: Float) {
        when (target) {
            SwipeTarget.VOLUME -> audio()?.let { a ->
                val max = a.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                val index = volumeIndex(level, max)
                if (index != a.getStreamVolume(AudioManager.STREAM_MUSIC)) a.setStreamVolume(AudioManager.STREAM_MUSIC, index, 0)
                showSwipeIndicator(target, volumeLevel(index, max))
            }
            SwipeTarget.BRIGHTNESS -> {
                window.attributes = window.attributes.apply { screenBrightness = brightnessFor(level) }
                showSwipeIndicator(target, level)
            }
            SwipeTarget.NONE -> Unit
        }
    }

    /** Discreet Carbon card with a Champagne icon and level bar, centred-left/right; fades out after the swipe. */
    private fun showSwipeIndicator(target: SwipeTarget, level: Float) {
        val box = swipeIndicator ?: run {
            val d = resources.displayMetrics.density
            val icon = ImageView(this)
            val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 100
                progressTintList = ColorStateList.valueOf(getColor(R.color.champagne))
                progressBackgroundTintList = ColorStateList.valueOf(getColor(R.color.ivory))
            }
            LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.bg_nx_card)
                val p = (14 * d).toInt()
                setPadding(p, (10 * d).toInt(), p, (10 * d).toInt())
                addView(icon, LinearLayout.LayoutParams((22 * d).toInt(), (22 * d).toInt()))
                addView(bar, LinearLayout.LayoutParams((120 * d).toInt(), (4 * d).toInt()).apply { marginStart = (12 * d).toInt() })
                visibility = View.GONE
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                this@PlayerActivity.findViewById<ViewGroup>(android.R.id.content).addView(this, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = (72 * d).toInt() })
                swipeIcon = icon; swipeBar = bar; swipeIndicator = this
            }
        }
        swipeIcon?.setImageResource(if (target == SwipeTarget.VOLUME) R.drawable.ic_nx_volume else R.drawable.ic_nx_brightness)
        swipeIcon?.contentDescription = getString(if (target == SwipeTarget.VOLUME) R.string.gesture_volume else R.string.gesture_brightness)
        swipeBar?.progress = (level * 100).toInt()
        main.removeCallbacks(hideSwipeIndicator)
        box.animate().cancel()
        if (box.visibility != View.VISIBLE) { box.alpha = 0f; box.visibility = View.VISIBLE }
        box.animate().alpha(1f).setDuration(120).start()
        main.postDelayed(hideSwipeIndicator, 900)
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
            NexusHttp.onOpened = null
            // The stream list (URLs may carry credentials) is only kept to survive process death.
            if (isFinishing) PlayRequestStore.clear(this, intent.getStringExtra(EXTRA_TOKEN))
            // Incognito: subtitles downloaded in this player are not kept.
            if (isFinishing && OpenSubtitles.available) OpenSubtitles.client(this).cache.clearSession()
        }
        restoreFrameRate()
        releasePlayer()
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        /** On opening a panel the playing row sits this far below the list top, with neighbours above it. */
        private const val PANEL_INITIAL_OFFSET_DP = 96
        /** The live player instance, if any (see onCreate). */
        private var current: WeakReference<PlayerActivity>? = null

        /**
         * The Live TV preview is about to open a connection: a full-screen player still alive (in
         * picture-in-picture, or finishing behind the Live screen) is released and closed first, so the
         * account never holds two streams at once. UI thread.
         */
        fun releaseForPreview() {
            val a = current?.get() ?: return
            if (a.isDestroyed) return
            a.releaseForExit()
            if (!a.isFinishing) a.finish()
        }
        /** Token for PlayRequestStore (current). */
        const val EXTRA_TOKEN = "app.nexus.player.REQUEST_TOKEN"
        /** Inline JSON request (older shells / small requests); still accepted. */
        const val EXTRA_REQUEST = "app.nexus.player.REQUEST"
        private const val STATE_INDEX = "index"
        private const val STATE_POSITION = "position"
        private const val ZAP_DELAY_MS = 400L
        /** How long the info bar stays after a channel change / Info press (controls hidden). */
        private const val INFO_BAR_MS = 6_000L
        private const val START_TIMEOUT_MS = 30_000L
        private const val HEALTHY_AFTER_MS = 15_000L
        private const val LIVE_TARGET_OFFSET_MS = 10_000L
        private const val UP_NEXT_SECONDS = 5
        private const val START_TAG = "NexusStart"
    }
}
