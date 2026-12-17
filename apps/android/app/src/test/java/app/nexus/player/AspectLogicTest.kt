package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Test

class AspectLogicTest {
    @Test fun autoFillsMatchingShapeAndFitsOthers() {
        // 16:9 video on a 16:9 screen: fill.
        assertEquals(AspectLogic.Resolved.ZOOM, AspectLogic.autoMode(1920, 1080, 1f, 1920, 1080))
        // 720x576 PAL with 16:9 anamorphic pixels (PAR 64/45) on a 16:9 TV: fill.
        assertEquals(AspectLogic.Resolved.ZOOM, AspectLogic.autoMode(720, 576, 64f / 45f, 1920, 1080))
        // Within 3%: 1280x720 on a 2340x1300-ish view (1.8 vs 1.778, 1.25%).
        assertEquals(AspectLogic.Resolved.ZOOM, AspectLogic.autoMode(1280, 720, 1f, 2340, 1300))
        // 4:3 on 16:9: pillarbox, never stretched.
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(640, 480, 1f, 1920, 1080))
        // Same PAL frame with square-ish 4:3 pixels (PAR 16/15): 4:3 → fit.
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(720, 576, 16f / 15f, 1920, 1080))
        // 16:9 video on a 20:9 phone: fit (would crop ~20%).
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(1920, 1080, 1f, 2400, 1080))
        // Portrait phone: fit.
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(1920, 1080, 1f, 1080, 2400))
        // Unknown sizes: fit.
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(0, 0, 1f, 1920, 1080))
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.autoMode(1920, 1080, Float.NaN, 0, 0))
    }

    @Test fun manualModesAndCycle() {
        assertEquals(AspectLogic.Resolved.FIT, AspectLogic.resolve(AspectPref.FIT, 1920, 1080, 1f, 1920, 1080))
        assertEquals(AspectLogic.Resolved.ZOOM, AspectLogic.resolve(AspectPref.FILL, 640, 480, 1f, 1920, 1080))
        assertEquals(AspectLogic.Resolved.STRETCH, AspectLogic.resolve(AspectPref.STRETCH, 640, 480, 1f, 1920, 1080))
        assertEquals(AspectPref.FIT, AspectLogic.next(AspectPref.AUTO))
        assertEquals(AspectPref.FILL, AspectLogic.next(AspectPref.FIT))
        assertEquals(AspectPref.STRETCH, AspectLogic.next(AspectPref.FILL))
        assertEquals(AspectPref.AUTO, AspectLogic.next(AspectPref.STRETCH))
        assertEquals(AspectPref.AUTO, PlayerPrefs.DEFAULT.aspect)
    }
}
