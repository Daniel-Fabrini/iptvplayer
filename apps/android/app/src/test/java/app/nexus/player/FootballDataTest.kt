package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/**
 * Official football data (football-data.org): the allow-list of requests (host, path, parameters), the key header, the
 * answers for the page (reduced bodies, rate-limit headers, errors) and the shell's own rate gate. The JSON fixtures
 * (src/test/resources/footballdata) are trimmed copies of real answers of the free plan (January 2027).
 */
class FootballDataTest {
    private fun fixture(name: String): String = javaClass.classLoader!!.getResource("footballdata/$name")!!.readText()

    /** Records every request and answers from a script. */
    private class FakeTransport(private val answer: (String) -> FdResponse) : FdTransport {
        val urls = ArrayList<String>()
        val headers = ArrayList<Map<String, String>>()
        override fun get(url: String, headers: Map<String, String>): FdResponse { urls += url; this.headers += headers; return answer(url) }
    }

    private val week = mapOf("dateFrom" to "2027-01-01", "dateTo" to "2027-01-10")
    private fun ok(body: String, left: Int = 9, reset: Int = 60) =
        FdResponse(200, body.toByteArray(), mapOf("x-requests-available-minute" to "$left", "x-requestcounter-reset" to "$reset"))

    // ---------- allow-list ----------

    @Test fun allowedPathsAndTheirUrls() {
        assertEquals("https://api.football-data.org/v4/matches?dateFrom=2027-01-01&dateTo=2027-01-10", FootballDataLogic.url(FootballDataLogic.call("/matches", week)!!))
        assertEquals("https://api.football-data.org/v4/competitions/PPL/teams", FootballDataLogic.url(FootballDataLogic.call("/competitions/PPL/teams", emptyMap())!!))
        assertEquals("https://api.football-data.org/v4/competitions/BSA/standings", FootballDataLogic.url(FootballDataLogic.call("/competitions/BSA/standings", emptyMap())!!))
        assertEquals("https://api.football-data.org/v4/competitions/PL/scorers?limit=20", FootballDataLogic.url(FootballDataLogic.call("/competitions/PL/scorers", mapOf("limit" to "20"))!!))
        assertEquals("https://api.football-data.org/v4/competitions/CL/matches?matchday=7", FootballDataLogic.url(FootballDataLogic.call("/competitions/CL/matches", mapOf("matchday" to "7"))!!))
        assertEquals("https://api.football-data.org/v4/teams/503/matches?dateFrom=2027-01-01&dateTo=2027-01-10&limit=5",
            FootballDataLogic.url(FootballDataLogic.call("/teams/503/matches", week + ("limit" to "5"))!!))
        assertNotNull(FootballDataLogic.call("/matches", week + ("status" to "IN_PLAY,PAUSED") + ("competitions" to "PPL,BSA")))
    }

    @Test fun otherPathsAreRefused() {
        for (path in listOf(
            "/persons/44", "/areas", "/competitions", "/competitions/PPL", "/competitions/XYZ/teams", "/competitions/ppl/teams",
            "/competitions/PPL/teams/", "/competitions/PPL/../../persons/1", "/teams/503", "/teams/abc/matches", "/teams/0/matches",
            "/matches/558473", "//evil.example/v4/matches", "/v4/matches", "matches", "", "/competitions/PPL/standings?x=1",
        )) assertNull(path, FootballDataLogic.call(path, if (path == "/matches") week else emptyMap()))
        assertNull(FootballDataLogic.call(null, emptyMap()))
    }

