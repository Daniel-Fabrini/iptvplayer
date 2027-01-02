package app.nexus.player

import android.content.Context
import android.graphics.Outline
import android.net.ConnectivityManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.LayoutInflater
import android.view.View
import android.view.ViewOutlineProvider
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView

/**
 * Live TV channel preview: one small Media3 player over the WebView, at the rect the page reports
 * (NexusBridge.previewRect). Only one preview exists; starting another replaces it. It is released when the
 * page stops it, when the app goes to the background, and before the full-screen player opens (providers
 * that allow a single connection). States reach the page through window.__nexusPreview (PreviewLogic).
 * UI thread only.
 */
@OptIn(UnstableApi::class)
class PreviewPlayer(private val activity: MainActivity, private val root: FrameLayout, private val web: WebView) {
    private val main = Handler(Looper.getMainLooper())
    private var player: ExoPlayer? = null
    private var box: FrameLayout? = null
    private var request: PreviewRequest? = null
    private var state = PreviewState.IDLE
    private var rect: PixelRect? = null
    private var paused = false
    /** A preview asked for while paused (PreviewLogic.deferStart): started when the app is back in front. */
    private var deferred: PreviewRequest? = null
    /** One connection at a time; stale retries / opens of an older channel are ignored. */
    private val seq = PreviewSequencer()
    private var pendingOpen: Runnable? = null
    /** Xtream live channels open as TS, with the HLS address once after a TS failure (LiveStreamFormat). */
    private val liveTs = TsFallback()
    /** The current connection uses the final address remembered for the channel (StreamInfoStore: no redirect hop). */
    private var usedCache = false
    /** False for the one reopen after a remembered address failed: that one takes the channel's own address. */
    private var useCache = true
    private val tick = object : Runnable {
        override fun run() { updateOverlay(); main.postDelayed(this, 30_000) }
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            log("playbackState=$playbackState")
            if (playbackState == Player.STATE_BUFFERING) transition(PreviewEvent.BUFFERING)
        }

        override fun onRenderedFirstFrame() {
            log("first frame")
            request?.let { r -> liveTs.onFirstFrame(r.key)?.let { if (!r.incognito) TsHostStore.record(activity, it) } }
            transition(PreviewEvent.READY)
        }

        override fun onPlayerError(error: PlaybackException) {
            val p = player ?: return
            val status = (error.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode
            val cause = classifyPlaybackError(error.errorCode, status)
            // The raw diagnostic is for logcat only: the page gets a plain-language key.
            val detail = listOfNotNull(error.errorCodeName, status?.toString()).joinToString(" ")
            Log.w(TAG, "[nexus/preview] error $detail cause=$cause host=${request?.url?.let(::redactHost)}", error)
            // A live stream that fell behind its window: back to the live edge once, like the full player.
            if (cause == PlaybackCause.BEHIND_LIVE_WINDOW) { p.seekToDefaultPosition(); p.prepare(); return }
            val gen = seq.generation
            // Not from inside the player's own callback: release it first, then retry or report.
            val firstFrame = state == PreviewState.PLAYING
            main.post {
                if (!seq.isCurrent(gen) || player !== p) return@post
                releasePlayer()
                val req = request ?: return@post
                // A remembered final address that went stale, or a TS opening that failed before its first frame: the
                // next address at once (the channel's own, then its HLS form), without using the quiet retry.
                if (usedCache) {
                    usedCache = false
                    StreamInfoStore.invalidate(activity, StreamInfo.keyOf(req.key, req.url))
                    if (!firstFrame) { useCache = false; scheduleOpen(req, gen, seq.openDelay(SystemClock.elapsedRealtime())); return@post }
                }
                if (liveTs.onFailure(req.key, cause, firstFrame, deviceOffline())) {
                    log("TS failed ($cause): opening the HLS address")
                    scheduleOpen(req, gen, seq.openDelay(SystemClock.elapsedRealtime()))
                    return@post
                }
                val retry = seq.onFailure(gen, status)
                if (retry != null) {
                    log("quiet retry in ${retry}ms after $detail")
                    scheduleOpen(req, gen, retry)
                } else {
                    transition(PreviewEvent.FAILED, PreviewLogic.errorKey(cause, deviceOffline()))
                }
            }
        }
    }

    fun start(req: PreviewRequest) {
        if (PreviewLogic.deferStart(paused)) { deferred = req; log("start deferred: app not in front"); return }
        deferred = null
        cancelPendingOpen()
        releasePlayer() // the previous channel's connection is closed before anything else happens
        PreviewHandoff.clear() // a parked player nobody took: another channel is being previewed now
        // A full-screen player still alive (picture-in-picture, or finishing behind us) holds a connection too.
        PlayerActivity.releaseForPreview()
        request = req
        paused = false
        useCache = true
        state = PreviewState.IDLE // a new channel always reports "loading", even when replacing one that was loading
        val view = ensureBox()
        view.findViewById<TextView>(R.id.preview_title).text = req.title
        updateOverlay()
        transition(PreviewEvent.START)
        val gen = seq.start()
        scheduleOpen(req, gen, seq.openDelay(SystemClock.elapsedRealtime()))
        main.removeCallbacks(tick)
        main.postDelayed(tick, 30_000)
    }

