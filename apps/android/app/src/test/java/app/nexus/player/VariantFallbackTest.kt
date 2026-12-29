package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The 10-second rule: a version that does not start gives way to the next one of the channel, each tried once. */
class VariantFallbackTest {
    private val variants = listOf(
        PlayVariant("fhd", "ESPN FHD", "https://x/fhd", "FHD"),
        PlayVariant("hd", "ESPN HD", "https://x/hd", "HD"),
        PlayVariant("sd", "ESPN SD", "https://x/sd", "SD"),
    )
    // Display order is best first; here the web app sent the opening order HD, FHD, SD (any order is followed as sent).
    private val hd = PlayItem("hd", "ESPN HD", "https://x/hd", 3, variants = variants, variantGroup = "BR|espn", variantOrder = listOf("hd", "fhd", "sd"))

    @Test fun theTimeoutIsTenSeconds() = assertEquals(10_000L, VariantFallback.AUTO_SWITCH_MS)

    @Test fun switchesToEachVersionOnceInTheWebAppsOrderThenStops() {
        val f = VariantFallback()
        assertEquals(VariantFallback.Start.ARM, f.onStart(hd, live = true, catchup = false, automatic = false))
        val fhd = f.onTimeout(hd)!!
        assertEquals("fhd", fhd.key)
        val onFhd = hd.withVariant(fhd)
        assertEquals(VariantFallback.Start.ARM, f.onStart(onFhd, live = true, catchup = false, automatic = true))
        val sd = f.onTimeout(onFhd)!!
        assertEquals("sd", sd.key)
        val onSd = onFhd.withVariant(sd)
        assertEquals(VariantFallback.Start.ARM, f.onStart(onSd, live = true, catchup = false, automatic = true))
        assertNull(f.onTimeout(onSd)) // every version tried: the usual reconnect / error states stay
        assertNull(f.onTimeout(onSd))
    }

    @Test fun aVersionThatStartsInTimeStaysAndOneReachedAutomaticallyIsReported() {
        val f = VariantFallback()
        f.onStart(hd, live = true, catchup = false, automatic = false)
        assertEquals(VariantFallback.Settle.OPENED, f.onPlaying("hd"))
        assertNull(f.onTimeout(hd)) // a late timer does nothing
        assertEquals(VariantFallback.Settle.NONE, f.onPlaying("hd"))
        // Loaded again after it played (cached stream info dropped): not watched again.
        assertEquals(VariantFallback.Start.KEEP, f.onStart(hd, live = true, catchup = false, automatic = false))

        val g = VariantFallback()
        g.onStart(hd, live = true, catchup = false, automatic = false)
        val onFhd = hd.withVariant(g.onTimeout(hd)!!)
        g.onStart(onFhd, live = true, catchup = false, automatic = true)
        assertEquals(VariantFallback.Settle.SWITCHED, g.onPlaying("fhd"))
    }

    @Test fun aZapOrAChoiceInQualityStartsANewOpening() {
        val f = VariantFallback()
        f.onStart(hd, live = true, catchup = false, automatic = false)
        f.onTimeout(hd)
        // The viewer picks SD by hand: a new opening, every version available again.
        val onSd = hd.withVariant(variants[2])
        assertEquals(VariantFallback.Start.ARM, f.onStart(onSd, live = true, catchup = false, automatic = false))
        assertEquals("hd", f.onTimeout(onSd)?.key)
        // The same version loaded again while its deadline runs (decoder switch): the deadline is kept.
        val g = VariantFallback()
        g.onStart(hd, live = true, catchup = false, automatic = false)
        assertEquals(VariantFallback.Start.KEEP, g.onStart(hd, live = true, catchup = false, automatic = false))
        // Stopped (left, backgrounded): the next start is a new opening.
        g.cancel()
        assertEquals(VariantFallback.Start.ARM, g.onStart(hd, live = true, catchup = false, automatic = false))
    }

    @Test fun onlyLiveChannelsWithSeveralVersions() {
        val f = VariantFallback()
        assertEquals(VariantFallback.Start.OFF, f.onStart(hd, live = false, catchup = false, automatic = false))
        assertEquals(VariantFallback.Start.OFF, f.onStart(hd, live = true, catchup = true, automatic = false))
        assertEquals(VariantFallback.Start.OFF, f.onStart(PlayItem("x", "X", "https://x/x", 1), live = true, catchup = false, automatic = false))
        assertNull(f.onTimeout(hd))
    }

    @Test fun aVersionStillLoadingGetsMoreTimeUpToTheMaximum() {
        // Device test (TV, APK 8): slow channels were switched before their first frame.
        assertTrue(VariantFallback.keepsWaiting(loading = true, waitedMs = VariantFallback.AUTO_SWITCH_MS))
        assertTrue(VariantFallback.keepsWaiting(loading = true, waitedMs = VariantFallback.MAX_WAIT_MS - 1))
        assertFalse(VariantFallback.keepsWaiting(loading = true, waitedMs = VariantFallback.MAX_WAIT_MS))
        assertFalse(VariantFallback.keepsWaiting(loading = false, waitedMs = VariantFallback.AUTO_SWITCH_MS)) // stuck or failing
        assertEquals(30_000L, VariantFallback.MAX_WAIT_MS)
        assertEquals(5_000L, VariantFallback.RECHECK_MS)
    }

    @Test fun watchingOnlyTheVersionOpenedAndNotStarted() {
        val f = VariantFallback()
        assertFalse(f.watching(hd.key))
        f.onStart(hd, live = true, catchup = false, automatic = false)
        assertTrue(f.watching(hd.key))
        f.onPlaying(hd.key)
        assertFalse(f.watching(hd.key)) // started: never switched afterwards
    }

    @Test fun nextUntriedFollowsTheOrderFromTheFailedVersionAndWraps() {
        val order = listOf("hd", "fhd", "sd", "4k")
        assertEquals("fhd", VariantFallback.nextUntried(order, "hd", setOf("hd")))
        assertEquals("hd", VariantFallback.nextUntried(order, "4k", setOf("fhd", "sd", "4k")))
        assertNull(VariantFallback.nextUntried(order, "sd", order.toSet()))
        assertNull(VariantFallback.nextUntried(emptyList(), "hd", emptySet()))
        assertTrue(VariantFallback.nextUntried(listOf("only"), "only", emptySet()) == null)
    }
}