    @Test fun onlyEachPathsOwnParametersWithValidValues() {
        assertNull(FootballDataLogic.call("/matches", emptyMap())) // the list needs a period
        assertNull(FootballDataLogic.call("/matches", mapOf("dateFrom" to "2027-01-01"))) // both dates or none
        assertNull(FootballDataLogic.call("/matches", mapOf("dateFrom" to "2027-01-01", "dateTo" to "2027-01-12"))) // over 10 days
        assertNull(FootballDataLogic.call("/matches", mapOf("dateFrom" to "2027-01-10", "dateTo" to "2027-01-01"))) // backwards
        assertNull(FootballDataLogic.call("/matches", week + ("apiKey" to "x")))
        assertNull(FootballDataLogic.call("/matches", week + ("status" to "LIVE;DROP")))
        assertNull(FootballDataLogic.call("/matches", week + ("competitions" to "PPL,XYZ")))
        assertNull(FootballDataLogic.call("/matches", mapOf("dateFrom" to "2027-1-1", "dateTo" to "2027-01-02")))
        assertNull(FootballDataLogic.call("/competitions/PL/scorers", mapOf("limit" to "500")))
        assertNull(FootballDataLogic.call("/competitions/PL/teams", mapOf("limit" to "5")))
        assertNotNull(FootballDataLogic.call("/matches", mapOf("dateFrom" to "2026-12-28", "dateTo" to "2027-01-07"))) // 10 days over a new year
        assertEquals(10L, FootballDataLogic.epochDay("2027-01-07") - FootballDataLogic.epochDay("2026-12-28"))
        assertEquals(0L, FootballDataLogic.epochDay("1970-01-01"))
        assertEquals(19_723L, FootballDataLogic.epochDay("2024-01-01"))
        assertEquals(11_017L, FootballDataLogic.epochDay("2000-03-01"))
    }

    @Test fun onlyTheApiHostMayCarryTheKey() {
        assertTrue(FootballDataLogic.isAllowedUrl("https://api.football-data.org/v4/matches?dateFrom=2027-01-01&dateTo=2027-01-10"))
        assertTrue(FootballDataLogic.isAllowedUrl("https://api.football-data.org/v4/competitions/PPL/standings"))
        for (url in listOf(
            "http://api.football-data.org/v4/competitions/PPL/standings",
            "https://api.football-data.org.evil.example/v4/competitions/PPL/standings",
            "https://evil.example/v4/competitions/PPL/standings",
            "https://football-data.org/v4/competitions/PPL/standings",
            "https://crests.football-data.org/v4/competitions/PPL/standings",
            "https://user@api.football-data.org/v4/competitions/PPL/standings",
            "https://api.football-data.org:8443/v4/competitions/PPL/standings",
            "https://api.football-data.org/v4/competitions/PPL/standings#x",
            "https://api.football-data.org/v2/competitions/PPL/standings",
            "https://api.football-data.org/v4/competitions/PPL/%2e%2e/standings",
            "https://api.football-data.org/v4/competitions/PPL/../PPL/standings",
            "https://api.football-data.org/v4//competitions/PPL/standings",
            "https://api.football-data.org/v4/persons/44",
            "https://api.football-data.org/v4/competitions/PPL/standings?season=2026&season=2025",
            "https://api.football-data.org/v4/competitions/PPL/standings?apiKey=1",
            "https://api.football-data.org/v4/matches?dateFrom=2027-01-01&dateTo=2027-01-10&x=%41",
            "not a url", "",
        )) assertFalse(url, FootballDataLogic.isAllowedUrl(url))
    }

