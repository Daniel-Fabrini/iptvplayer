package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ReminderLogicTest {
    private val now = 1_800_000_000_000L
    private fun alarm(id: String, at: Long, stop: Long = at + 3_600_000) =
        """{"id":"$id","at":$at,"channelKey":"src:a","channelName":"RTP 1","title":"News","start":$at,"stop":$stop}"""

    @Test fun parsesValidatesAndSorts() {
        val list = ReminderLogic.parse("[${alarm("b", now + 2000)},${alarm("a", now + 1000)},${alarm("a", now + 5000)},{\"id\":\"x\"},null,${alarm("bad", now, now - 1)}]")
        assertEquals(listOf("a", "b"), list.map { it.id })
        assertEquals("RTP 1", list[0].channelName)
        assertThrows(Exception::class.java) { ReminderLogic.parse("{}") }
        assertEquals(emptyList<ReminderAlarm>(), ReminderLogic.parse("[]"))
    }

    @Test fun boundsTheList() {
        val many = (1..500).joinToString(",", "[", "]") { alarm("r$it", now + it) }
        assertEquals(ReminderLogic.MAX_ALARMS, ReminderLogic.parse(many).size)
    }

    @Test fun roundTripsThroughJson() {
        val list = ReminderLogic.parse("[${alarm("a", now + 1000)}]")
        assertEquals(list, ReminderLogic.parse(ReminderLogic.toJson(list)))
    }

    @Test fun stableNotificationIds() {
        val id = "src:a@1800000000000"
        assertEquals(ReminderLogic.notificationId(id), ReminderLogic.notificationId(id))
        assertNotEquals(ReminderLogic.notificationId(id), ReminderLogic.notificationId("src:a@1800000060000"))
        assertTrue(ReminderLogic.notificationId(id) > 0)
        assertTrue(ReminderLogic.notificationId("") > 0)
    }

    @Test fun routesMatchJavaScriptEncoding() {
        assertEquals("/player/live/src_1%3Aabc%20%C3%A9%2F%3F%23", ReminderLogic.routeFor("src_1:abc é/?#"))
        assertTrue(ReminderLogic.isAllowedRoute(ReminderLogic.routeFor("src:a b")))
        assertFalse(ReminderLogic.isAllowedRoute("/player/live/a/b"))
        assertFalse(ReminderLogic.isAllowedRoute("javascript:alert(1)"))
        assertFalse(ReminderLogic.isAllowedRoute(null))
    }

    @Test fun postedSetIsBoundedAndDedupes() {
        var posted = emptyList<String>()
        for (i in 1..150) posted = ReminderLogic.remember(posted, "r$i")
        posted = ReminderLogic.remember(posted, "r150")
        assertEquals(ReminderLogic.MAX_POSTED, posted.size)
        assertEquals("r150", posted.last())
        val a = ReminderLogic.parse("[${alarm("r150", now)}]")[0]
        assertFalse(ReminderLogic.shouldPost(a, posted, now))
        assertTrue(ReminderLogic.shouldPost(a.copy(id = "new"), posted, now))
        assertFalse(ReminderLogic.shouldPost(a.copy(id = "new"), posted, a.stop))
    }

    @Test fun pendingDropsEndedProgrammes() {
        val list = ReminderLogic.parse("[${alarm("a", now - 7_200_000, now - 1)},${alarm("b", now + 1)}]")
        assertEquals(listOf("b"), ReminderLogic.pending(list, now).map { it.id })
    }
}
