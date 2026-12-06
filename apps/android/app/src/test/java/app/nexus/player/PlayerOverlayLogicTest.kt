package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerOverlayLogicTest {
    @Test fun beforeTheFirstFrameTheLoaderIsCentredAndTheControlsAreOff() {
        for (k in listOf(StatusKind.LOADING, StatusKind.BUFFERING, StatusKind.RECONNECTING, StatusKind.RECOVERING, StatusKind.OFFLINE)) {
            val o = statusOverlay(k, started = false, errorShown = false)
            assertEquals(StatusPlacement.CENTER, o.placement)
            assertTrue(o.spinner)
            assertFalse(o.controllerAllowed)
        }
    }

    @Test fun afterItStallsAreADiscreetChipAndTheControlsStayUsable() {
        for (k in listOf(StatusKind.BUFFERING, StatusKind.RECONNECTING, StatusKind.RECOVERING, StatusKind.OFFLINE, StatusKind.LOADING)) {
            assertEquals(StatusOverlay(StatusPlacement.CHIP, spinner = true, controllerAllowed = true), statusOverlay(k, started = true, errorShown = false))
        }
    }

    @Test fun pausedPlayingAndError() {
        assertEquals(StatusOverlay(StatusPlacement.CHIP, spinner = false, controllerAllowed = true), statusOverlay(StatusKind.PAUSED, started = true, errorShown = false))
        assertEquals(StatusOverlay(StatusPlacement.HIDDEN, spinner = false, controllerAllowed = true), statusOverlay(StatusKind.NONE, started = true, errorShown = false))
        for (k in StatusKind.values()) for (s in listOf(true, false)) {
            val o = statusOverlay(k, s, errorShown = true)
            assertEquals(StatusPlacement.HIDDEN, o.placement)
            assertFalse(o.spinner)
        }
    }

    @Test fun theCentredLoaderNeverSharesTheScreenWithTheControls() {
        for (k in StatusKind.values()) for (s in listOf(true, false)) for (e in listOf(true, false)) {
            val o = statusOverlay(k, s, e)
            assertFalse(o.placement == StatusPlacement.CENTER && o.controllerAllowed)
        }
    }

    @Test fun playingClearsBufferingLoadingAndPaused() {
        org.junit.Assert.assertTrue(clearsWhenPlaying(StatusKind.BUFFERING))
        org.junit.Assert.assertTrue(clearsWhenPlaying(StatusKind.LOADING))
        org.junit.Assert.assertTrue(clearsWhenPlaying(StatusKind.PAUSED))
        org.junit.Assert.assertFalse(clearsWhenPlaying(StatusKind.RECONNECTING))
        org.junit.Assert.assertFalse(clearsWhenPlaying(StatusKind.OFFLINE))
    }
}
