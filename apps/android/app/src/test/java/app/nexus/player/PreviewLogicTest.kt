package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewLogicTest {
    @Test fun parsesPreviewRequest() {
        val r = PreviewRequest.parse(
            """{"key":"k1","title":"RTP 1","url":"http://x/1.ts","programme":{"title":"News","start":1000,"stop":2000},"userAgent":"UA","muted":true,"prefs":{"headers":{"X-Token":"a"}}}""",
        )
        assertEquals("k1", r.key)
        assertEquals("News", r.programme?.title)
        assertEquals("UA", r.userAgent)
        assertTrue(r.muted)
        assertEquals("a", r.prefs.headers["X-Token"])
    }

    @Test fun refusesNonHttpAndDropsInvalidProgramme() {
        assertThrows(IllegalArgumentException::class.java) { PreviewRequest.parse("""{"key":"k","url":"rtmp://x/live"}""") }
        assertThrows(Exception::class.java) { PreviewRequest.parse("""{"url":"http://x/a.m3u8"}""") }
        val r = PreviewRequest.parse("""{"key":"k","url":"https://x/a.m3u8","programme":{"title":"A","start":5,"stop":5}}""")
        assertNull(r.programme)
        assertTrue("muted by default", r.muted)
    }

    @Test fun placesRectWithOffsetAndHidesWhenOffscreen() {
        assertEquals(PixelRect(10, 120, 900, 506), PreviewLogic.place(10.2, 20.0, 900.0, 506.4, true, 0, 100, 1080, 2000))
        assertNull(PreviewLogic.place(0.0, 0.0, 900.0, 506.0, false, 0, 0, 1080, 2000))
        assertNull("too small", PreviewLogic.place(0.0, 0.0, 10.0, 6.0, true, 0, 0, 1080, 2000))
        assertNull("above the view", PreviewLogic.place(0.0, -600.0, 900.0, 506.0, true, 0, 0, 1080, 2000))
        assertNull("below the view", PreviewLogic.place(0.0, 2000.0, 900.0, 506.0, true, 0, 0, 1080, 2000))
        assertNull(PreviewLogic.place(Double.NaN, 0.0, 900.0, 506.0, true, 0, 0, 1080, 2000))
        // Partly visible stays shown (the parent clips it).
        assertEquals(PixelRect(0, -100, 900, 506), PreviewLogic.place(0.0, -100.0, 900.0, 506.0, true, 0, 0, 1080, 2000))
    }

    @Test fun showsOnlyWhenPlayingPlacedAndForeground() {
        val r = PixelRect(0, 0, 100, 56)
        assertTrue(PreviewLogic.shouldShow(r, PreviewState.PLAYING, false))
        assertTrue("shown while loading so the TextureView gets a surface", PreviewLogic.shouldShow(r, PreviewState.LOADING, false))
        assertFalse(PreviewLogic.shouldShow(r, PreviewState.ERROR, false))
        assertFalse(PreviewLogic.shouldShow(r, PreviewState.IDLE, false))
        assertFalse(PreviewLogic.shouldShow(r, PreviewState.PLAYING, true))
        assertFalse(PreviewLogic.shouldShow(null, PreviewState.PLAYING, false))
    }

    @Test fun overlayOnlyWhenTallEnough() {
        assertTrue(PreviewLogic.showOverlay(480, 2.25f))
        assertFalse("collapsed bar", PreviewLogic.showOverlay(130, 2.25f))
    }

    @Test fun stateTransitions() {
        var s = PreviewState.IDLE
        s = PreviewLogic.next(s, PreviewEvent.START); assertEquals(PreviewState.LOADING, s)
        s = PreviewLogic.next(s, PreviewEvent.BUFFERING); assertEquals(PreviewState.LOADING, s)
        s = PreviewLogic.next(s, PreviewEvent.READY); assertEquals(PreviewState.PLAYING, s)
        s = PreviewLogic.next(s, PreviewEvent.BUFFERING); assertEquals("rebuffer keeps the video", PreviewState.PLAYING, s)
        s = PreviewLogic.next(s, PreviewEvent.FAILED); assertEquals(PreviewState.ERROR, s)
        s = PreviewLogic.next(s, PreviewEvent.STOP); assertEquals(PreviewState.IDLE, s)
        assertEquals("late events after stop are ignored", PreviewState.IDLE, PreviewLogic.next(s, PreviewEvent.READY))
        assertEquals(PreviewState.IDLE, PreviewLogic.next(s, PreviewEvent.FAILED))
    }

    @Test fun errorKeysAndProgress() {
        assertEquals("denied", PreviewLogic.errorKey(PlaybackCause.ACCESS_DENIED))
        assertEquals("unsupported", PreviewLogic.errorKey(PlaybackCause.UNSUPPORTED))
        assertEquals("network", PreviewLogic.errorKey(PlaybackCause.SLOW_START))
        assertEquals(500, PreviewLogic.progress(1500, 1000, 2000))
        assertNull(PreviewLogic.progress(2500, 1000, 2000))
    }

    @Test fun scriptsQuoteTheirJson() {
        val s = PreviewLogic.stateScript("a\"b", PreviewState.ERROR, "denied")
        assertTrue(s.startsWith("window.__nexusPreview && window.__nexusPreview(\""))
        assertTrue(s.contains("\\\"state\\\":\\\"error\\\""))
        assertTrue(PreviewLogic.openScript("k").contains("open"))
        assertTrue(PreviewLogic.stateScript("k", PreviewState.ERROR, "denied", "IO_BAD_HTTP_STATUS 403").contains("403"))
    }
}
