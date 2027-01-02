package app.nexus.player

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/** One request the page may make: an allow-listed path and its checked query parameters. */
data class FdCall(val path: String, val query: Map<String, String>)

/**
 * Official football data from football-data.org (API v4, free plan) — the pure decisions, JVM-tested (FootballDataTest).
 * The Sports hub asks for fixtures (a date range), a competition's teams (crests), standings or top scorers; the shell
 * holds the API key and makes the request. What the page may ask for is an allow-list, rebuilt here from checked pieces
 * (the page never hands over a URL):
 *   GET /v4/matches?dateFrom&dateTo[&status][&competitions]
 *   GET /v4/competitions/{CODE}/matches?[dateFrom&dateTo][&status][&matchday]
 *   GET /v4/competitions/{CODE}/teams[?season]
 *   GET /v4/competitions/{CODE}/standings[?season][&matchday]
 *   GET /v4/competitions/{CODE}/scorers[?season][&limit]
 *   GET /v4/teams/{id}/matches?[dateFrom&dateTo][&status][&limit]
 * {CODE}: the free plan's competitions only. Any other host, path, parameter or value is refused before a request is
 * made, and the key (header X-Auth-Token) is only ever sent to https://api.football-data.org. Redirects are not followed.
 *
 * Answers reach the page as {id, ok, status, body | error, available?, reset?}: `available` is the API's
 * X-Requests-Available-Minute (10 a minute on the free plan) and `reset` its X-RequestCounter-Reset (seconds). Nothing
 * else of the response headers is passed on (one of them names the account). Teams and scorers answers are reduced to
 * what the app shows (names, codes, crests, numbers): no squads, staff, addresses or dates of birth.
 */
object FootballDataLogic {
    const val HOST = "api.football-data.org"
    const val BASE = "https://$HOST/v4"
    const val KEY_HEADER = "X-Auth-Token"
    const val TIMEOUT_MS = 10_000
    /** Largest answer read (a competition's teams with squads is ~100 KB). */
    const val MAX_BYTES = 3 * 1024 * 1024
    const val MAX_REQUEST_CHARS = 2048
    /** Requests per rolling minute the shell lets through (the plan allows 10; one is left for slack). */
    const val PER_MINUTE = 9

    /** The free plan's competitions (TIER_ONE). */
    val COMPETITIONS = setOf("BSA", "PPL", "PL", "ELC", "CL", "PD", "SA", "BL1", "FL1", "DED", "EC", "WC")
    private val STATUSES = setOf("SCHEDULED", "TIMED", "IN_PLAY", "PAUSED", "FINISHED", "AWARDED", "POSTPONED", "SUSPENDED", "CANCELLED", "LIVE")

    private val ID = Regex("^[A-Za-z0-9_-]{1,40}$")
    private val DATE = Regex("^(19|20)\\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$")
    private val SEASON = Regex("^(19|20)\\d{2}$")
    private val SMALL = Regex("^[1-9]\\d?$")
    private val LIMIT = Regex("^([1-9]|[1-9]\\d|100)$")
    private val COMPETITION_PATH = Regex("^/competitions/([A-Z0-9]{2,4})/(matches|teams|standings|scorers)$")
    private val TEAM_PATH = Regex("^/teams/([1-9]\\d{0,8})/matches$")

    private fun statusList(v: String) = v.split(',').let { l -> l.size in 1..9 && l.all { it in STATUSES } }
    private fun codeList(v: String) = v.split(',').let { l -> l.size in 1..12 && l.all { it in COMPETITIONS } }

    private val isDate: (String) -> Boolean = { DATE.matches(it) }
    private val isStatus: (String) -> Boolean = { statusList(it) }

    /** The parameters each kind of path accepts, and what their values may be. */
    private fun params(kind: String): Map<String, (String) -> Boolean> = when (kind) {
        "matches" -> mapOf("dateFrom" to isDate, "dateTo" to isDate, "status" to isStatus, "competitions" to { v: String -> codeList(v) })
        "competition-matches" -> mapOf("dateFrom" to isDate, "dateTo" to isDate, "status" to isStatus, "matchday" to { v: String -> SMALL.matches(v) })
        "teams" -> mapOf("season" to { v: String -> SEASON.matches(v) })
        "standings" -> mapOf("season" to { v: String -> SEASON.matches(v) }, "matchday" to { v: String -> SMALL.matches(v) })
        "scorers" -> mapOf("season" to { v: String -> SEASON.matches(v) }, "limit" to { v: String -> LIMIT.matches(v) })
        "team-matches" -> mapOf("dateFrom" to isDate, "dateTo" to isDate, "status" to isStatus, "limit" to { v: String -> LIMIT.matches(v) })
        else -> emptyMap()
    }

    /** Days since 1970-01-01 of a checked "YYYY-MM-DD" (civil calendar; no java.time before Android 8). */
    fun epochDay(date: String): Long {
        var y = date.substring(0, 4).toLong()
        val m = date.substring(5, 7).toInt()
        val d = date.substring(8, 10).toInt()
        if (m <= 2) y -= 1
        val era = Math.floorDiv(y, 400L)
        val yoe = y - era * 400
        val doy = (153 * (if (m > 2) m - 3 else m + 9) + 2) / 5 + d - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146097 + doe - 719468
    }

