package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MatchdayLogicTest {
    private val start = 1_764_793_800_000L // 2025-12-03T20:30:00Z
    private val now = start - 3_600_000L

    private fun item(id: String = "fd:123", start: Long = this.start, reminders: String = "[30,15,5,0]") =
        """{"id":"$id","providerId":"123","home":"Sporting CP","away":"SL Benfica","competition":"Primeira Liga","start":$start,"reminders":$reminders}"""

    private fun schedule(vararg items: String, relay: String = "null") =
        """{"timeZone":"Europe/Lisbon","relay":$relay,"items":[${items.joinToString(",")}]}"""

    @Test fun parsesTheDocumentedSchedule() {
        val s = MatchdayLogic.parseSchedule(schedule(item(), relay = "\"https://relay.example/v4\""), now)!!
        assertEquals("Europe/Lisbon", s.timeZone)
        assertEquals("https://relay.example/v4", s.relay)
        val i = s.items.single()
        assertEquals("fd:123", i.id)
        assertEquals("123", i.providerId)
        assertEquals(listOf(30, 15, 5, 0), i.reminders)
        assertEquals("Sporting CP", i.home)
        assertEquals(s, MatchdayLogic.parseSchedule(MatchdayLogic.toJson(s), null)) // stored round trip
    }

    @Test fun rejectsInvalidSchedules() {
        assertNull(MatchdayLogic.parseSchedule("not json", now))
        assertNull(MatchdayLogic.parseSchedule(null, now))
        assertNull(MatchdayLogic.parseSchedule("""{"timeZone":"UTC"}""", now))
        assertNull(MatchdayLogic.parseSchedule(schedule(item(reminders = "[10]")), now))
        assertNull(MatchdayLogic.parseSchedule(schedule(item(reminders = "[\"5\"]")), now))
        assertNull(MatchdayLogic.parseSchedule(schedule(item(id = "123")), now))
        assertNull(MatchdayLogic.parseSchedule(schedule(item(), item()), now)) // duplicate id
        assertNull(MatchdayLogic.parseSchedule(schedule(item(), relay = "\"http://relay.example/v4\""), now))
        assertNull(MatchdayLogic.parseSchedule("""{"timeZone":"Europe/Lisbon; x","items":[]}""", now))
        val tooMany = (0..200).map { item(id = "fd:$it") }.toTypedArray()
        assertNull(MatchdayLogic.parseSchedule(schedule(*tooMany), now))
        assertNotNull(MatchdayLogic.parseSchedule(schedule(*tooMany.copyOf(200).requireNoNulls()), now))
    }

    @Test fun dropsPastItemsAndKeepsEmptyReminders() {
        val s = MatchdayLogic.parseSchedule(schedule(item(id = "fd:1", start = now - 1), item(id = "fd:2", reminders = "[]")), now)!!
        assertEquals(listOf("fd:2"), s.items.map { it.id })
        assertTrue(s.items.single().reminders.isEmpty())
        assertTrue(MatchdayLogic.futureAlarms(s.items.single(), now).isEmpty())
    }

    @Test fun computesFutureAlarmTimes() {
        val i = MatchdayLogic.parseSchedule(schedule(item()), now)!!.items.single()
        assertEquals(
            listOf(30 to start - 1_800_000, 15 to start - 900_000, 5 to start - 300_000, 0 to start),
            MatchdayLogic.futureAlarms(i, now),
        )
        assertEquals(listOf(5 to start - 300_000, 0 to start), MatchdayLogic.futureAlarms(i, start - 600_000))
    }

    @Test fun requestCodesAreStableAndDistinct() {
        assertEquals(MatchdayLogic.requestCode("fd:123", 15), MatchdayLogic.requestCode("fd:123", 15))
        assertEquals("matchday|fd:123|15".hashCode(), MatchdayLogic.requestCode("fd:123", 15))
        val codes = listOf("fd:123", "fd:124").flatMap { id -> MatchdayLogic.OFFSETS.map { MatchdayLogic.requestCode(id, it) } }
        assertEquals(codes.size, codes.toSet().size)
    }

    @Test fun noticeKeysMatchCore() {
        assertEquals("fd:123:reminder15:$start", MatchdayLogic.noticeKey("fd:123", "reminder15", start))
        assertEquals("fd:123:started:$start", MatchdayLogic.noticeKey("fd:123", "started", start))
        assertEquals("fd:123:time_changed:$start", MatchdayLogic.noticeKey("fd:123", "time_changed", start))
        assertEquals("fd:123:postponed:$start", MatchdayLogic.noticeKey("fd:123", "postponed", start))
        assertEquals("fd:123:cancelled", MatchdayLogic.noticeKey("fd:123", "cancelled", start))
    }

    @Test fun decidesWhatToPost() {
        val i = MatchdayLogic.parseSchedule(schedule(item()), now)!!.items.single()
        assertEquals("fd:123:reminder30:$start", MatchdayLogic.decide(i, 30, null)!!.notice.key)
        assertEquals("started", MatchdayLogic.decide(i, 0, RemoteMatch(start, "TIMED"))!!.notice.type)
        assertEquals("reminder5", MatchdayLogic.decide(i, 5, RemoteMatch(start + 60_000, "SCHEDULED"))!!.notice.type) // within a minute
        assertEquals("reminder5", MatchdayLogic.decide(i, 5, RemoteMatch(null, null))!!.notice.type)

        val cancelled = MatchdayLogic.decide(i, 15, RemoteMatch(start, "CANCELLED"))!!
        assertEquals("fd:123:cancelled", cancelled.notice.key)
        assertTrue(cancelled.dropAlarms)

        val postponed = MatchdayLogic.decide(i, 15, RemoteMatch(start + 86_400_000, "POSTPONED"))!!
        assertEquals("fd:123:postponed:$start", postponed.notice.key)
        assertNull(postponed.newStart)

        val moved = MatchdayLogic.decide(i, 15, RemoteMatch(start + 1_800_000, "TIMED"))!!
        assertEquals("time_changed", moved.notice.type)
        assertEquals(start + 1_800_000, moved.newStart)
        assertEquals("fd:123:time_changed:${start + 1_800_000}", moved.notice.key)
        assertFalse(moved.dropAlarms)

        assertNull(MatchdayLogic.decide(i, 10, null))
    }

    @Test fun noticePayloadAndScript() {
        val n = MatchdayLogic.decide(MatchdayLogic.parseSchedule(schedule(item()), now)!!.items.single(), 15, null)!!.notice
        val json = n.toJson(42L)
        assertEquals("fd:123:reminder15:$start", json.getString("key"))
        assertEquals("reminder15", json.getString("type"))
        assertEquals("fd:123", json.getString("matchId"))
        assertEquals(42L, json.getLong("at"))
        assertEquals(start, json.getLong("start"))
        assertTrue(MatchdayLogic.script(JSONObject().put("k", "\"</script>")).contains("__nexusMatchday("))
    }

    @Test fun parsesRemoteMatch() {
        assertEquals(RemoteMatch(start, "TIMED"), MatchdayLogic.parseRemote("""{"id":123,"utcDate":"2025-12-03T20:30:00Z","status":"TIMED"}"""))
        assertEquals(RemoteMatch(start, "POSTPONED"), MatchdayLogic.parseRemote("""{"match":{"utcDate":"2025-12-03T20:30:00.000+00:00","status":"POSTPONED"}}"""))
        assertEquals(RemoteMatch(null, null), MatchdayLogic.parseRemote("{}"))
        assertNull(MatchdayLogic.parseRemote("<html>"))
        assertNull(MatchdayLogic.parseIsoUtc("2025-12-03T20:30:00+01:00"))
    }

    @Test fun matchUrlsAndSportsUrls() {
        val s = MatchdayLogic.parseSchedule(schedule(item(), relay = "\"https://relay.example/v4/\""), now)!!
        assertEquals("https://relay.example/v4/matches/123", MatchdayLogic.matchUrl(s, "123"))
        assertEquals("https://api.football-data.org/v4/matches/123", MatchdayLogic.matchUrl(s.copy(relay = null), "123"))
        assertTrue(MatchdayLogic.isSportsUrl("https://api.football-data.org/v4/matches?dateFrom=2025-12-01"))
        assertFalse(MatchdayLogic.isSportsUrl("http://api.football-data.org/v4/matches"))
        assertFalse(MatchdayLogic.isSportsUrl("https://api.football-data.org.evil.example/v4/matches"))
        assertFalse(MatchdayLogic.isSportsUrl("https://user@api.football-data.org/v4/matches"))
        assertFalse(MatchdayLogic.isSportsUrl("https://api.football-data.org:8443/v4/matches"))
        assertFalse(MatchdayLogic.isSportsUrl("https://api.football-data.org/v2/matches"))
        assertFalse(MatchdayLogic.isSportsUrl("https://api.football-data.org/v4/../x"))
        assertFalse(MatchdayLogic.isSportsUrl(null))
    }

    @Test fun validatesIdsAndKeys() {
        assertTrue(MatchdayLogic.isValidMatchId("fd:123"))
        assertFalse(MatchdayLogic.isValidMatchId("fd:12\"3"))
        assertFalse(MatchdayLogic.isValidMatchId("FD:123"))
        assertFalse(MatchdayLogic.isValidMatchId("fd:" + "1".repeat(65)))
        assertTrue(MatchdayLogic.SPORTS_KEY.matches("abc123DEF"))
        assertFalse(MatchdayLogic.SPORTS_KEY.matches("abc 123"))
        assertFalse(MatchdayLogic.SPORTS_KEY.matches("a".repeat(129)))
        assertFalse(SecureStore.isAllowedKey(SecureStore.SPORTS_TOKEN_KEY)) // never reachable through secureGet
    }

    @Test fun remembersPostedKeysBounded() {
        var keys = emptyList<String>()
        repeat(5) { keys = MatchdayLogic.rememberKey(keys, "k$it", max = 3) }
        assertEquals(listOf("k2", "k3", "k4"), keys)
        assertEquals(listOf("k2", "k4", "k3"), MatchdayLogic.rememberKey(keys, "k3", max = 3))
    }
}
