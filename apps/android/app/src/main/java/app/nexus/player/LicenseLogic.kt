package app.nexus.player

import org.json.JSONObject

/** Release channel baked into BuildConfig.NEXUS_CHANNEL (Gradle property `nexusChannel`). */
enum class ReleaseChannel(val id: String) {
    CLOSED("closed"),
    PRODUCTION("production");

    companion object {
        /** Unknown values fall back to CLOSED, which never locks anything. */
        fun parse(value: String?): ReleaseChannel = entries.firstOrNull { it.id == value } ?: CLOSED
    }
}

/** Where Play Billing stands. UNAVAILABLE: no Play Billing (sideloaded build, no Play Store, product not published). */
enum class BillingStatus(val id: String) { IDLE("idle"), CONNECTING("connecting"), UNAVAILABLE("unavailable"), READY("ready"), ERROR("error") }

/** What BillingManager knows right now. `price` is Play's formatted price (e.g. "R$ 7,99"), null until loaded. */
data class BillingSnapshot(
    val status: BillingStatus = BillingStatus.IDLE,
    val price: String? = null,
    val purchased: Boolean = false,
    val pending: Boolean = false,
)

/**
 * One Play purchase, reduced to what the licence needs (keeps the logic free of Android types).
 * [json] / [signature] are Purchase.originalJson / Purchase.signature (checked when a licence key is set).
 */
data class PurchaseRecord(
    val products: List<String>,
    val state: Int,
    val acknowledged: Boolean,
    val packageName: String = "",
    val json: String = "",
    val signature: String = "",
)

/** The trial worker's answer: the device's first-seen time and the server clock at that moment (null on old workers). */
data class TrialReply(val firstSeen: Long, val serverNow: Long?)

/**
 * Clock evidence kept between runs, so turning the device clock back does not extend the trial.
 * [highWaterMs]: the latest trusted time ever seen. [serverNowMs] + [serverElapsedMs] + [serverBoot]: the worker's
 * clock and SystemClock.elapsedRealtime() at the same moment, valid only within that boot (Settings.Global.BOOT_COUNT).
 */
data class ClockAnchor(val highWaterMs: Long = 0L, val serverNowMs: Long = 0L, val serverElapsedMs: Long = 0L, val serverBoot: Int = -1)

/** The licence as the page sees it. */
data class LicenseState(val status: String, val daysLeft: Int, val periodDays: Int, val locked: Boolean)

/**
 * Pure licence rules (JVM unit tests: LicenseLogicTest). Android calls live in LicenseStore / BillingManager.
 *
 * - closed channel: a 16-day closed test counted from the first launch; never locks.
 * - production: a 3-day free trial from the first launch, then the one-time product `nexus_lifetime`.
 *   Expired and not purchased locks the app, except in debug builds (they never lock).
 */
object LicenseLogic {
    const val PRODUCT_ID = "nexus_lifetime"
    const val CLOSED_TEST_DAYS = 16
    const val TRIAL_DAYS = 3
    const val DAY_MS = 86_400_000L

    // Mirrors of com.android.billingclient.api constants (kept here so the rules are testable on the JVM).
    const val RESPONSE_OK = 0
    const val RESPONSE_SERVICE_UNAVAILABLE = 2
    const val RESPONSE_BILLING_UNAVAILABLE = 3
    const val RESPONSE_ITEM_UNAVAILABLE = 4
    const val RESPONSE_FEATURE_NOT_SUPPORTED = -2
    const val STATE_PURCHASED = 1
    const val STATE_PENDING = 2

    fun periodDays(channel: ReleaseChannel): Int = if (channel == ReleaseChannel.CLOSED) CLOSED_TEST_DAYS else TRIAL_DAYS

    /**
     * The stored first launch, or `now` when none was stored yet. A stored time later than `now` (clock moved
     * back) is kept, so turning the clock back never restarts the period.
     */
    fun firstLaunch(stored: Long, now: Long): Long = if (stored > 0) stored else now

