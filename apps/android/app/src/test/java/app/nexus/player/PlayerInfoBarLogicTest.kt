package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlayerInfoBarLogicTest {
    private val min = 60_000L
    private val fmt = InfoBarText { t -> "%02d:%02d".format((t / 3_600_000) % 24, (t / min) % 60) }
    private val h20 = 20 * 60 * min
    private val news = GuideProgramme("News", h20, h20 + 60 * min)
    private val film = GuideProgramme("Film", h20 + 60 * min, h20 + 180 * min)
    private fun item(vararg p: GuideProgramme, number: Int? = 2259, title: String = "Os Especialistas") =
        PlayItem("k", title, "http://x/1.ts", number, null, p.toList())

    @Test fun nowAndNextWithTimesAndProgress() {
        val b = infoBarFor(true, item(film, news), "Channel 1", h20 + 15 * min, fmt)!!
        assertEquals("2259", b.number)
        assertEquals("Os Especialistas", b.name)
        assertEquals(InfoBarSlot("News", "20:00–21:00"), b.now)
        assertEquals(250, b.progress)
        assertEquals(45, b.minutesLeft)
        assertEquals(InfoBarSlot("Film", "21:00–23:00"), b.next)
    }

    @Test fun noGuideMeansNoRowsNeverInvented() {
        val b = infoBarFor(true, item(number = null, title = " "), "Channel 3", h20, fmt)!!
        assertNull(b.number)
        assertEquals("Channel 3", b.name)
        assertNull(b.now); assertNull(b.next); assertNull(b.minutesLeft)
        assertEquals(0, b.progress)
    }

    @Test fun beforeTheFirstProgrammeOnlyNextIsShown() {
        val b = infoBarFor(true, item(news), "c", h20 - 5 * min, fmt)!!
        assertNull(b.now)
        assertEquals("News", b.next?.title)
    }

    @Test fun vodHasNoBanner() {
        assertNull(infoBarFor(false, item(news), "c", h20, fmt))
        assertNull(infoBarFor(true, null, "c", h20, fmt))
    }

    @Test fun minutesLeftRoundsUpAndEnds() {
        assertEquals(1, minutesLeft(news, news.stop - 1))
        assertEquals(60, minutesLeft(news, news.start))
        assertNull(minutesLeft(news, news.stop))
        assertNull(minutesLeft(null, 0))
    }
}
