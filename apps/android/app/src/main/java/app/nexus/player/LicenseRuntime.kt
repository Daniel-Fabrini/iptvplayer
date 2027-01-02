package app.nexus.player

import android.content.Context
import android.os.SystemClock
import android.provider.Settings

/**
 * The licence decision, made natively and shared by every screen of the process: MainActivity (the page only
 * displays it), NexusBridge.play/previewStart and PlayerActivity (both refuse playback while locked), so
 * patching the web layer or its storage cannot unlock playback. Rules live in LicenseLogic (JVM tests).
 */
object LicenseRuntime {
    val channel: ReleaseChannel = ReleaseChannel.parse(BuildConfig.NEXUS_CHANNEL)
    private val serverConfigured = LicenseLogic.trialEndpoint(BuildConfig.NEXUS_TRIAL_URL) != null

    @Volatile private var initialized = false
    @Volatile private var firstLaunch = 0L
    /** True when this process created the first launch (no stored value): a fresh install or cleared data. */
    @Volatile private var freshInstall = false
    @Volatile private var startElapsed = 0L

    private fun bootCount(context: Context): Int =
        runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1) }.getOrDefault(-1)

    @Synchronized
    fun init(context: Context) {
        if (initialized) return
        val app = context.applicationContext
        startElapsed = SystemClock.elapsedRealtime()
        freshInstall = LicenseStore.storedFirstLaunch(app) <= 0L
        firstLaunch = LicenseStore.firstLaunch(app, now(app))
        initialized = true
    }

    /** See LicenseLogic.trustedNow. Also raises the stored high-water mark. */
    fun now(context: Context): Long {
        val t = LicenseLogic.trustedNow(System.currentTimeMillis(), SystemClock.elapsedRealtime(), bootCount(context), LicenseStore.anchor(context))
        LicenseStore.raiseHighWater(context, t)
        return t
    }

    fun firstLaunch(): Long = firstLaunch

    /** Milliseconds left of the fresh-install wait (0 when not waiting). */
    fun waitRemainingMs(context: Context): Long {
        val waited = SystemClock.elapsedRealtime() - startElapsed
        return if (waiting(context, waited)) LicenseLogic.FIRST_SYNC_WAIT_MS - waited else 0L
    }

    private fun waiting(context: Context, waited: Long) =
        LicenseLogic.waitingForServer(channel, serverConfigured, freshInstall, LicenseStore.serverConfirmed(context), waited)

    /** The current state; persists the sticky "expired" flag the first time the trial is seen over. */
    fun state(context: Context, purchased: Boolean): LicenseState {
        init(context)
        val app = context.applicationContext
        val waited = SystemClock.elapsedRealtime() - startElapsed
        val s = LicenseLogic.state(channel, BuildConfig.DEBUG, firstLaunch, now(app), purchased, LicenseStore.expired(app), waiting(app, waited))
        if (s.status == "expired" && channel == ReleaseChannel.PRODUCTION) LicenseStore.setExpired(app)
        return s
    }

    /** True while playback must be refused (last known Play verdict for the purchase). */
    fun locked(context: Context): Boolean = state(context, LicenseStore.purchased(context.applicationContext)).locked

    /** The trial server answered: the earlier first launch wins and the server clock becomes the trusted clock. */
    fun applyServer(context: Context, reply: TrialReply, elapsedAtReply: Long) {
        val app = context.applicationContext
        val merged = LicenseLogic.mergeFirstLaunch(firstLaunch, reply.firstSeen)
        LicenseStore.applyServer(app, merged, reply.serverNow, elapsedAtReply, bootCount(app))
        firstLaunch = merged
    }

    /** Whether to ask the trial server again (it is cheap and idempotent; every start, and on resume until confirmed). */
    fun needsSync(context: Context): Boolean = serverConfigured && channel == ReleaseChannel.PRODUCTION && !LicenseStore.serverConfirmed(context)
}
