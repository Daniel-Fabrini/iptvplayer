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

    // --- hardening: reinstall, offline, clock rollback, sticky expiry, purchase checks -----------------

    private val prod = ReleaseChannel.PRODUCTION

    @Test fun reinstallAfterTrialShowsPaywallNotANewTrial() {
        val now = t0 + 5 * day
        val local = LicenseLogic.firstLaunch(0, now)
        assertTrue(LicenseLogic.waitingForServer(prod, serverConfigured = true, freshInstall = true, serverConfirmed = false, waitedMs = 100))
        val checking = LicenseLogic.state(prod, debug = false, firstLaunchMs = local, nowMs = now, purchased = false, checking = true)
        assertEquals("checking", checking.status); assertTrue(checking.locked)
        val reply = LicenseLogic.parseTrialReply("{\"firstSeen\":$t0,\"created\":false,\"now\":$now}")!!
        val merged = LicenseLogic.mergeFirstLaunch(local, reply.firstSeen)
        val s = LicenseLogic.state(prod, false, merged, now, purchased = false)
        assertEquals("expired", s.status); assertTrue(s.locked)
    }

    @Test fun freshInstallWaitIsBoundedAndOnlyInProduction() {
        assertFalse(LicenseLogic.waitingForServer(prod, true, true, false, LicenseLogic.FIRST_SYNC_WAIT_MS))
        assertFalse(LicenseLogic.waitingForServer(prod, true, true, serverConfirmed = true, waitedMs = 0))
        assertFalse(LicenseLogic.waitingForServer(prod, true, freshInstall = false, serverConfirmed = false, waitedMs = 0))
        assertFalse(LicenseLogic.waitingForServer(prod, serverConfigured = false, freshInstall = true, serverConfirmed = false, waitedMs = 0))
        assertFalse(LicenseLogic.waitingForServer(ReleaseChannel.CLOSED, true, true, false, 0))
        assertFalse(LicenseLogic.state(prod, debug = true, firstLaunchMs = t0, nowMs = t0, purchased = false, checking = true).locked)
    }

    @Test fun offlineFreshInstallIsProvisionalThenServerWins() {
        val provisional = LicenseLogic.state(prod, false, t0, t0 + 1, false)
        assertEquals("trial", provisional.status); assertEquals(3, provisional.daysLeft)
        val merged = LicenseLogic.mergeFirstLaunch(t0, t0 - 10 * day)
        assertTrue(LicenseLogic.state(prod, false, merged, t0 + day, false).locked)
        assertEquals(t0, LicenseLogic.mergeFirstLaunch(t0, t0 + 2 * day))
    }

    @Test fun clockRollbackDoesNotExtendTheTrial() {
        val anchor = ClockAnchor(highWaterMs = t0 + 4 * day)
        val now = LicenseLogic.trustedNow(wallMs = t0, elapsedMs = 1_000, boot = 3, anchor = anchor)
        assertEquals(t0 + 4 * day, now)
        assertTrue(LicenseLogic.clockRolledBack(t0, anchor))
        assertFalse(LicenseLogic.clockRolledBack(t0 + 4 * day - 1_000, anchor))
        assertTrue(LicenseLogic.state(prod, false, t0, now, false).locked)
    }

    @Test fun serverClockWinsWithinTheSameBoot() {
        val anchor = ClockAnchor(highWaterMs = t0, serverNowMs = t0 + 5 * day, serverElapsedMs = 10_000, serverBoot = 7)
        assertEquals(t0 + 5 * day + 50_000, LicenseLogic.trustedNow(t0 - 7 * day, 60_000, 7, anchor))
        assertEquals(t0 + day, LicenseLogic.trustedNow(t0 + day, 5_000, 8, anchor))
        assertEquals(t0, LicenseLogic.trustedNow(t0 - day, 5_000, 8, anchor))
        assertEquals(t0, LicenseLogic.trustedNow(t0 - day, 60_000, -1, anchor.copy(serverBoot = -1)))
    }

    @Test fun parsesTheWorkerReplyWithAndWithoutNow() {
        assertEquals(TrialReply(t0, t0 + 9), LicenseLogic.parseTrialReply("{\"firstSeen\":$t0,\"created\":true,\"now\":${t0 + 9}}"))
        assertEquals(TrialReply(t0, null), LicenseLogic.parseTrialReply("{\"firstSeen\":$t0}"))
        assertEquals(null, LicenseLogic.parseTrialReply("{\"error\":\"bad_request\"}"))
        assertEquals(null, LicenseLogic.parseTrialReply("<html>"))
    }

    @Test fun stickyExpiryStaysLockedUntilPurchased() {
        val s = LicenseLogic.state(prod, false, t0, t0, purchased = false, expiredSticky = true)
        assertEquals("expired", s.status); assertTrue(s.locked)
        assertFalse(LicenseLogic.state(prod, false, t0, t0, purchased = true, expiredSticky = true).locked)
        assertFalse(LicenseLogic.state(prod, debug = true, firstLaunchMs = t0, nowMs = t0, purchased = false, expiredSticky = true).locked)
        assertFalse(LicenseLogic.state(ReleaseChannel.CLOSED, false, t0, t0, false, expiredSticky = true).locked)
    }

    @Test fun onlyValidPurchasesUnlock() {
        val pkg = "app.nexus.player"
        val ok = PurchaseRecord(listOf(LicenseLogic.PRODUCT_ID), LicenseLogic.STATE_PURCHASED, true, pkg, "{}", "sig")
        val yes: (String, String) -> Boolean = { _, _ -> true }
        assertTrue(LicenseLogic.accepted(ok, pkg, yes))
        assertFalse(LicenseLogic.accepted(ok.copy(state = LicenseLogic.STATE_PENDING), pkg, yes))
        assertFalse(LicenseLogic.accepted(ok.copy(products = listOf("other")), pkg, yes))
        assertFalse(LicenseLogic.accepted(ok.copy(packageName = "com.evil.clone"), pkg, yes))
        assertFalse(LicenseLogic.accepted(ok, pkg) { _, _ -> false })
    }
}