    /**
     * Effective first launch after asking the trial server: the earlier of the local and server times, so a
     * reinstall (fresh local value) picks up the original first launch. A missing/invalid server value keeps local.
     */
    fun mergeFirstLaunch(local: Long, server: Long?): Long = when {
        server == null || server <= 0L -> local
        local <= 0L -> server
        else -> minOf(local, server)
    }

    /** Anonymous trial-server device id: SHA-256 hex of ANDROID_ID, the package (without `.debug`) and a version salt. */
    fun trialDeviceId(androidId: String, packageName: String): String {
        val input = "$androidId:${packageName.removeSuffix(".debug")}:nexus-trial-v1"
        return java.security.MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { String.format(java.util.Locale.ROOT, "%02x", it) }
    }

    /** POST body for the trial worker (services/trial-worker). */
    fun trialRequestJson(device: String, channel: ReleaseChannel): String =
        JSONObject().put("device", device).put("app", "app.nexus.player").put("channel", channel.id).toString()

    /** `firstSeen` from the worker's answer, or null when the answer is unusable. */
    /** firstSeen plus the worker's `now` (used as a trusted clock). Null when the body is invalid. */
    fun parseTrialReply(body: String?): TrialReply? = runCatching {
        val o = JSONObject(body ?: return null)
        val first = o.optLong("firstSeen", 0L).takeIf { it > 0L } ?: return null
        TrialReply(first, o.optLong("now", 0L).takeIf { it > 0L })
    }.getOrNull()

    /** Milliseconds the page shows "A verificar licença…" on a fresh install while the trial server answers. */
    const val FIRST_SYNC_WAIT_MS = 5_000L
    /** Wall clock more than this behind the high-water mark counts as a rollback. */
    const val ROLLBACK_TOLERANCE_MS = 10 * 60_000L

    /**
     * The time the licence uses. Within the boot where the worker answered, the worker's clock advanced by
     * elapsedRealtime (immune to clock changes). Otherwise the device clock, but never earlier than the latest
     * time already seen, so moving the clock back cannot give days back.
     */
    fun trustedNow(wallMs: Long, elapsedMs: Long, boot: Int, anchor: ClockAnchor): Long {
        if (anchor.serverNowMs > 0L && boot >= 0 && boot == anchor.serverBoot && elapsedMs >= anchor.serverElapsedMs) {
            return anchor.serverNowMs + (elapsedMs - anchor.serverElapsedMs)
        }
        return maxOf(wallMs, anchor.highWaterMs)
    }

    /** True when the device clock is clearly behind a time already seen (diagnostics; the licence already ignores it). */
    fun clockRolledBack(wallMs: Long, anchor: ClockAnchor): Boolean = anchor.highWaterMs - wallMs > ROLLBACK_TOLERANCE_MS

    /**
     * Fresh install in the production channel with a trial server configured: hold the decision ("checking",
     * locked in release builds) until the server answered or [FIRST_SYNC_WAIT_MS] passed, so a reinstall never
     * flashes a new trial. After the wait (offline) the local trial is provisional; the server wins once online.
     */
    fun waitingForServer(channel: ReleaseChannel, serverConfigured: Boolean, freshInstall: Boolean, serverConfirmed: Boolean, waitedMs: Long): Boolean =
        channel == ReleaseChannel.PRODUCTION && serverConfigured && freshInstall && !serverConfirmed && waitedMs in 0 until FIRST_SYNC_WAIT_MS

    fun parseFirstSeen(body: String?): Long? = runCatching {
        JSONObject(body ?: return null).optLong("firstSeen", 0L).takeIf { it > 0L }
    }.getOrNull()

    /** The worker's endpoint, or null when the feature is off (empty base URL) or the URL is not https. */
    fun trialEndpoint(baseUrl: String): String? {
        val base = baseUrl.trim().trimEnd('/')
        return if (base.startsWith("https://")) "$base/v1/first-seen" else null
    }

    /** Whole days left (rounded up), 0 once the period is over. A clock before the first launch counts as day one. */
    fun daysRemaining(firstLaunchMs: Long, nowMs: Long, days: Int): Int {
        val elapsed = (nowMs - firstLaunchMs).coerceAtLeast(0)
        val left = days * DAY_MS - elapsed
        return if (left <= 0) 0 else ((left + DAY_MS - 1) / DAY_MS).toInt()
    }