    /** The kind of an allow-listed path (after /v4), or null. */
    fun kindOf(path: String): String? {
        if (path == "/matches") return "matches"
        COMPETITION_PATH.matchEntire(path)?.let { m ->
            if (m.groupValues[1] !in COMPETITIONS) return null
            return if (m.groupValues[2] == "matches") "competition-matches" else m.groupValues[2]
        }
        return if (TEAM_PATH.matches(path)) "team-matches" else null
    }

    /**
     * A checked call, or null: an allow-listed path, only its own parameters with valid values, dateFrom and dateTo
     * together (the API's rule) and never a period over 10 days.
     */
    fun call(path: String?, query: Map<String, String>): FdCall? {
        if (path == null || path.length > 64) return null
        val kind = kindOf(path) ?: return null
        val allowed = params(kind)
        if (query.size > allowed.size) return null
        for ((k, v) in query) { val ok = allowed[k] ?: return null; if (v.length > 120 || !ok(v)) return null }
        val from = query["dateFrom"]; val to = query["dateTo"]
        if ((from == null) != (to == null)) return null
        if (kind == "matches" && from == null) return null
        if (from != null && to != null) {
            val days = epochDay(to) - epochDay(from)
            if (days < 0 || days > 10) return null
        }
        return FdCall(path, query.toSortedMap())
    }

    /** The request's URL, built from a checked call (parameters in alphabetical order; their values need no encoding). */
    fun url(call: FdCall): String {
        val q = call.query.toSortedMap().entries.joinToString("&") { "${it.key}=${it.value}" }
        return BASE + call.path + (if (q.isEmpty()) "" else "?$q")
    }

    /**
     * Whether a URL may carry the key: https, exactly api.football-data.org (no user info, default port, no fragment),
     * an allow-listed path under /v4 and checked parameters. Checked again right before every request.
     */
    fun isAllowedUrl(url: String): Boolean {
        val u = runCatching { URI(url) }.getOrNull() ?: return false
        if (u.scheme != "https" || u.rawUserInfo != null || u.rawFragment != null) return false
        if (u.host?.lowercase() != HOST || (u.port != -1 && u.port != 443)) return false
        val path = u.rawPath ?: return false
        if (!path.startsWith("/v4/") || path.contains("%") || path.contains("//") || path.contains("/.")) return false
        val query = LinkedHashMap<String, String>()
        val raw = u.rawQuery
        if (raw != null) {
            if (raw.contains("%") || raw.contains("+")) return false
            for (part in raw.split('&')) {
                val i = part.indexOf('=')
                if (i <= 0) return false
                val k = part.substring(0, i)
                if (query.put(k, part.substring(i + 1)) != null) return false
            }
        }
        return call(path.removePrefix("/v4"), query) != null
    }

    /** Headers of a request. The key goes in X-Auth-Token only; nothing here is ever logged. */
    fun headers(apiKey: String): Map<String, String> = linkedMapOf(KEY_HEADER to apiKey, "Accept" to "application/json")

    /** The page's request JSON {id, path, query?} → its id and checked call; null when anything is off. */
    fun parseRequest(json: String): Pair<String, FdCall>? {
        if (json.length > MAX_REQUEST_CHARS) return null
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val id = (if (o.has("id") && !o.isNull("id")) o.opt("id") as? String else null)?.takeIf { ID.matches(it) } ?: return null
        val path = (if (o.has("path") && !o.isNull("path")) o.opt("path") as? String else null) ?: return null
        val q = LinkedHashMap<String, String>()
        val qo = if (o.has("query") && !o.isNull("query")) o.optJSONObject("query") ?: return null else null
        if (qo != null) for (k in qo.keys()) { val v = qo.opt(k) as? String ?: return null; q[k] = v }
        val call = call(path, q) ?: return null
        return id to call
    }

    /** What went wrong, for the page: the HTTP status as a kind. */
    fun errorOf(status: Int): String = when (status) {
        429 -> "rate"
        401 -> "auth"
        403 -> "forbidden"
        400 -> "bad-request"
        404 -> "not-found"
        else -> "server"
    }

    fun failure(id: String, error: String, available: Int? = null, reset: Int? = null, status: Int? = null): JSONObject = JSONObject().apply {
        put("id", id); put("ok", false); put("error", error)
        status?.let { put("status", it) }
        available?.let { put("available", it) }
        reset?.let { put("reset", it) }
    }

    /** The page's answer for an HTTP response: the (reduced) JSON body when it is a JSON object, else a failure. */
    fun answer(id: String, call: FdCall, status: Int, body: String, available: Int?, reset: Int?): JSONObject {
        if (status !in 200..299) return failure(id, errorOf(status), available, reset, status)
        val json = runCatching { JSONObject(body) }.getOrNull() ?: return failure(id, "server", available, reset, status)
        val reduced = when (kindOf(call.path)) {
            "teams" -> compactTeams(json)
            "scorers" -> compactScorers(json)
            "matches", "competition-matches", "team-matches" -> compactMatches(json)
            else -> json
        }
        return JSONObject().apply {
            put("id", id); put("ok", true); put("status", status); put("body", reduced.toString())
            available?.let { put("available", it) }
            reset?.let { put("reset", it) }
        }
    }

