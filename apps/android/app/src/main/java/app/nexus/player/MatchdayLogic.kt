package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.GregorianCalendar
import java.util.TimeZone

/** One followed match as sent by the page in matchdaySchedule (docs/matchday.md, "Schedule JSON"). */
data class MatchdayItem(
    val id: String,
    val providerId: String,
    val home: String,
    val away: String,
    val competition: String,
    val start: Long,
    val reminders: List<Int>,
)

data class MatchdaySchedule(val timeZone: String, val relay: String?, val items: List<MatchdayItem>)

/** What the shell learned when it re-read the match (null fields = not present in the response). */
data class RemoteMatch(val start: Long?, val status: String?)

/** A notification to post (and queue for the page as window.__nexusMatchday). */
data class MatchdayNotice(val key: String, val type: String, val matchId: String, val start: Long, val minutes: Int) {
    fun toJson(atMs: Long): JSONObject =
        JSONObject().put("key", key).put("type", type).put("matchId", matchId).put("at", atMs).put("start", start)
}

/**
 * Outcome of an alarm: the notice to post, plus what to do with the match's other alarms.
 * [newStart] set → the kick-off moved, reschedule the match; [dropAlarms] → the match was cancelled.
 */
data class MatchdayDecision(val notice: MatchdayNotice, val newStart: Long? = null, val dropAlarms: Boolean = false)

/**
 * Pure Matchday rules (no android.*), unit-tested on the JVM: schedule validation, alarm times, stable
 * PendingIntent request codes, the "what to post" decision and the notice keys shared with the web
 * inbox (same format as matchNoticeKey in packages/core).
 */
object MatchdayLogic {
    const val MAX_JSON_CHARS = 256 * 1024
    const val MAX_ITEMS = 200
    const val MAX_TEXT = 120
    const val MINUTE_MS = 60_000L
    /** A start moved by more than this is a "time changed" notice (docs: "more than a minute"). */
    const val TIME_CHANGE_TOLERANCE_MS = 60_000L
    val OFFSETS = listOf(30, 15, 5, 0)
    const val FOOTBALL_DATA = "https://api.football-data.org/v4"
    const val FOOTBALL_DATA_HOST = "api.football-data.org"

    const val TYPE_STARTED = "started"
    const val TYPE_POSTPONED = "postponed"
    const val TYPE_CANCELLED = "cancelled"
    const val TYPE_TIME_CHANGED = "time_changed"

    val MATCH_ID = Regex("^[a-z]+:[A-Za-z0-9_-]{1,64}$")
    private val PROVIDER_ID = Regex("^[A-Za-z0-9_-]{1,64}$")
    private val TIME_ZONE = Regex("^[A-Za-z0-9_+/-]{1,64}$")
    val SPORTS_KEY = Regex("^[A-Za-z0-9]{1,128}$")

    fun isValidMatchId(id: String?): Boolean = id != null && MATCH_ID.matches(id)