    /**
     * [expiredSticky]: the trial was already seen expired on this install (kept even if the clock goes back).
     * [checking]: see [waitingForServer]. [debug] is BuildConfig.DEBUG, a compile-time constant: nothing at run
     * time (intent, bridge call, setting) can make a release build behave like a debug one.
     */
    fun state(
        channel: ReleaseChannel,
        debug: Boolean,
        firstLaunchMs: Long,
        nowMs: Long,
        purchased: Boolean,
        expiredSticky: Boolean = false,
        checking: Boolean = false,
    ): LicenseState {
        val period = periodDays(channel)
        val left = daysRemaining(firstLaunchMs, nowMs, period)
        return when {
            channel == ReleaseChannel.CLOSED -> LicenseState(if (left > 0) "closed" else "closed-ended", left, period, locked = false)
            purchased -> LicenseState("purchased", 0, period, locked = false)
            expiredSticky -> LicenseState("expired", 0, period, locked = !debug)
            checking -> LicenseState("checking", 0, period, locked = !debug)
            left > 0 -> LicenseState("trial", left, period, locked = false)
            else -> LicenseState("expired", 0, period, locked = !debug)
        }
    }

    /** Status after BillingClient.startConnection: CONNECTING means "connected, now query the product". */
    fun statusForSetup(responseCode: Int): BillingStatus = when (responseCode) {
        RESPONSE_OK -> BillingStatus.CONNECTING
        RESPONSE_BILLING_UNAVAILABLE, RESPONSE_FEATURE_NOT_SUPPORTED, RESPONSE_SERVICE_UNAVAILABLE -> BillingStatus.UNAVAILABLE
        else -> BillingStatus.ERROR
    }

    /** Status after queryProductDetails: a missing product (not published to this build's track) is UNAVAILABLE. */
    fun statusForProducts(responseCode: Int, found: Boolean): BillingStatus = when {
        responseCode == RESPONSE_OK && found -> BillingStatus.READY
        responseCode == RESPONSE_OK || responseCode == RESPONSE_ITEM_UNAVAILABLE ||
            responseCode == RESPONSE_BILLING_UNAVAILABLE || responseCode == RESPONSE_FEATURE_NOT_SUPPORTED -> BillingStatus.UNAVAILABLE
        else -> BillingStatus.ERROR
    }

    private fun ours(p: PurchaseRecord) = PRODUCT_ID in p.products

    /**
     * A purchase that may unlock the app: our product, PURCHASED (never PENDING), for this package, and — when a
     * Play licence key is built in — with a valid signature over its JSON. [verify] gets (json, signature).
     */
    fun accepted(p: PurchaseRecord, expectedPackage: String, verify: (String, String) -> Boolean): Boolean =
        ours(p) && p.state == STATE_PURCHASED && p.packageName == expectedPackage && verify(p.json, p.signature)

    fun isPurchased(purchases: List<PurchaseRecord>): Boolean = purchases.any { ours(it) && it.state == STATE_PURCHASED }

    fun isPending(purchases: List<PurchaseRecord>): Boolean = !isPurchased(purchases) && purchases.any { ours(it) && it.state == STATE_PENDING }

    /** Completed purchases of our product that still need acknowledging (Play refunds them after 3 days otherwise). */
    fun needsAcknowledge(p: PurchaseRecord): Boolean = ours(p) && p.state == STATE_PURCHASED && !p.acknowledged

    /** JSON for NexusBridge.licenseInfo() and window.__nexusLicense (see apps/mobile/src/state/license.ts). */
    fun json(channel: ReleaseChannel, debug: Boolean, state: LicenseState, billing: BillingSnapshot): String =
        JSONObject()
            .put("channel", channel.id)
            .put("debug", debug)
            .put("status", state.status)
            .put("daysLeft", state.daysLeft)
            .put("periodDays", state.periodDays)
            .put("locked", state.locked)
            .put("billing", JSONObject().put("status", billing.status.id).put("pending", billing.pending).apply { billing.price?.let { put("price", it) } })
            .toString()
}
