package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StartupLogicTest {
    @Test fun startsAtHalfASecondLiveAndPointEightVodKeepingTheRebufferAndTargets() {
        val b = StartupLogic.loadControl(live = true, custom = null)
        assertEquals(BufferMs(15_000, 50_000, 500, 2_000), b)
        assertTrue(b.playbackMs <= b.minMs && b.rebufferMs <= b.minMs && b.minMs <= b.maxMs)
        val v = StartupLogic.loadControl(live = false, custom = null)
        assertEquals(BufferMs(25_000, 60_000, 800, 3_000), v)
        assertTrue(v.playbackMs <= v.minMs && v.rebufferMs <= v.minMs && v.minMs <= v.maxMs)
        // A weak network after the start waits as long as before (2 s live, 3 s VOD) before playing again.
        assertTrue(b.rebufferMs >= 2_000 && v.rebufferMs >= 3_000)
    }

    @Test fun explicitProfilesKeepTheirMeaning() {
        // "Estável" / "Instável" / custom arrive as a custom buffer and are used as they are.
        val stable = BufferMs.of(4_000, 15_000, 1_000)!!
        assertEquals(stable, StartupLogic.loadControl(live = true, custom = stable))
        assertEquals(1_000, stable.playbackMs)
    }

    @Test fun customBufferWins() {
        val c = BufferMs.of(5_000, 30_000, 3_000)!!
        assertEquals(c, StartupLogic.loadControl(true, c))
        assertEquals(c, StartupLogic.loadControl(false, c))
        assertEquals(c, PlayerPrefs(buffer = c).bufferFor(true))
        assertEquals(StartupLogic.LIVE_FAST, PlayerPrefs().bufferFor(true))
    }

    @Test fun lruEvictsLeastRecentlyUsed() {
        val l = ExpiringLru(2, 1_000)
        l.put("a", JSONObject().put("x", 1), 0)
        l.put("b", JSONObject().put("x", 2), 0)
        l.get("a", 1) // a is now most recent
        l.put("c", JSONObject().put("x", 3), 2)
        assertEquals(2, l.size)
        assertNull(l.get("b", 3))
        assertEquals(1, l.get("a", 3)!!.optInt("x"))
    }

    @Test fun lruExpiresAfterTtl() {
        val l = ExpiringLru(10, 1_000)
        l.put("a", JSONObject(), 0)
        assertTrue(l.get("a", 1_000) != null)
        assertNull(l.get("a", 1_001))
        assertEquals(0, l.size)
    }

    @Test fun lruPersistsAndDropsExpiredAndGarbage() {
        val l = ExpiringLru(10, 1_000)
        l.put("old", JSONObject(), 0)
        l.put("new", JSONObject().put("v", 1), 900)
        val json = l.serialize(950)
        val back = ExpiringLru.parse(json, 10, 1_000, 1_500)
        assertNull(back.get("old", 1_500))
        assertEquals(1, back.get("new", 1_500)!!.optInt("v"))
        assertEquals(0, ExpiringLru.parse("not json", 10, 1_000, 0).size)
        assertEquals(0, ExpiringLru.parse(null, 10, 1_000, 0).size)
        // Capacity applies on load too.
        val big = ExpiringLru(5, 0).apply { repeat(5) { put("k$it", JSONObject(), 0) } }
        assertEquals(3, ExpiringLru.parse(big.serialize(0), 3, 0, 0).size)
    }

    @Test fun invalidateRemoves() {
        val l = ExpiringLru(10, 1_000)
        l.put("a", JSONObject(), 0)
        assertTrue(l.remove("a"))
        assertNull(l.get("a", 0))
    }

    @Test fun streamInfoRoundTripAndValidation() {
        val i = StreamInfo("http://cdn.example/live/1.m3u8?t=1", StreamKind.HLS)
        assertEquals(i, StreamInfo.parse(i.toJson()))
        assertEquals("application/x-mpegURL", i.mimeType)
        assertNull(StreamInfo("http://x/1.ts", StreamKind.PROGRESSIVE).mimeType)
        assertNull(StreamInfo.parse(JSONObject().put("u", "file:///etc").put("k", "HLS")))
        assertNull(StreamInfo.parse(JSONObject().put("u", "http://x").put("k", "WAT")))
        assertTrue(StreamInfo.keyOf("c1", "http://a") != StreamInfo.keyOf("c1", "http://b"))
    }
}
