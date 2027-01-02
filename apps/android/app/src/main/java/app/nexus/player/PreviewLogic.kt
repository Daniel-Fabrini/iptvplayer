package app.nexus.player

import org.json.JSONObject
import kotlin.math.roundToInt

/*
 * Pure logic of the Live TV channel preview (no Android dependencies, unit-tested on the JVM).
 * The web page reports where its preview box is (CSS rect × devicePixelRatio, WebView pixels); PreviewPlayer
 * places one small native Media3 player there, on top of the WebView. See apps/mobile/src/screens/live/preview.ts.
 */

/** Mirror of `NativePreviewRequest` in apps/mobile/src/native/bridge.ts. */
data class PreviewRequest(
    val key: String,
    val title: String,
    val url: String,
    /** Current programme from the EPG (native overlay); null when the guide has nothing. */
    val programme: GuideProgramme?,
    val userAgent: String?,
    val referrer: String?,
    val prefs: PlayerPrefs,
    val muted: Boolean,
    /** Incognito in the web app: nothing about this preview is remembered (TsHostStore). */
    val incognito: Boolean = false,
) {
    companion object {
        const val MAX_CHARS = 64_000

        /** Parses and validates a preview request. Only http(s) streams; throws on anything else. */
        fun parse(json: String): PreviewRequest {
            require(json.length <= MAX_CHARS) { "Request too large" }
            val o = JSONObject(json)
            val key = o.getString("key")
            val url = o.getString("url")
            require(key.isNotEmpty() && key.length <= 512) { "Invalid key" }
            require(PlayRequest.isAllowedUrl(url)) { "Unsupported stream URL" }
            val p = o.optJSONObject("programme")
            val programme = p?.let {
                val title = it.optString("title", "").trim()
                val start = it.optLong("start", -1)
                val stop = it.optLong("stop", -1)
                if (title.isEmpty() || start <= 0 || stop <= start) null else GuideProgramme(title.take(200), start, stop)
            }
            return PreviewRequest(
                key = key,
                title = o.optString("title", "").take(200),
                url = url,
                programme = programme,
                userAgent = o.optString("userAgent").ifBlank { null },
                referrer = o.optString("referrer").ifBlank { null },
                prefs = PlayerPrefs.parse(o.optJSONObject("prefs")),
                muted = o.optBoolean("muted", true),
                incognito = o.optBoolean("incognito", false),
            )
        }
    }
}

/** Where the native preview goes, in the parent's pixels. */
data class PixelRect(val left: Int, val top: Int, val width: Int, val height: Int)

enum class PreviewState(val wire: String) { IDLE("idle"), LOADING("loading"), PLAYING("playing"), ERROR("error") }

enum class PreviewEvent { START, READY, BUFFERING, FAILED, STOP }

object PreviewLogic {
    /** Smaller than this (collapsing / animating to nothing) the preview is hidden. */
    const val MIN_SIZE_PX = 16

    /**
     * Converts the rect the page reported (WebView pixels) into the parent's pixels, or null when the
     * preview must not be shown: page said hidden, invalid numbers, too small, or entirely outside the WebView.
     */
    fun place(
        x: Double, y: Double, w: Double, h: Double, visible: Boolean,
        offsetX: Int, offsetY: Int, viewWidth: Int, viewHeight: Int,
    ): PixelRect? {
        if (!visible || listOf(x, y, w, h).any { it.isNaN() || it.isInfinite() }) return null
        if (w < MIN_SIZE_PX || h < MIN_SIZE_PX) return null
        if (x + w <= 0 || y + h <= 0 || x >= viewWidth || y >= viewHeight) return null
        return PixelRect(x.roundToInt() + offsetX, y.roundToInt() + offsetY, w.roundToInt(), h.roundToInt())
    }

    /**
     * The native view is on screen with a place, while loading or playing, and the app in the foreground.
     * It must be visible while LOADING: a TextureView only gets its surface once it is attached, laid out and
     * drawn, and without a surface the first frame never renders (0.9.8 waited for PLAYING and never got there).
     */
    /**
     * A preview asked for while the app is not in front (the full-screen player has the screen, or the app is in the
     * background) waits until the app comes back. Starting it at once would close the full-screen player (one connection
     * per provider) or play unseen. Device test (TV): OK on a channel opened full screen, then the Live page, returning
     * behind it, restarted the focused channel's preview a second later and the full-screen player closed at once.
     */
    fun deferStart(paused: Boolean): Boolean = paused

    fun shouldShow(rect: PixelRect?, state: PreviewState, paused: Boolean): Boolean =
        rect != null && (state == PreviewState.LOADING || state == PreviewState.PLAYING) && !paused

    /** Channel / programme overlay only when the preview is at least 96 dp tall. */
    fun showOverlay(heightPx: Int, density: Float): Boolean = heightPx >= 96 * density

    /** Preview state machine. A rebuffer once playing keeps PLAYING (no flicker back to the placeholder). */
    fun next(state: PreviewState, event: PreviewEvent): PreviewState = when (event) {
        PreviewEvent.START -> PreviewState.LOADING
        PreviewEvent.STOP -> PreviewState.IDLE
        PreviewEvent.READY -> if (state == PreviewState.IDLE) PreviewState.IDLE else PreviewState.PLAYING
        PreviewEvent.BUFFERING -> state
        PreviewEvent.FAILED -> if (state == PreviewState.IDLE) PreviewState.IDLE else PreviewState.ERROR
    }