    @Test fun pageRequestsAreParsedStrictly() {
        val (id, call) = FootballDataLogic.parseRequest("""{"id":"fd7","path":"/matches","query":{"dateFrom":"2027-01-01","dateTo":"2027-01-10"}}""")!!
        assertEquals("fd7", id)
        assertEquals(FdCall("/matches", week), call)
        assertNotNull(FootballDataLogic.parseRequest("""{"id":"fd8","path":"/competitions/PPL/standings"}"""))
        assertNull(FootballDataLogic.parseRequest("""{"id":"fd 8","path":"/competitions/PPL/standings"}"""))
        assertNull(FootballDataLogic.parseRequest("""{"path":"/competitions/PPL/standings"}"""))
        assertNull(FootballDataLogic.parseRequest("""{"id":"fd9","url":"https://evil.example/"}"""))
        assertNull(FootballDataLogic.parseRequest("""{"id":"fd9","path":"/competitions/PPL/standings","query":{"season":2026}}""")) // numbers are not strings
        assertNull(FootballDataLogic.parseRequest("""{"id":"fd9","path":"/competitions/PPL/standings","query":"season=2026"}"""))
        assertNull(FootballDataLogic.parseRequest("not json"))
        assertNull(FootballDataLogic.parseRequest("{\"id\":\"x\",\"path\":\"/matches\",\"pad\":\"" + "a".repeat(3000) + "\"}"))
    }

    // ---------- requests ----------

    @Test fun theKeyGoesInItsHeaderToTheApiOnly() {
        val t = FakeTransport { ok(fixture("matches.json")) }
        val answer = FootballDataClient("mock-key-abc123", t).fetch("fd1", FootballDataLogic.call("/matches", week)!!)
        assertEquals(listOf("https://api.football-data.org/v4/matches?dateFrom=2027-01-01&dateTo=2027-01-10"), t.urls)
        assertEquals("mock-key-abc123", t.headers.single()["X-Auth-Token"])
        assertEquals("application/json", t.headers.single()["Accept"])
        assertEquals(setOf("X-Auth-Token", "Accept"), t.headers.single().keys)
        // The answer never carries the key.
        assertFalse(answer.toString().contains("mock-key-abc123"))
        assertTrue(answer.getBoolean("ok"))
        assertEquals(9, answer.getInt("available"))
        assertEquals(60, answer.getInt("reset"))
    }

    @Test fun withoutAKeyNothingIsRequested() {
        val t = FakeTransport { ok("{}") }
        val client = FootballDataClient("", t)
        assertFalse(client.available)
        val answer = client.fetch("fd1", FootballDataLogic.call("/matches", week)!!)
        assertEquals("unavailable", answer.getString("error"))
        assertTrue(t.urls.isEmpty())
    }

    @Test fun matchesAreReducedToWhatTheAppShows() {
        val t = FakeTransport { ok(fixture("matches.json")) }
        val answer = FootballDataClient("k".repeat(32), t).fetch("fd1", FootballDataLogic.call("/matches", week)!!)
        val body = JSONObject(answer.getString("body"))
        val matches = body.getJSONArray("matches")
        assertEquals(13, matches.length())
        val live = matches.getJSONObject(0)
        assertEquals(558473, live.getInt("id"))
        assertEquals("IN_PLAY", live.getString("status"))
        assertEquals("Cagliari", live.getJSONObject("homeTeam").getString("shortName"))
        assertEquals(1, live.getJSONObject("score").getJSONObject("fullTime").getInt("home"))
        assertEquals("SA", live.getJSONObject("competition").getString("code"))
        // Nulls are left out (the score of a game still to come), and nothing else comes along.
        assertFalse(matches.getJSONObject(1).getJSONObject("score").getJSONObject("fullTime").has("home"))
        assertFalse(live.has("referees"))
        assertFalse(live.has("odds"))
    }

