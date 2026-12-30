package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject

/**
 * Events the native player leaves for the web app (drained by MainActivity when it resumes):
 * - progress: {type:"progress", key, positionMs, durationMs} → window.__nexusProgress (Continue watching)
 * - pref: {type:"pref", key:"externalPlayer", value:"direct"} → window.__nexusPlayerPref
 * - track: {type:"track", key:seriesId, seriesId, audio?, subtitle?} → window.__nexusTrackChoice (per-series memory)
 * - zap: {type:"zap", key:<unique>, ms, kind:"start"|"zap"} → window.__nexusZap (selection → first frame)
 * - variant: {type:"variant", key:group, group, channel} → window.__nexusVariantChoice (the version chosen under "Quality");
 *   {…, key:"auto:"+group, auto:true} for a version that opened by itself after the chosen one did not start (kept
 *   by the web app for its session only, in its own queue slot so it never replaces a choice made in "Quality")
 * - subtitle: {type:"subtitle", key:item, item, fileId, language, release?, format} → window.__nexusSubtitleChoice (the online
 *   subtitle chosen for a film / episode, remembered per profile); {…, off:true} when the viewer turned subtitles off
 *   or picked another track
 * Stored as a JSON array string; pure helpers so the queue logic is unit-tested.
 */
object PlayerEvents {
    const val MAX_EVENTS = 50
    const val TYPE_PROGRESS = "progress"
    const val TYPE_PREF = "pref"
    const val TYPE_TRACK = "track"
    const val TYPE_ZAP = "zap"
    const val TYPE_VARIANT = "variant"
    const val TYPE_SUBTITLE = "subtitle"
    /** Slower than this is a stall or timeout, not a zap time (same bound as core MAX_ZAP_MS). */
    const val MAX_ZAP_MS = 120_000L

    fun progress(key: String, positionMs: Long, durationMs: Long): JSONObject? {
        if (key.isBlank() || positionMs < 0 || durationMs <= 0) return null
        return JSONObject().put("type", TYPE_PROGRESS).put("key", key).put("positionMs", positionMs).put("durationMs", durationMs)
    }

    fun pref(key: String, value: String): JSONObject = JSONObject().put("type", TYPE_PREF).put("key", key).put("value", value)

    /** A per-series track choice; null when there is nothing to report. */
    fun track(seriesId: String, audio: TrackChoice?, subtitle: TrackChoice?): JSONObject? {
        if (seriesId.isBlank() || seriesId.length > SeriesTracks.MAX_ID || (audio == null && subtitle == null)) return null
        return JSONObject().put("type", TYPE_TRACK).put("key", seriesId).put("seriesId", seriesId).apply {
            audio?.let { put("audio", it.toJson()) }
            subtitle?.let { put("subtitle", it.toJson()) }
        }
    }

    /** A "selection → first frame" measurement; [seq] keeps each one in its own queue slot. */
    fun zap(ms: Long, start: Boolean, seq: Long, format: String? = null, cached: Boolean = false): JSONObject? {
        if (ms < 0 || ms > MAX_ZAP_MS) return null
        val o = JSONObject().put("type", TYPE_ZAP).put("key", "z$seq").put("ms", ms).put("kind", if (start) "start" else "zap")
        if (format != null && format in ZAP_FORMATS) o.put("format", format)
        if (cached) o.put("cached", true)
        return o
    }

    /** How a stream was opened, for the measurements in Settings → Player: "ts", "hls", "dash" or "file". */
    fun zapFormat(url: String): String = when (detectStreamKind(url)) {
        StreamKind.HLS -> "hls"
        StreamKind.DASH -> "dash"
        StreamKind.PROGRESSIVE -> if (TS_PATH.containsMatchIn(url)) "ts" else "file"
    }

    private val ZAP_FORMATS = setOf("ts", "hls", "dash", "file")
    private val TS_PATH = Regex("\\.ts(?:[?#]|$)", RegexOption.IGNORE_CASE)

    /**
     * The version of a channel chosen in the player's "Quality" list, or ([automatic]) the one that opened by itself after
     * the chosen one did not start; null when there is nothing valid to report.
     */
    fun variant(group: String, channelKey: String, automatic: Boolean = false): JSONObject? {
        if (group.isBlank() || channelKey.isBlank() || group.length > 1024 || channelKey.length > 2048) return null
        val o = JSONObject().put("type", TYPE_VARIANT).put("key", if (automatic) "auto:$group" else group).put("group", group).put("channel", channelKey)
        return if (automatic) o.put("auto", true) else o
    }

    /** The online subtitle chosen for item [itemKey], or ([chosen] null) none any more; null when there is nothing valid to report. */
    fun subtitle(itemKey: String, chosen: ChosenSubtitle?): JSONObject? {
        if (itemKey.isBlank() || itemKey.length > 512) return null
        val o = JSONObject().put("type", TYPE_SUBTITLE).put("key", itemKey).put("item", itemKey)
        if (chosen == null) return o.put("off", true)
        o.put("fileId", chosen.fileId).put("language", chosen.language).put("format", chosen.format)
        chosen.release?.let { o.put("release", it) }
        return o
    }

    fun parse(queue: String?): List<JSONObject> {
        if (queue.isNullOrBlank()) return emptyList()
        val arr = runCatching { JSONArray(queue) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    /** Appends an event; a newer event for the same type and key replaces the older one. Bounded. */
    fun append(queue: String?, event: JSONObject): String {
        val list = parse(queue).filterNot { sameSlot(it, event) }.toMutableList()
        list += event
        return JSONArray(list.takeLast(MAX_EVENTS)).toString()
    }

    private fun sameSlot(a: JSONObject, b: JSONObject) =
        a.optString("type") == b.optString("type") && a.optString("key") == b.optString("key")

    /** JavaScript run in the WebView for one event; evaluates to true only when the page accepted it. */
    fun script(event: JSONObject): String? {
        val fn = when (event.optString("type")) {
            TYPE_PROGRESS -> "__nexusProgress"
            TYPE_PREF -> "__nexusPlayerPref"
            TYPE_TRACK -> "__nexusTrackChoice"
            TYPE_ZAP -> "__nexusZap"
            TYPE_VARIANT -> "__nexusVariantChoice"
            TYPE_SUBTITLE -> "__nexusSubtitleChoice"
            else -> return null
        }
        val arg = JSONObject.quote(event.toString())
        return "(function(){if(typeof window.$fn!=='function')return false;window.$fn($arg);return true;})()"
    }
}