    /**
     * Error key for the page (preview.error.* strings), from the same classification as the full player
     * ([errorPanel]): who is at fault, in plain words. The raw Media3 code / HTTP status only goes to logcat.
     */
    fun errorKey(cause: PlaybackCause, deviceOffline: Boolean): String = when (errorPanel(cause, deviceOffline).message) {
        ErrorMessage.DEVICE_OFFLINE -> "offline"
        ErrorMessage.ACCESS_DENIED -> "denied"
        ErrorMessage.NOT_FOUND -> "notFound"
        ErrorMessage.SERVER -> "server"
        ErrorMessage.PROVIDER_UNREACHABLE, ErrorMessage.SLOW_START -> "network"
        ErrorMessage.UNSUPPORTED, ErrorMessage.DECODER -> "unsupported"
        ErrorMessage.BAD_MANIFEST, ErrorMessage.STREAM_ENDED, ErrorMessage.UNKNOWN -> "other"
    }

    /** Delay of the one quiet retry before an error is shown. */
    const val QUIET_RETRY_MS = 1_500L

    /**
     * Transient gateway / overload statuses (502, 503, 504) get exactly one quiet retry after [QUIET_RETRY_MS]
     * (many providers answer these for a moment, also while a just-closed connection is still counted).
     * Null: show the message now. Never a loop: only the first failure of a start retries.
     */
    fun quietRetryDelay(httpStatus: Int?, retriesDone: Int): Long? =
        if (retriesDone == 0 && httpStatus != null && httpStatus in TRANSIENT_STATUSES) QUIET_RETRY_MS else null

    private val TRANSIENT_STATUSES = setOf(502, 503, 504)

    /** Minimum time between releasing one preview connection and opening the next (the provider sees it closed). */
    const val RECONNECT_GAP_MS = 300L

    /**
     * How long to wait before opening a new connection: the previous one (preview, or the full player) was
     * released at [releasedAt] (elapsed ms, 0 = never). Release is always synchronous and comes first; this
     * gap only keeps a fast zapper from opening the next stream in the same instant the previous one closed.
     */
    fun openDelay(releasedAt: Long, now: Long, gapMs: Long = RECONNECT_GAP_MS): Long =
        if (releasedAt <= 0) 0 else (releasedAt + gapMs - now).coerceIn(0, gapMs)

    /** Programme progress 0..1000 for the overlay, or null outside the programme. */
    fun progress(now: Long, start: Long, stop: Long): Int? =
        if (stop <= start || now < start || now > stop) null else ((now - start) * 1000 / (stop - start)).toInt()

    /** Script that delivers a state to the page (window.__nexusPreview). */
    fun stateScript(key: String, state: PreviewState, error: String? = null): String {
        val o = JSONObject().put("key", key).put("state", state.wire)
        if (error != null) o.put("error", error)
        return "window.__nexusPreview && window.__nexusPreview(${JSONObject.quote(o.toString())})"
    }

    /** Script for a tap on the native preview: the page opens the channel in full screen. */
    fun openScript(key: String): String {
        val o = JSONObject().put("key", key).put("event", "open")
        return "window.__nexusPreview && window.__nexusPreview(${JSONObject.quote(o.toString())})"
    }
}

/**
 * Connection ordering of the preview (pure, unit-tested). One stream connection at a time: every start
 * releases the previous player first ([released]), and the new one opens only after [openDelay]. Each
 * start is a new generation, so a quiet retry or delayed open scheduled for an older channel is ignored.
 */
class PreviewSequencer(private val gapMs: Long = PreviewLogic.RECONNECT_GAP_MS) {
    var generation = 0
        private set
    private var retries = 0
    private var releasedAt = 0L
    /** A player connection is open (opened and not yet released). */
    var open = false
        private set

    /** A new channel (or a manual retry): fresh retry budget, everything pending for the old one is stale. */
    fun start(): Int { generation++; retries = 0; return generation }

    /** The previous player was stopped and released at [now]. */
    fun released(now: Long) { if (open) { open = false; releasedAt = now } }

    /** Wait before opening (0 = now). */
    fun openDelay(now: Long): Long = PreviewLogic.openDelay(releasedAt, now, gapMs)

    /** Opens generation [gen]'s connection; false when it is stale or a connection is still open. */
    fun opened(gen: Int): Boolean {
        if (gen != generation || open) return false
        open = true
        return true
    }

    /** The current connection failed (already released by the caller): the quiet-retry delay, or null to show the error. */
    fun onFailure(gen: Int, httpStatus: Int?): Long? {
        if (gen != generation) return null
        val delay = PreviewLogic.quietRetryDelay(httpStatus, retries) ?: return null
        retries++
        return delay
    }

    fun isCurrent(gen: Int): Boolean = gen == generation

    /** Stop: anything pending becomes stale. */
    fun cancel() { generation++ }
}
