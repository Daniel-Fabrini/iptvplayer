package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerGestureLogicTest {
    private fun gesture() = SwipeGesture(width = 2000, height = 1000, slopPx = 20f, edgeLeft = 40, edgeRight = 40, excludeTopPx = 100, excludeBottomPx = 150)
    private val half: (SwipeTarget) -> Float = { 0.5f }

    @Test fun landscapeOnlyOnTouchDevicesThatAreNotTv() {
        assertTrue(shouldForceLandscape(isTv = false, hasTouchscreen = true))
        assertFalse(shouldForceLandscape(isTv = true, hasTouchscreen = true))
        assertFalse(shouldForceLandscape(isTv = true, hasTouchscreen = false))
        assertFalse(shouldForceLandscape(isTv = false, hasTouchscreen = false))
    }

    @Test fun leftHalfIsBrightnessRightHalfIsVolume() {
        val g = gesture()
        g.down(500f, 600f); g.move(500f, 560f, half)
        assertEquals(SwipeTarget.BRIGHTNESS, g.target)
        assertTrue(g.up())
        g.down(1500f, 600f); g.move(1500f, 560f, half)
        assertEquals(SwipeTarget.VOLUME, g.target)
    }

    @Test fun aTapIsNeverASwipe() {
        val g = gesture()
        g.down(1500f, 500f)
        assertNull(g.move(1505f, 510f, half))
        assertFalse(g.engaged)
        assertFalse(g.up()) // the PlayerView gets the tap and toggles the controls
    }

    @Test fun edgesAndTheSeekBarBandAreIgnored() {
        val g = gesture()
        for ((x, y) in listOf(10f to 500f, 1990f to 500f, 1000f to 50f, 500f to 900f)) {
            g.down(x, y)
            assertNull(g.move(x, y - 200f, half))
            assertFalse(g.up())
        }
    }

    @Test fun horizontalDragsAreLeftAlone() {
        val g = gesture()
        g.down(1500f, 500f)
        assertNull(g.move(1560f, 510f, half))
        assertNull(g.move(1560f, 300f, half)) // once horizontal, the whole touch stays horizontal
        assertFalse(g.up())
    }

    @Test fun levelFollowsTheFingerProportionallyAndClamps() {
        val g = gesture()
        g.down(1500f, 700f)
        assertEquals(0.5f, g.move(1500f, 670f, half)!!, 1e-4f) // engages at the current level, no jump
        assertEquals(0.6f, g.move(1500f, 610f, half)!!, 1e-4f) // 60 px of 600 px travel = +0.1
        assertEquals(0.4f, g.move(1500f, 730f, half)!!, 1e-4f)
        assertEquals(1f, g.move(1500f, 0f, half)!!, 1e-4f)
        assertEquals(0f, g.move(1500f, 2000f, half)!!, 1e-4f)
        assertTrue(g.up())
    }

    @Test fun volumeAndBrightnessMapping() {
        assertEquals(0, volumeIndex(0f, 15))
        assertEquals(8, volumeIndex(0.5f, 15))
        assertEquals(15, volumeIndex(1.2f, 15))
        assertEquals(0.4f, volumeLevel(6, 15), 1e-4f)
        assertEquals(0f, volumeLevel(3, 0), 0f)
        assertEquals(MIN_BRIGHTNESS, brightnessFor(0f), 0f)
        assertEquals(0.7f, brightnessFor(0.7f), 0f)
        assertEquals(0.3f, brightnessLevel(-1f, 0.3f), 0f)
        assertEquals(0.8f, brightnessLevel(0.8f, 0.3f), 0f)
    }
}