    private fun scheduleOpen(req: PreviewRequest, gen: Int, delayMs: Long) {
        cancelPendingOpen()
        if (delayMs <= 0) { open(req, gen); return }
        val r = Runnable { pendingOpen = null; open(req, gen) }
        pendingOpen = r
        main.postDelayed(r, delayMs)
    }

    private fun cancelPendingOpen() { pendingOpen?.let { main.removeCallbacks(it) }; pendingOpen = null }

    private fun deviceOffline(): Boolean =
        runCatching { (activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).activeNetwork == null }.getOrDefault(false)

    /** Opens the stream connection for [gen]; nothing when that channel is no longer current or one is still open. */
    private fun open(req: PreviewRequest, gen: Int) {
        if (request !== req || player != null || !seq.opened(gen)) return
        val view = ensureBox()
        val headers = LinkedHashMap(req.prefs.headers)
        req.referrer?.let { if (headers.keys.none { k -> k.equals("Referer", true) }) headers["Referer"] = it }
        // Shared factory (NexusHttp) and the full player's live start buffer: an adopted preview player
        // (PreviewHandoff) behaves exactly like one the full player would have built.
        val http = NexusHttp.factory(req.prefs.userAgent ?: req.userAgent ?: "NEXUS/${BuildConfig.VERSION_NAME} (Android; Media3)", headers)
        val b = req.prefs.bufferFor(live = true)
        val exo = ExoPlayer.Builder(activity, DefaultRenderersFactory(activity).setEnableDecoderFallback(true))
            .setMediaSourceFactory(NexusMedia.sourceFactory(http, live = true))
            .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(b.minMs, b.maxMs, b.playbackMs, b.rebufferMs).build())
            .build()
        applyMuted(exo, req.muted)
        exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        exo.addListener(listener)
        view.findViewById<PlayerView>(R.id.preview_view).player = exo
        player = exo
        // As the full player (PlayerActivity.playItem): the final address remembered for the channel (no redirect hop),
        // else the TS form of an Xtream live address (HLS after a TS failure or for a server that refuses TS).
        val cached = if (useCache) StreamInfoStore.get(activity, StreamInfo.keyOf(req.key, req.url)) else null
        useCache = true
        usedCache = cached != null
        val opening = liveTs.addressFor(req.key, req.url, cached == null && !TsHostStore.refusesTs(activity, req.url))
        val url = cached?.finalUrl ?: opening
        val kind = cached?.kind ?: detectStreamKind(url)
        log("open key=${req.key} gen=$gen host=${redactHost(url)} kind=$kind cached=$usedCache muted=${req.muted} rect=$rect")
        // Same item as the full player (PlayerActivity.toMediaItem): extensionless HLS / DASH need the MIME type.
        val item = MediaItem.Builder().setUri(url).setMediaId(req.key)
        when (kind) {
            StreamKind.HLS -> item.setMimeType(MimeTypes.APPLICATION_M3U8)
            StreamKind.DASH -> item.setMimeType(MimeTypes.APPLICATION_MPD)
            StreamKind.PROGRESSIVE -> Unit
        }
        exo.setMediaItem(item.build())
        exo.playWhenReady = true
        exo.prepare()
        apply()
    }

    fun setRect(x: Double, y: Double, w: Double, h: Double, visible: Boolean) {
        // The page reports WebView pixels; the box is a child of `root` placed at its padding (system bars,
        // cutout), so the offset is where the WebView sits relative to that padded origin.
        val webLoc = IntArray(2).also { web.getLocationInWindow(it) }
        val rootLoc = IntArray(2).also { root.getLocationInWindow(it) }
        val next = PreviewLogic.place(x, y, w, h, visible,
            webLoc[0] - rootLoc[0] - root.paddingLeft, webLoc[1] - rootLoc[1] - root.paddingTop, web.width, web.height)
        if (next != rect) log("rect in=(${x.toInt()},${y.toInt()},${w.toInt()}x${h.toInt()},visible=$visible) web=${web.width}x${web.height} -> $next")
        rect = next
        apply()
    }

    fun setMuted(muted: Boolean) { player?.let { applyMuted(it, muted) } }

    /** Audio focus only with sound: a silent preview must not pause music from another app. */
    private fun applyMuted(exo: ExoPlayer, muted: Boolean) {
        exo.volume = if (muted) 0f else 1f
        exo.setAudioAttributes(PREVIEW_AUDIO, !muted)
    }

    /**
     * The full-screen player is opening: a loading / playing preview gives its player to PreviewHandoff
     * (detached, not released) so PlayerActivity can continue the same stream without loading it again.
     * PlayerActivity releases it when it is not the stream it opens. The page is told the preview is idle.
     */
    fun handOff() {
        val p = player
        val req = request
        if (p != null && req != null && PreviewHandoffLogic.canOffer(true, state, paused)) {
            log("handoff key=${req.key}")
            main.removeCallbacks(tick)
            box?.findViewById<PlayerView>(R.id.preview_view)?.player = null
            p.removeListener(listener)
            player = null
            seq.released(SystemClock.elapsedRealtime()) // ownership moves to PlayerActivity, which releases or adopts it
            box?.visibility = View.GONE
            PreviewHandoff.offer(p, PreviewHandoffLogic.keyOf(req.url, req.prefs, req.userAgent, req.referrer))
        }
        stop()
    }

    /** Stops and releases everything; the page is told the preview is idle. */
    fun stop() {
        deferred = null
        cancelPendingOpen()
        seq.cancel()
        releasePlayer()
        transition(PreviewEvent.STOP)
        request = null
    }

    private companion object {
        const val TAG = "NexusPreview"
        val PREVIEW_AUDIO: AudioAttributes = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build()
    }

    /** App in the background (or the full-screen player opening): release now, the page shows its placeholder. */
    fun pause() {
        paused = true
        if (request != null) stop()
    }

    /** Back in the foreground: a handed-off player nobody took is released (the page starts previews fresh). */
    fun resume() {
        PreviewHandoff.clear()
        paused = false
        val pending = deferred
        deferred = null
        if (pending != null) start(pending) else apply()
    }

    private fun transition(event: PreviewEvent, error: String? = null) {
        val next = PreviewLogic.next(state, event)
        val changed = next != state
        state = next
        apply()
        val key = request?.key ?: return
        if (changed) {
            log("state $event -> $state shown=${box?.visibility == View.VISIBLE} rect=$rect paused=$paused")
            val err = state == PreviewState.ERROR
            activity.evaluateScript(PreviewLogic.stateScript(key, state, if (err) error else null))
        }
    }

    private fun log(msg: String) { Log.i(TAG, "[nexus/preview] $msg") }

    private fun apply() {
        val view = box ?: return
        val r = rect
        if (!PreviewLogic.shouldShow(r, state, paused) || r == null) { view.visibility = View.GONE; return }
        val lp = view.layoutParams as FrameLayout.LayoutParams
        if (lp.width != r.width || lp.height != r.height) { lp.width = r.width; lp.height = r.height; view.layoutParams = lp }
        // The collapsed phone bar is too small for text: the page shows the name beside it.
        view.findViewById<View>(R.id.preview_overlay).visibility =
            if (PreviewLogic.showOverlay(r.height, activity.resources.displayMetrics.density)) View.VISIBLE else View.GONE
        view.findViewById<View>(R.id.preview_spinner).visibility = if (state == PreviewState.LOADING) View.VISIBLE else View.GONE
        view.translationX = r.left.toFloat()
        view.translationY = r.top.toFloat()
        view.visibility = View.VISIBLE
    }

    private fun updateOverlay() {
        val view = box ?: return
        val p = request?.programme
        val now = System.currentTimeMillis()
        val pct = p?.let { PreviewLogic.progress(now, it.start, it.stop) }
        view.findViewById<TextView>(R.id.preview_programme).apply {
            text = if (pct != null) p?.title.orEmpty() else ""
            visibility = if (pct != null) View.VISIBLE else View.GONE
        }
        view.findViewById<ProgressBar>(R.id.preview_progress).apply {
            visibility = if (pct != null) View.VISIBLE else View.GONE
            progress = pct ?: 0
        }
    }

    private fun ensureBox(): FrameLayout {
        box?.let { return it }
        val view = LayoutInflater.from(activity).inflate(R.layout.nx_preview, root, false) as FrameLayout
        val radius = 14f * activity.resources.displayMetrics.density
        view.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, outline: Outline) = outline.setRoundRect(0, 0, v.width, v.height, radius)
        }
        view.clipToOutline = true
        view.layoutParams = FrameLayout.LayoutParams(1, 1)
        view.visibility = View.GONE
        // A tap on the video opens the channel in full screen (the page does it, so the same PIN / list rules apply).
        view.setOnClickListener { request?.key?.let { activity.evaluateScript(PreviewLogic.openScript(it)) } }
        // Above the WebView (added after it, and raised): the WebView draws in its own hardware layer.
        root.addView(view)
        view.translationZ = 8f * activity.resources.displayMetrics.density
        view.bringToFront()
        box = view
        return view
    }

    private fun releasePlayer() {
        main.removeCallbacks(tick)
        box?.findViewById<PlayerView>(R.id.preview_view)?.player = null
        // ExoPlayer.release() is synchronous: it stops loading and closes the data source before returning.
        player?.let { it.removeListener(listener); it.stop(); it.release(); seq.released(SystemClock.elapsedRealtime()) }
        player = null
        box?.visibility = View.GONE
    }
}
