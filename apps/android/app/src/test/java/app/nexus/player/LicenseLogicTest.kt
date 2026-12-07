package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LicenseLogicTest {
    private val day = LicenseLogic.DAY_MS
    private val t0 = 1_700_000_000_000L

    @Test fun channelParsing() {
        assertEquals(ReleaseChannel.PRODUCTION, ReleaseChannel.parse("production"))
        assertEquals(ReleaseChannel.CLOSED, ReleaseChannel.parse("closed"))
        assertEquals(ReleaseChannel.CLOSED, ReleaseChannel.parse("beta"))
        assertEquals(ReleaseChannel.CLOSED, ReleaseChannel.parse(null))
    }

    @Test fun firstLaunchIsKeptOnceStored() {
        assertEquals(t0, LicenseLogic.firstLaunch(0, t0))
        assertEquals(t0, LicenseLogic.firstLaunch(t0, t0 + 5 * day))
        assertEquals(t0, LicenseLogic.firstLaunch(t0, t0 - 5 * day)) // clock moved back: not restarted
    }

    @Test fun daysRemainingRoundsUpAndStopsAtZero() {
        assertEquals(3, LicenseLogic.daysRemaining(t0, t0, 3))
        assertEquals(3, LicenseLogic.daysRemaining(t0, t0 + 1, 3))
        assertEquals(2, LicenseLogic.daysRemaining(t0, t0 + day, 3))
        assertEquals(1, LicenseLogic.daysRemaining(t0, t0 + 3 * day - 1, 3))
        assertEquals(0, LicenseLogic.daysRemaining(t0, t0 + 3 * day, 3))
        assertEquals(0, LicenseLogic.daysRemaining(t0, t0 + 30 * day, 3))
        assertEquals(16, LicenseLogic.daysRemaining(t0, t0 - day, 16)) // clock before first launch
    }

    @Test fun closedChannelNeverLocks() {
        val s = LicenseLogic.state(ReleaseChannel.CLOSED, debug = false, firstLaunchMs = t0, nowMs = t0 + 2 * day, purchased = false)
        assertEquals("closed", s.status); assertEquals(14, s.daysLeft); assertEquals(16, s.periodDays); assertFalse(s.locked)
        val ended = LicenseLogic.state(ReleaseChannel.CLOSED, false, t0, t0 + 40 * day, false)
        assertEquals("closed-ended", ended.status); assertEquals(0, ended.daysLeft); assertFalse(ended.locked)
    }

    @Test fun productionTrialThenLockUnlessPurchasedOrDebug() {
        val trial = LicenseLogic.state(ReleaseChannel.PRODUCTION, false, t0, t0 + day / 2, false)
        assertEquals("trial", trial.status); assertEquals(3, trial.daysLeft); assertFalse(trial.locked)
        val expired = LicenseLogic.state(ReleaseChannel.PRODUCTION, false, t0, t0 + 3 * day, false)
        assertEquals("expired", expired.status); assertTrue(expired.locked)
        assertFalse(LicenseLogic.state(ReleaseChannel.PRODUCTION, true, t0, t0 + 9 * day, false).locked)
        val bought = LicenseLogic.state(ReleaseChannel.PRODUCTION, false, t0, t0 + 9 * day, true)
        assertEquals("purchased", bought.status); assertFalse(bought.locked)
    }

    @Test fun billingStatusMapping() {
        assertEquals(BillingStatus.CONNECTING, LicenseLogic.statusForSetup(0))
        assertEquals(BillingStatus.UNAVAILABLE, LicenseLogic.statusForSetup(3))
        assertEquals(BillingStatus.UNAVAILABLE, LicenseLogic.statusForSetup(-2))
        assertEquals(BillingStatus.ERROR, LicenseLogic.statusForSetup(6))
        assertEquals(BillingStatus.READY, LicenseLogic.statusForProducts(0, true))
        assertEquals(BillingStatus.UNAVAILABLE, LicenseLogic.statusForProducts(0, false))
        assertEquals(BillingStatus.ERROR, LicenseLogic.statusForProducts(12, false))
    }

    @Test fun purchaseReduction() {
        val mine = PurchaseRecord(listOf(LicenseLogic.PRODUCT_ID), LicenseLogic.STATE_PURCHASED, acknowledged = false)
        val pending = PurchaseRecord(listOf(LicenseLogic.PRODUCT_ID), LicenseLogic.STATE_PENDING, false)
        val other = PurchaseRecord(listOf("something_else"), LicenseLogic.STATE_PURCHASED, false)
        assertTrue(LicenseLogic.isPurchased(listOf(mine)))
        assertFalse(LicenseLogic.isPurchased(listOf(other, pending)))
        assertTrue(LicenseLogic.isPending(listOf(pending)))
        assertFalse(LicenseLogic.isPending(listOf(pending, mine)))
        assertTrue(LicenseLogic.needsAcknowledge(mine))
        assertFalse(LicenseLogic.needsAcknowledge(mine.copy(acknowledged = true)))
        assertFalse(LicenseLogic.needsAcknowledge(pending))
        assertFalse(LicenseLogic.needsAcknowledge(other))
    }

    @Test fun jsonCarriesEverythingThePageNeeds() {
        val state = LicenseLogic.state(ReleaseChannel.PRODUCTION, false, t0, t0, false)
        val o = JSONObject(LicenseLogic.json(ReleaseChannel.PRODUCTION, false, state, BillingSnapshot(BillingStatus.READY, "R$ 7,99")))
        assertEquals("production", o.getString("channel"))
        assertEquals("trial", o.getString("status"))
        assertEquals(3, o.getInt("daysLeft"))
        assertFalse(o.getBoolean("locked"))
        assertEquals("ready", o.getJSONObject("billing").getString("status"))
        assertEquals("R$ 7,99", o.getJSONObject("billing").getString("price"))
        val noPrice = JSONObject(LicenseLogic.json(ReleaseChannel.CLOSED, true, state, BillingSnapshot()))
        assertFalse(noPrice.getJSONObject("billing").has("price"))
    }

    @Test fun mergeTakesTheEarlierFirstLaunch() {
        assertEquals(500L, LicenseLogic.mergeFirstLaunch(1000L, 500L))
        assertEquals(1000L, LicenseLogic.mergeFirstLaunch(1000L, 2000L))
        assertEquals(1000L, LicenseLogic.mergeFirstLaunch(1000L, null))
        assertEquals(1000L, LicenseLogic.mergeFirstLaunch(1000L, 0L))
        assertEquals(700L, LicenseLogic.mergeFirstLaunch(0L, 700L))
    }

    @Test fun trialDeviceIdIsStableHexAndIgnoresDebugSuffix() {
        val a = LicenseLogic.trialDeviceId("abc123", "app.nexus.player")
        assertTrue(Regex("^[0-9a-f]{64}$").matches(a))
        assertEquals(a, LicenseLogic.trialDeviceId("abc123", "app.nexus.player.debug"))
        assertFalse(a == LicenseLogic.trialDeviceId("abc124", "app.nexus.player"))
    }

    @Test fun trialRequestAndResponse() {
        val o = JSONObject(LicenseLogic.trialRequestJson("f".repeat(64), ReleaseChannel.CLOSED))
        assertEquals("closed", o.getString("channel"))
        assertEquals("app.nexus.player", o.getString("app"))
        assertEquals(3, o.length())
        assertEquals(123L, LicenseLogic.parseFirstSeen("{\"firstSeen\":123,\"created\":false}"))
        assertEquals(null, LicenseLogic.parseFirstSeen("{\"error\":\"bad\"}"))
        assertEquals(null, LicenseLogic.parseFirstSeen("nope"))
        assertEquals(null, LicenseLogic.parseFirstSeen(null))
    }

    @Test fun trialEndpointNeedsHttps() {
        assertEquals(null, LicenseLogic.trialEndpoint(""))
        assertEquals(null, LicenseLogic.trialEndpoint("http://x.dev"))
        assertEquals("https://x.dev/v1/first-seen", LicenseLogic.trialEndpoint("https://x.dev/"))
    }
}