    /** A header's whole-number value (the rate-limit headers), or null. */
    fun intHeader(v: String?): Int? = v?.trim()?.toIntOrNull()?.takeIf { it in 0..100_000 }

    // ---------------------------------------------------------------- reduced answers

    /** Copies `keys` of `src` that are present and not null. */
    private fun pick(src: JSONObject?, vararg keys: String): JSONObject {
        val out = JSONObject()
        if (src == null) return out
        for (k in keys) if (src.has(k) && !src.isNull(k)) {
            val v = src.get(k)
            if (v is String || v is Number || v is Boolean) out.put(k, v)
        }
        return out
    }
    private fun child(src: JSONObject, key: String): JSONObject? = if (src.has(key) && !src.isNull(key)) src.optJSONObject(key) else null
    private fun list(src: JSONObject, key: String, max: Int): List<JSONObject> {
        val a: JSONArray = (if (src.has(key) && !src.isNull(key)) src.optJSONArray(key) else null) ?: return emptyList()
        return (0 until minOf(a.length(), max)).mapNotNull { a.optJSONObject(it) }
    }
    private fun team(t: JSONObject?): JSONObject = pick(t, "id", "name", "shortName", "tla", "crest").also { out ->
        val area = t?.let { child(it, "area") }
        if (area != null) out.put("area", pick(area, "code"))
    }
    private fun competition(o: JSONObject): JSONObject = pick(child(o, "competition"), "code", "name", "emblem")
    private fun season(o: JSONObject): JSONObject = pick(child(o, "season"), "startDate", "endDate", "currentMatchday")
    private fun array(items: List<JSONObject>): JSONArray = JSONArray().also { a -> items.forEach { a.put(it) } }

    /** A competition's teams: names, code, crest and country only. */
    fun compactTeams(o: JSONObject): JSONObject = JSONObject().apply {
        put("competition", competition(o))
        put("teams", array(list(o, "teams", 200).map { team(it) }))
    }

    /** Top scorers: the player's name, the team, goals, assists, penalties and games. */
    fun compactScorers(o: JSONObject): JSONObject = JSONObject().apply {
        put("competition", competition(o))
        put("season", season(o))
        put("scorers", array(list(o, "scorers", 100).map { s ->
            pick(s, "goals", "assists", "penalties", "playedMatches").apply {
                put("player", pick(child(s, "player"), "name"))
                put("team", team(child(s, "team")))
            }
        }))
    }

    /** Fixtures: ids, time, status, stage, competition, teams and score (no referees, no odds). */
    fun compactMatches(o: JSONObject): JSONObject = JSONObject().apply {
        put("matches", array(list(o, "matches", 2000).map { m ->
            pick(m, "id", "utcDate", "status", "matchday", "stage", "group").apply {
                put("competition", pick(child(m, "competition"), "code", "name", "emblem"))
                put("area", pick(child(m, "area"), "code"))
                put("homeTeam", team(child(m, "homeTeam")))
                put("awayTeam", team(child(m, "awayTeam")))
                val s = child(m, "score")
                if (s != null) put("score", pick(s, "winner", "duration").apply {
                    for (k in listOf("fullTime", "halfTime", "regularTime", "extraTime", "penalties")) child(s, k)?.let { put(k, pick(it, "home", "away")) }
                })
            }
        }))
    }
}

/**
 * The shell's own limit, whatever the page asks: at most [perMinute] requests in any rolling minute, and none while the
 * API said the minute's requests are used up (X-Requests-Available-Minute 0, or a 429) until its reset. Thread-safe.
 */
class FdRateGate(private val perMinute: Int = FootballDataLogic.PER_MINUTE, private val clock: () -> Long = System::currentTimeMillis) {
    private val sent = ArrayDeque<Long>()
    private var blockedUntil = 0L

    /** 0 when a request may go now (it is counted), else how many ms to wait. */
    @Synchronized
    fun tryAcquire(): Long {
        val now = clock()
        while (sent.isNotEmpty() && now - sent.first() >= 60_000L) sent.removeFirst()
        if (now < blockedUntil) return blockedUntil - now
        if (sent.size >= perMinute) return 60_000L - (now - sent.first())
        sent.addLast(now)
        return 0L
    }

    /** What the API said about the quota after a request. */
    @Synchronized
    fun onAnswer(status: Int, available: Int?, resetSeconds: Int?) {
        val now = clock()
        val reset = ((resetSeconds ?: 60).coerceIn(1, 3600)) * 1000L
        if (status == 429) blockedUntil = maxOf(blockedUntil, now + maxOf(reset, 10_000L))
        else if (available != null && available <= 0) blockedUntil = maxOf(blockedUntil, now + reset)
    }
}
