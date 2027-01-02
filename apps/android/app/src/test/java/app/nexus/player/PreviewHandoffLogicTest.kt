package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewHandoffLogicTest {
    private val key = HandoffKey("http://h/live/1.ts", "UA", null, mapOf("X" to "1"))

    @Test fun offersOnlyALoadingOrPlayingForegroundPreview() {
        assertTrue(PreviewHandoffLogic.canOffer(true, PreviewState.LOADING, paused = false))
        assertTrue(PreviewHandoffLogic.canOffer(true, PreviewState.PLAYING, paused = false))
        assertFalse(PreviewHandoffLogic.canOffer(true, PreviewState.ERROR, paused = false))
        assertFalse(PreviewHandoffLogic.canOffer(true, PreviewState.IDLE, paused = false))
        assertFalse(PreviewHandoffLogic.canOffer(false, PreviewState.PLAYING, paused = false))
        assertFalse(PreviewHandoffLogic.canOffer(true, PreviewState.PLAYING, paused = true))
    }

    @Test fun acceptsTheSameLiveStream() {
        assertTrue(PreviewHandoffLogic.accepts(key, key.copy(), live = true, catchup = false, decoderAuto = true, customBuffer = false))
    }

    @Test fun refusesAnythingElse() {
        fun ok(o: HandoffKey? = key, w: HandoffKey? = key, live: Boolean = true, catchup: Boolean = false, auto: Boolean = true, buf: Boolean = false) =
            PreviewHandoffLogic.accepts(o, w, live, catchup, auto, buf)
        assertFalse(ok(o = null))
        assertFalse(ok(w = null))
        assertFalse(ok(w = key.copy(url = "http://h/live/2.ts")))
        assertFalse(ok(w = key.copy(userAgent = "Other")))
        assertFalse(ok(w = key.copy(referrer = "http://r/")))
        assertFalse(ok(w = key.copy(headers = emptyMap())))
        assertFalse(ok(live = false))
        assertFalse(ok(catchup = true))
        assertFalse(ok(auto = false))
        assertFalse(ok(buf = true))
    }

    @Test fun keyUsesTheSettingsUserAgentFirst() {
        assertEquals("S", PreviewHandoffLogic.keyOf("u", PlayerPrefs(userAgent = "S"), "P", null).userAgent)
        assertEquals("P", PreviewHandoffLogic.keyOf("u", PlayerPrefs(), "P", null).userAgent)
    }
}
