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

    /** Error key for the page (preview.error.* strings). */
    fun errorKey(cause: PlaybackCause): String = when (cause) {
        PlaybackCause.ACCESS_DENIED -> "denied"
        PlaybackCause.NOT_FOUND -> "notFound"
        PlaybackCause.UNSUPPORTED -> "unsupported"
        PlaybackCause.NETWORK, PlaybackCause.SLOW_START -> "network"
        else -> "other"
    }

    /** Programme progress 0..1000 for the overlay, or null outside the programme. */
    fun progress(now: Long, start: Long, stop: Long): Int? =
        if (stop <= start || now < start || now > stop) null else ((now - start) * 1000 / (stop - start)).toInt()

    /** Script that delivers a state to the page (window.__nexusPreview). */
    fun stateScript(key: String, state: PreviewState, error: String? = null, detail: String? = null): String {
        val o = JSONObject().put("key", key).put("state", state.wire)
        if (error != null) o.put("error", error)
        if (detail != null) o.put("detail", detail.take(120))
        return "window.__nexusPreview && window.__nexusPreview(${JSONObject.quote(o.toString())})"
    }

    /** Script for a tap on the native preview: the page opens the channel in full screen. */
    fun openScript(key: String): String {
        val o = JSONObject().put("key", key).put("event", "open")
        return "window.__nexusPreview && window.__nexusPreview(${JSONObject.quote(o.toString())})"
    }
}
