package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject

/**
 * One programme reminder alarm, as computed by the web app (@nexus/core `scheduleReminders`) and handed
 * over with NexusBridge.remindersSchedule. Pure logic only (JVM unit tests): parsing/validation,
 * stable notification ids, the in-app route a notification opens, and the bounded "already posted" set.
 */
data class ReminderAlarm(
    val id: String,
    /** Fire time, epoch ms. */
    val at: Long,
    val channelKey: String,
    val channelName: String,
    val title: String,
    val start: Long,
    val stop: Long,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id).put("at", at).put("channelKey", channelKey).put("channelName", channelName)
        .put("title", title).put("start", start).put("stop", stop)
}

object ReminderLogic {
    const val MAX_ALARMS = 200
    const val MAX_CHARS = 512 * 1024
    const val MAX_POSTED = 100
    private const val MAX_ID = 1100
    private const val MAX_KEY = 1024
    private const val MAX_TEXT = 300

    /**
     * Parses the alarm list. Invalid entries are skipped; duplicate ids keep the first. Throws only when
     * the whole payload is not a JSON array or is too large (the bridge then returns false).
     */
    fun parse(json: String): List<ReminderAlarm> {
        require(json.length <= MAX_CHARS) { "Too large" }
        val arr = JSONArray(json)
        val seen = HashSet<String>()
        val out = ArrayList<ReminderAlarm>()
        for (i in 0 until minOf(arr.length(), MAX_ALARMS * 2)) {
            val o = arr.optJSONObject(i) ?: continue
            val a = runCatching { parseOne(o) }.getOrNull() ?: continue
            if (!seen.add(a.id)) continue
            out.add(a)
            if (out.size >= MAX_ALARMS) break
        }
        return out.sortedBy { it.at }
    }

    private fun parseOne(o: JSONObject): ReminderAlarm? {
        val id = o.optString("id")
        val key = o.optString("channelKey")
        val title = o.optString("title")
        if (id.isBlank() || id.length > MAX_ID || key.isBlank() || key.length > MAX_KEY || title.isBlank()) return null
        if (!o.has("at") || !o.has("start") || !o.has("stop")) return null
        val at = o.getLong("at")
        val start = o.getLong("start")
        val stop = o.getLong("stop")
        if (at <= 0 || stop <= start) return null
        return ReminderAlarm(
            id = id, at = at, channelKey = key,
            channelName = o.optString("channelName").ifBlank { key }.take(MAX_TEXT),
            title = title.take(MAX_TEXT), start = start, stop = stop,
        )
    }

    fun toJson(alarms: List<ReminderAlarm>): String = JSONArray().apply { alarms.forEach { put(it.toJson()) } }.toString()

    /** Alarms still worth scheduling at [now]: the programme has not ended. */
    fun pending(alarms: List<ReminderAlarm>, now: Long): List<ReminderAlarm> = alarms.filter { it.stop > now }

    /**
     * Stable notification / PendingIntent request code for a reminder id (32-bit FNV-1a), so the
     * same reminder never shows twice and rescheduling replaces its alarm.
     */
    fun notificationId(id: String): Int {
        var h = 0x811C9DC5.toInt()
        for (b in id.toByteArray(Charsets.UTF_8)) {
            h = h xor (b.toInt() and 0xFF)
            h *= 0x01000193
        }
        // Keep clear of 0 (some APIs treat it specially) and of negative values.
        return (h and 0x7FFFFFFF).let { if (it == 0) 1 else it }
    }

    /** Same encoding as JavaScript encodeURIComponent. */
    fun encodeURIComponent(s: String): String {
        val sb = StringBuilder()
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xFF
            val ch = c.toChar()
            if (c < 0x80 && (ch.isLetterOrDigit() || ch in "-_.!~*'()")) sb.append(ch)
            else sb.append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 0xF])
        }
        return sb.toString()
    }

    /** In-app route (hash) a reminder opens: the live channel. */
    fun routeFor(channelKey: String): String = "/player/live/${encodeURIComponent(channelKey)}"

    private val ROUTE = Regex("^/player/live/[A-Za-z0-9%._~!*'()-]{1,3072}$")

    /** Live TV (guide), opened by the player's "Guide" action while the video continues in picture-in-picture. */
    const val LIVE_GUIDE_ROUTE = "/live"

    /** Only routes built by [routeFor], or Live TV itself, are followed (the intent extra is untrusted input). */
    fun isAllowedRoute(route: String?): Boolean = route != null && (route == LIVE_GUIDE_ROUTE || ROUTE.matches(route))

    /** Adds [id] to the posted set, keeping the most recent [max]. */
    fun remember(posted: List<String>, id: String, max: Int = MAX_POSTED): List<String> = (posted.filter { it != id } + id).takeLast(max)

    /** Whether to post the notification for [alarm] when its alarm fires at [now]. */
    fun shouldPost(alarm: ReminderAlarm, posted: Collection<String>, now: Long): Boolean = alarm.id !in posted && alarm.stop > now
}
