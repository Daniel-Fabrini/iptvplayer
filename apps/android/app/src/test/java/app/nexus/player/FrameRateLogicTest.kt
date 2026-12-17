package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameRateLogicTest {
    private val m60 = DisplayModeInfo(1, 3840, 2160, 60f)
    private val m50 = DisplayModeInfo(2, 3840, 2160, 50f)
    private val m24 = DisplayModeInfo(3, 3840, 2160, 23.976f)
    private val m30 = DisplayModeInfo(4, 3840, 2160, 30f)
    private val hd24 = DisplayModeInfo(5, 1920, 1080, 24f)
    private val tv = listOf(m60, m50, m24, m30, hd24)

    @Test fun multiples() {
        assertEquals(1, FrameRateLogic.multiple(24f, 23.976f))
        assertEquals(5, FrameRateLogic.multiple(120f, 23.976f))
        assertEquals(1, FrameRateLogic.multiple(59.94f, 60f))
        assertEquals(2, FrameRateLogic.multiple(50f, 25f))
        assertNull(FrameRateLogic.multiple(60f, 24f)) // 3:2 pulldown judder
        assertNull(FrameRateLogic.multiple(24f, 25f))
        assertNull(FrameRateLogic.multiple(60f, Float.NaN))
        assertNull(FrameRateLogic.multiple(60f, 500f))
    }

    @Test fun picksMatchingModeAtSameResolution() {
        assertEquals(m24, FrameRateLogic.pickMode(tv, m60, 23.976f))
        assertEquals(m50, FrameRateLogic.pickMode(tv, m60, 25f))
        assertEquals(m50, FrameRateLogic.pickMode(tv, m60, 50f))
        assertEquals(m30, FrameRateLogic.pickMode(tv, m60, 29.97f)) // lower multiple wins over 60 Hz
    }

    @Test fun staysWhenAlreadySmoothOrNothingFits() {
        assertNull(FrameRateLogic.pickMode(tv, m60, 60f))
        assertNull(FrameRateLogic.pickMode(tv, m50, 25f))
        assertNull(FrameRateLogic.pickMode(listOf(m60, m50), m60, 24f))
        assertNull(FrameRateLogic.pickMode(tv, m60, -1f)) // Format.NO_VALUE
        assertNull(FrameRateLogic.pickMode(listOf(m60, hd24), m60, 24f)) // only at another resolution
    }

    @Test fun supportDetection() {
        assertTrue(FrameRateLogic.supportsSwitching(tv, m60))
        assertFalse(FrameRateLogic.supportsSwitching(listOf(m60, hd24), m60))
        assertFalse(FrameRateLogic.supportsSwitching(listOf(m60), m60))
    }
}
