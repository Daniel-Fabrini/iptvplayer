package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject

/**
 * Events the native player leaves for the web app (drained by MainActivity when it resumes):
 * - progress: {type:"progress", key, positionMs, durationMs} → window.__nexusProgress (Continue watching)
 * - pref: {type:"pref", key:"externalPlayer", value:"direct"} → window.__nexusPlayerPref
 * - track: {type:"track", key:seriesId, seriesId, audio?, subtitle?} → window.__nexusTrackChoice (per-series memory)
 * - zap: {type:"zap", key:<unique>, ms, kind:"start"|"zap"} → window.__nexusZap (selection → first frame)
 * Stored as a JSON array string; pure helpers so the queue logic is unit-tested.
 */
object PlayerEvents {
    const val MAX_EVENTS = 50
    const val TYPE_PROGRESS = "progress"
    const val TYPE_PREF = "pref"
    const val TYPE_TRACK = "track"
    const val TYPE_ZAP = "zap"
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
    fun zap(ms: Long, start: Boolean, seq: Long): JSONObject? {
        if (ms < 0 || ms > MAX_ZAP_MS) return null
        return JSONObject().put("type", TYPE_ZAP).put("key", "z$seq").put("ms", ms).put("kind", if (start) "start" else "zap")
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
            else -> return null
        }
        val arg = JSONObject.quote(event.toString())
        return "(function(){if(typeof window.$fn!=='function')return false;window.$fn($arg);return true;})()"
    }
}