    /**
     * Parses and validates a schedule. Null for malformed JSON, more than [MAX_ITEMS] items, an unknown
     * reminder offset or an invalid field (the page is told false and nothing changes). Items whose
     * kick-off is not after [nowMs] are dropped (they can no longer have a reminder); pass null to keep
     * every item (re-reading the stored schedule).
     */
    fun parseSchedule(json: String?, nowMs: Long?): MatchdaySchedule? = runCatching {
        if (json == null || json.length > MAX_JSON_CHARS) return null
        val root = JSONObject(json)
        val zone = root.optString("timeZone", "UTC").ifBlank { "UTC" }
        if (!TIME_ZONE.matches(zone)) return null
        val relay = if (root.isNull("relay")) null else root.getString("relay").trim().ifBlank { null }
        if (relay != null && !isValidRelay(relay)) return null
        val arr = root.getJSONArray("items")
        if (arr.length() > MAX_ITEMS) return null
        val items = ArrayList<MatchdayItem>()
        val seen = HashSet<String>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val id = o.getString("id")
            val providerId = o.get("providerId").toString()
            if (!isValidMatchId(id) || !PROVIDER_ID.matches(providerId) || !seen.add(id)) return null
            val startValue = o.get("start")
            if (startValue !is Number) return null
            val start = startValue.toLong()
            if (start <= 0) return null
            val rArr = o.optJSONArray("reminders") ?: JSONArray()
            val reminders = ArrayList<Int>()
            for (j in 0 until rArr.length()) {
                val v = rArr.get(j)
                if (v !is Int || v !in OFFSETS) return null
                if (v !in reminders) reminders += v
            }
            if (nowMs != null && start <= nowMs) continue
            items += MatchdayItem(id, providerId, text(o, "home"), text(o, "away"), text(o, "competition"), start, reminders.sortedDescending())
        }
        MatchdaySchedule(zone, relay, items)
    }.getOrNull()

    private fun text(o: JSONObject, name: String): String =
        if (o.isNull(name)) "" else o.optString(name, "").trim().take(MAX_TEXT)

    private fun isValidRelay(url: String): Boolean {
        if (url.length > 512) return false
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        return uri.scheme.equals("https", true) && !uri.host.isNullOrBlank() && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null
    }

    fun toJson(s: MatchdaySchedule): String {
        val items = JSONArray()
        for (it in s.items) {
            items.put(
                JSONObject().put("id", it.id).put("providerId", it.providerId).put("home", it.home).put("away", it.away)
                    .put("competition", it.competition).put("start", it.start).put("reminders", JSONArray(it.reminders)),
            )
        }
        return JSONObject().put("timeZone", s.timeZone).put("relay", s.relay ?: JSONObject.NULL).put("items", items).toString()
    }

    fun alarmAt(start: Long, offsetMinutes: Int): Long = start - offsetMinutes * MINUTE_MS

    /** (offset, trigger time) for every reminder of the item that is still in the future. */
    fun futureAlarms(item: MatchdayItem, nowMs: Long): List<Pair<Int, Long>> =
        item.reminders.map { it to alarmAt(item.start, it) }.filter { it.second > nowMs }

    /**
     * PendingIntent request code for (match, offset): stable across processes and reboots (String.hashCode
     * is specified by the JLS), so a new schedule replaces, and can cancel, the previous alarm.
     */
    fun requestCode(matchId: String, offsetMinutes: Int): Int = "matchday|$matchId|$offsetMinutes".hashCode()

    fun reminderType(offsetMinutes: Int): String? = when (offsetMinutes) {
        30, 15, 5 -> "reminder$offsetMinutes"
        0 -> TYPE_STARTED
        else -> null
    }

    /** Notice key: "<id>:<type>:<start>" (reminders, started, time_changed, postponed) or "<id>:cancelled". */
    fun noticeKey(matchId: String, type: String, start: Long): String =
        if (type == TYPE_CANCELLED) "$matchId:$TYPE_CANCELLED" else "$matchId:$type:$start"

    /** Decides what an alarm posts, given the re-read match (null when the check failed). */
    fun decide(item: MatchdayItem, offsetMinutes: Int, remote: RemoteMatch?): MatchdayDecision? {
        val reminder = reminderType(offsetMinutes) ?: return null
        fun notice(type: String, start: Long) = MatchdayNotice(noticeKey(item.id, type, start), type, item.id, start, offsetMinutes)
        val status = remote?.status?.uppercase()
        return when {
            status == "CANCELLED" -> MatchdayDecision(notice(TYPE_CANCELLED, item.start), dropAlarms = true)
            status == "POSTPONED" -> MatchdayDecision(notice(TYPE_POSTPONED, item.start))
            remote?.start != null && kotlin.math.abs(remote.start - item.start) > TIME_CHANGE_TOLERANCE_MS ->
                MatchdayDecision(notice(TYPE_TIME_CHANGED, remote.start), newStart = remote.start)
            else -> MatchdayDecision(notice(reminder, item.start))
        }
    }

    /** utcDate and status of a football-data.org match (v4 returns the match itself; older shapes wrap it in "match"). */
    fun parseRemote(json: String): RemoteMatch? = runCatching {
        val root = JSONObject(json)
        val m = root.optJSONObject("match") ?: root
        RemoteMatch(parseIsoUtc(m.optString("utcDate", "")), m.optString("status", "").ifBlank { null })
    }.getOrNull()

    private val ISO = Regex("^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.\\d{1,9})?)?(Z|[+-]00:?00)$")

    /** ISO-8601 UTC timestamp → epoch ms (java.time needs API 26; minSdk is 24). */
    fun parseIsoUtc(value: String?): Long? {
        val m = ISO.matchEntire(value?.trim() ?: return null) ?: return null
        val g = m.groupValues
        val (y, mo, d, h, mi) = listOf(g[1], g[2], g[3], g[4], g[5]).map { it.toInt() }
        val s = g[6].ifEmpty { "0" }.toInt()
        if (mo !in 1..12 || d !in 1..31 || h > 23 || mi > 59 || s > 59) return null
        return GregorianCalendar(TimeZone.getTimeZone("UTC")).run {
            clear()
            set(y, mo - 1, d, h, mi, s)
            timeInMillis
        }
    }

    fun matchUrl(schedule: MatchdaySchedule, providerId: String): String =
        (schedule.relay?.trimEnd('/') ?: FOOTBALL_DATA) + "/matches/" + providerId

    /** Only https://api.football-data.org/v4/… may be fetched with the device token. */
    fun isSportsUrl(url: String?): Boolean {
        if (url == null || url.length > 2048) return false
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        return uri.scheme == "https" && uri.host.equals(FOOTBALL_DATA_HOST, true) && uri.port == -1 &&
            uri.rawUserInfo == null && (uri.rawPath ?: "").startsWith("/v4/") && !uri.rawPath.contains("..")
    }

    /** JavaScript handing one notice to the page; evaluates to true only when the page accepted it. */
    fun script(event: JSONObject): String {
        val arg = JSONObject.quote(event.toString())
        return "(function(){if(typeof window.__nexusMatchday!=='function')return false;window.__nexusMatchday($arg);return true;})()"
    }

    /** Remembered posted keys, newest last, bounded so prefs do not grow forever. */
    fun rememberKey(keys: List<String>, key: String, max: Int = 200): List<String> = (keys.filter { it != key } + key).takeLast(max)
}
