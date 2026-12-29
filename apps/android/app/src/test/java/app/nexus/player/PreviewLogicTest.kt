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
        // Same classification as the full player's error panel.
        assertEquals("server", PreviewLogic.errorKey(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 503), false))
        assertEquals("server", PreviewLogic.errorKey(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 502), false))
        assertEquals("denied", PreviewLogic.errorKey(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 403), false))
        assertEquals("denied", PreviewLogic.errorKey(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 401), false))
        assertEquals("notFound", PreviewLogic.errorKey(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 404), false))
        assertEquals("unsupported", PreviewLogic.errorKey(PlaybackCause.UNSUPPORTED, false))
        assertEquals("network", PreviewLogic.errorKey(PlaybackCause.SLOW_START, false))
        assertEquals("offline", PreviewLogic.errorKey(PlaybackCause.NETWORK, true))
        assertEquals("other", PreviewLogic.errorKey(PlaybackCause.UNKNOWN, false))
        assertEquals(500, PreviewLogic.progress(1500, 1000, 2000))
        assertNull(PreviewLogic.progress(2500, 1000, 2000))
    }

    @Test fun scriptsQuoteTheirJson() {
        val s = PreviewLogic.stateScript("a\"b", PreviewState.ERROR, "denied")
        assertTrue(s.startsWith("window.__nexusPreview && window.__nexusPreview(\""))
        assertTrue(s.contains("\\\"state\\\":\\\"error\\\""))
        assertTrue(PreviewLogic.openScript("k").contains("open"))
        assertFalse(PreviewLogic.stateScript("k", PreviewState.ERROR, "server").contains("ERROR_CODE"))
    }

    @Test fun quietRetryOnlyOnceAndOnlyForTransient5xx() {
        assertEquals(1_500L, PreviewLogic.quietRetryDelay(503, 0))
        assertEquals(1_500L, PreviewLogic.quietRetryDelay(502, 0))
        assertEquals(1_500L, PreviewLogic.quietRetryDelay(504, 0))
        assertNull("no loops", PreviewLogic.quietRetryDelay(503, 1))
        assertNull(PreviewLogic.quietRetryDelay(500, 0))
        assertNull(PreviewLogic.quietRetryDelay(403, 0))
        assertNull(PreviewLogic.quietRetryDelay(null, 0))
    }

    @Test fun openWaitsForTheGapAfterARelease() {
        assertEquals(0L, PreviewLogic.openDelay(0, 5_000))
        assertEquals(300L, PreviewLogic.openDelay(5_000, 5_000))
        assertEquals(100L, PreviewLogic.openDelay(5_000, 5_200))
        assertEquals(0L, PreviewLogic.openDelay(5_000, 9_000))
    }

    @Test fun sequencerNeverOpensTwoConnections() {
        val q = PreviewSequencer()
        val a = q.start()
        assertEquals(0L, q.openDelay(1_000))
        assertTrue(q.opened(a))
        // Fast switch to B before A was released: B cannot open while A is open.
        val b = q.start()
        assertFalse(q.opened(b))
        q.released(1_100)
        assertEquals(300L, q.openDelay(1_100))
        assertFalse("stale generation", q.opened(a))
        assertTrue(q.opened(b))
        assertFalse("already open", q.opened(b))
    }

    @Test fun sequencerRetriesOnceAndChannelChangeCancels() {
        val q = PreviewSequencer()
        val a = q.start()
        q.opened(a); q.released(10)
        assertEquals(1_500L, q.onFailure(a, 503))
        assertTrue(q.opened(a)); q.released(20)
        assertNull("second 503 shows the message", q.onFailure(a, 503))
        // A pending retry of A is dropped once B starts (or the preview stops).
        val b = q.start()
        assertNull(q.onFailure(a, 503))
        assertFalse(q.opened(a))
        assertEquals("fresh budget for the new channel", 1_500L, q.onFailure(b, 503))
        q.cancel()
        assertFalse(q.opened(b))
    }

    @Test fun aPreviewAskedForWhileTheAppIsNotInFrontWaits() {
        // Device test (TV): a preview started under the full-screen player closed that player.
        assertTrue(PreviewLogic.deferStart(paused = true))
        assertFalse(PreviewLogic.deferStart(paused = false))
    }
}