    @Test fun teamsAndScorersLoseSquadsStaffAddressesAndBirthDates() {
        val t = FakeTransport { url -> ok(fixture(if (url.contains("teams")) "teams-ppl.json" else "scorers-ppl.json")) }
        val client = FootballDataClient("k".repeat(32), t)
        val teams = JSONObject(client.fetch("fd1", FootballDataLogic.call("/competitions/PPL/teams", emptyMap())!!).getString("body"))
        assertEquals("PPL", teams.getJSONObject("competition").getString("code"))
        val first = teams.getJSONArray("teams").getJSONObject(0)
        assertEquals(setOf("id", "name", "shortName", "tla", "crest", "area"), first.keys().asSequence().toSet())
        assertEquals("POR", first.getJSONObject("area").getString("code"))
        assertTrue(first.getString("crest").startsWith("https://crests.football-data.org/"))
        val scorers = JSONObject(client.fetch("fd2", FootballDataLogic.call("/competitions/PPL/scorers", mapOf("limit" to "20"))!!).getString("body"))
        val top = scorers.getJSONArray("scorers").getJSONObject(0)
        assertEquals("Vangelis Pavlidis", top.getJSONObject("player").getString("name"))
        assertEquals(setOf("name"), top.getJSONObject("player").keys().asSequence().toSet())
        assertEquals(19, top.getInt("goals"))
        assertEquals("SL Benfica", top.getJSONObject("team").getString("shortName"))
        assertFalse(top.getJSONObject("team").has("address"))
        assertEquals("2026-08-08", scorers.getJSONObject("season").getString("startDate"))
        // A table is passed as the API sends it.
        val standings = client.fetch("fd3", FootballDataLogic.call("/competitions/PPL/standings", emptyMap())!!)
        assertTrue(standings.getBoolean("ok"))
    }

    @Test fun errorsBecomeKindsForThePage() {
        val cases = mapOf(429 to "rate", 401 to "auth", 403 to "forbidden", 400 to "bad-request", 404 to "not-found", 500 to "server", 302 to "server")
        for ((status, kind) in cases) {
            val t = FakeTransport { FdResponse(status, """{"message":"x","errorCode":$status}""".toByteArray(), mapOf("x-requestcounter-reset" to "42")) }
            val a = FootballDataClient("k".repeat(32), t, FdRateGate(clock = { 0L })).fetch("fd1", FootballDataLogic.call("/matches", week)!!)
            assertFalse(a.getBoolean("ok"))
            assertEquals("$status", kind, a.getString("error"))
            assertEquals(42, a.getInt("reset"))
        }
        val down = FakeTransport { throw IOException("timeout") }
        assertEquals("network", FootballDataClient("k".repeat(32), down).fetch("fd1", FootballDataLogic.call("/matches", week)!!).getString("error"))
        val notJson = FakeTransport { ok("<html>") }
        assertEquals("server", FootballDataClient("k".repeat(32), notJson).fetch("fd1", FootballDataLogic.call("/matches", week)!!).getString("error"))
    }

    // ---------- the shell's rate gate ----------

    @Test fun atMostNineRequestsAMinuteAndNoneAfterA429UntilTheReset() {
        var now = 1_000_000L
        val gate = FdRateGate(clock = { now })
        repeat(9) { assertEquals(0L, gate.tryAcquire()) }
        assertEquals(60_000L, gate.tryAcquire())
        now += 60_000L
        assertEquals(0L, gate.tryAcquire())
        gate.onAnswer(429, null, 30)
        assertEquals(30_000L, gate.tryAcquire())
        now += 30_000L
        assertEquals(0L, gate.tryAcquire())
        gate.onAnswer(200, 0, 20)
        assertEquals(20_000L, gate.tryAcquire())
    }

    @Test fun aRequestTheGateHoldsBackIsNotSent() {
        var now = 0L
        val t = FakeTransport { FdResponse(429, "{}".toByteArray(), mapOf("x-requestcounter-reset" to "50")) }
        val client = FootballDataClient("k".repeat(32), t, FdRateGate(clock = { now }))
        assertEquals("rate", client.fetch("fd1", FootballDataLogic.call("/matches", week)!!).getString("error"))
        val held = client.fetch("fd2", FootballDataLogic.call("/matches", week)!!)
        assertEquals("rate", held.getString("error"))
        assertEquals(50, held.getInt("reset"))
        assertEquals(1, t.urls.size)
        now += 50_000L
        client.fetch("fd3", FootballDataLogic.call("/matches", week)!!)
        assertEquals(2, t.urls.size)
    }
}
