package app.nexus.player

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicReference

/**
 * Matchday state on the device (SharedPreferences, not secret): the last schedule the page sent, the
 * request codes of the alarms currently set, whether notification permission was ever requested, the
 * keys already posted (de-duplication) and the notices waiting for the page (window.__nexusMatchday).
 */
@SuppressLint("UseKtx") // explicit commit(): alarms and the queue must survive an immediate process death
object MatchdayStore {
    private const val FILE = "nexus.matchday"
    private const val KEY_SCHEDULE = "schedule"
    private const val KEY_CODES = "codes"
    private const val KEY_ASKED = "notificationsAsked"
    private const val KEY_POSTED = "posted"
    private const val KEY_EVENTS = "events"
    private const val MAX_EVENTS = 50

    /** Called (from any thread) after a notice is queued, so a visible MainActivity can deliver it at once. */
    @Volatile var listener: Runnable? = null

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun schedule(context: Context): MatchdaySchedule? = MatchdayLogic.parseSchedule(prefs(context).getString(KEY_SCHEDULE, null), null)

    fun saveSchedule(context: Context, schedule: MatchdaySchedule) {
        prefs(context).edit().putString(KEY_SCHEDULE, MatchdayLogic.toJson(schedule)).commit()
    }

    fun codes(context: Context): Set<Int> =
        prefs(context).getString(KEY_CODES, null)?.split(',')?.mapNotNull { it.toIntOrNull() }?.toSet() ?: emptySet()

    fun saveCodes(context: Context, codes: Set<Int>) {
        prefs(context).edit().putString(KEY_CODES, codes.joinToString(",")).commit()
    }

    fun notificationsAsked(context: Context): Boolean = prefs(context).getBoolean(KEY_ASKED, false)

    fun setNotificationsAsked(context: Context) {
        prefs(context).edit().putBoolean(KEY_ASKED, true).apply()
    }

    /** Records [key] as posted. False when it was posted before (the caller then skips it). */
    @Synchronized
    fun markPosted(context: Context, key: String): Boolean {
        val p = prefs(context)
        val keys = p.getString(KEY_POSTED, null)?.let { s -> runCatching { JSONArray(s) }.getOrNull() }
            ?.let { arr -> (0 until arr.length()).map { arr.optString(it) } } ?: emptyList()
        if (key in keys) return false
        p.edit().putString(KEY_POSTED, JSONArray(MatchdayLogic.rememberKey(keys, key)).toString()).commit()
        return true
    }

    @Synchronized
    fun queueEvent(context: Context, event: JSONObject) {
        val p = prefs(context)
        val list = PlayerEvents.parse(p.getString(KEY_EVENTS, null)).filterNot { it.optString("key") == event.optString("key") } + event
        p.edit().putString(KEY_EVENTS, JSONArray(list.takeLast(MAX_EVENTS)).toString()).commit()
    }

    @Synchronized
    fun takeEvents(context: Context): List<JSONObject> {
        val p = prefs(context)
        val events = PlayerEvents.parse(p.getString(KEY_EVENTS, null))
        if (events.isNotEmpty()) p.edit().remove(KEY_EVENTS).commit()
        return events
    }
}

/**
 * One AlarmManager alarm per future reminder. Exact (setExactAndAllowWhileIdle) when the system allows
 * it, otherwise inexact (setAndAllowWhileIdle, possibly a few minutes late). RTC_WAKEUP times are
 * absolute, so time-zone changes need no rescheduling; reboots do (MatchdayBootReceiver).
 */
object MatchdayAlarms {
    const val ACTION_ALARM = "app.nexus.player.action.MATCHDAY_ALARM"
    const val EXTRA_MATCH = "matchId"
    const val EXTRA_OFFSET = "offset"

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(AlarmManager::class.java) ?: return false
        return am.canScheduleExactAlarms()
    }

    /** Replaces every alarm with those of [schedule] and stores it (also used after boot with the stored one). */
    @Synchronized
    fun replace(context: Context, schedule: MatchdaySchedule) {
        val old = MatchdayStore.codes(context) + (MatchdayStore.schedule(context)?.items ?: emptyList()).flatMap { codesOf(it) }
        old.forEach { cancel(context, it) }
        MatchdayStore.saveSchedule(context, schedule)
        val now = System.currentTimeMillis()
        val codes = HashSet<Int>()
        for (item in schedule.items) codes += set(context, item, now)
        MatchdayStore.saveCodes(context, codes)
    }

    fun rescheduleStored(context: Context) {
        MatchdayStore.schedule(context)?.let { replace(context, it) }
    }

    /** Replaces one match in the stored schedule (moved kick-off, or cancelled → no reminders) and re-arms its alarms. */
    @Synchronized
    fun updateMatch(context: Context, item: MatchdayItem) {
        val schedule = MatchdayStore.schedule(context) ?: return
        codesOf(item).forEach { cancel(context, it) }
        MatchdayStore.saveSchedule(context, schedule.copy(items = schedule.items.map { if (it.id == item.id) item else it }))
        val codes = MatchdayStore.codes(context) - codesOf(item).toSet() + set(context, item, System.currentTimeMillis())
        MatchdayStore.saveCodes(context, codes)
    }

    private fun codesOf(item: MatchdayItem) = MatchdayLogic.OFFSETS.map { MatchdayLogic.requestCode(item.id, it) }

    private fun set(context: Context, item: MatchdayItem, now: Long): List<Int> {
        val am = context.getSystemService(AlarmManager::class.java) ?: return emptyList()
        val exact = canScheduleExact(context)
        return MatchdayLogic.futureAlarms(item, now).mapNotNull { (offset, at) ->
            val code = MatchdayLogic.requestCode(item.id, offset)
            val intent = alarmIntent(context).putExtra(EXTRA_MATCH, item.id).putExtra(EXTRA_OFFSET, offset)
            val pi = PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            runCatching {
                // canScheduleExactAlarms() was checked; a SecurityException (permission revoked meanwhile) falls back to inexact.
                if (exact) {
                    try { am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) } catch (_: SecurityException) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) }
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                }
                code
            }.getOrNull()
        }
    }

    private fun cancel(context: Context, code: Int) {
        val pi = PendingIntent.getBroadcast(context, code, alarmIntent(context), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE) ?: return
        context.getSystemService(AlarmManager::class.java)?.cancel(pi)
        pi.cancel()
    }

    /** Explicit, non-exported receiver; extras are not part of PendingIntent identity, so cancel needs only the action. */
    private fun alarmIntent(context: Context) = Intent(context, MatchdayAlarmReceiver::class.java).setAction(ACTION_ALARM)
}

/** Builds and posts Matchday notifications; also answers notificationStatus(). */
object MatchdayNotifier {
    const val CHANNEL = "matchday"
    private const val FETCH_BUDGET_MS = 8_000L
    private const val MAX_BODY = 512 * 1024

    fun notificationStatus(context: Context): String {
        val enabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return if (enabled) "granted" else "denied"
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return when {
            granted && enabled -> "granted"
            !granted && !MatchdayStore.notificationsAsked(context) -> "default"
            else -> "denied"
        }
    }

    /** Runs on a background thread (MatchdayAlarmReceiver): re-reads the match, decides and posts. */
    fun handleAlarm(context: Context, matchId: String, offset: Int) {
        val schedule = MatchdayStore.schedule(context) ?: return
        val item = schedule.items.firstOrNull { it.id == matchId } ?: return
        if (offset !in item.reminders) return
        val decision = MatchdayLogic.decide(item, offset, fetchMatch(context, schedule, item)) ?: return
        when {
            decision.dropAlarms -> MatchdayAlarms.updateMatch(context, item.copy(reminders = emptyList()))
            decision.newStart != null -> MatchdayAlarms.updateMatch(context, item.copy(start = decision.newStart))
        }
        post(context, schedule, item, decision.notice)
    }

    /** GET …/matches/{providerId} through the token or the relay, within the alarm's time budget. Null on any failure. */
    private fun fetchMatch(context: Context, schedule: MatchdaySchedule, item: MatchdayItem): RemoteMatch? {
        val headers = if (schedule.relay == null) {
            val token = SecureStore(context).sportsToken() ?: return null
            mapOf("X-Auth-Token" to token, "Accept" to "application/json")
        } else {
            mapOf("Accept" to "application/json")
        }
        val url = MatchdayLogic.matchUrl(schedule, item.providerId)
        val result = AtomicReference<RemoteMatch?>(null)
        val worker = Thread {
            runCatching {
                val conn = NativeHttp.open(url, headers, connectTimeoutMs = 4_000, readTimeoutMs = 4_000)
                try {
                    if (conn.responseCode == 200) {
                        val bytes = conn.inputStream.use { input -> input.readNBytesCompat(MAX_BODY) }
                        result.set(MatchdayLogic.parseRemote(String(bytes, Charsets.UTF_8)))
                    }
                } finally {
                    conn.disconnect()
                }
            }
        }.apply { isDaemon = true; start() }
        worker.join(FETCH_BUDGET_MS)
        if (worker.isAlive) { worker.interrupt(); return null }
        return result.get()
    }

    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (out.size() < max) {
            val n = read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun post(context: Context, schedule: MatchdaySchedule, item: MatchdayItem, notice: MatchdayNotice) {
        if (!MatchdayStore.markPosted(context, notice.key)) return
        MatchdayStore.queueEvent(context, notice.toJson(System.currentTimeMillis()))
        MatchdayStore.listener?.run()
        show(context, schedule, item, notice)
    }

    @SuppressLint("MissingPermission") // checked just above notify(): areNotificationsEnabled + POST_NOTIFICATIONS on 13+
    private fun show(context: Context, schedule: MatchdaySchedule, item: MatchdayItem, notice: MatchdayNotice) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val local = PlayerSettingsStore.localized(context)
        ensureChannel(context, local)
        val title = when {
            item.home.isNotEmpty() && item.away.isNotEmpty() -> local.getString(R.string.matchday_vs, item.home, item.away)
            item.competition.isNotEmpty() -> item.competition
            else -> local.getString(R.string.matchday_match_fallback)
        }
        val text = when (notice.type) {
            MatchdayLogic.TYPE_STARTED -> local.getString(R.string.matchday_starting)
            MatchdayLogic.TYPE_POSTPONED -> local.getString(R.string.matchday_postponed)
            MatchdayLogic.TYPE_CANCELLED -> local.getString(R.string.matchday_cancelled)
            MatchdayLogic.TYPE_TIME_CHANGED -> local.getString(R.string.matchday_time_changed, formatTime(local, schedule.timeZone, notice.start))
            else -> local.getString(R.string.matchday_starts_in, notice.minutes)
        }
        // One notification slot per match + type: a repeat replaces instead of stacking.
        val id = "${notice.matchId}:${notice.type}".hashCode()
        val open = Intent(context, MainActivity::class.java)
            .setAction(MainActivity.ACTION_OPEN_MATCH)
            .putExtra(MainActivity.EXTRA_MATCH_ID, notice.matchId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val content = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_matchday)
            .setContentTitle(title)
            .setContentText(text)
            .setSubText(item.competition.ifEmpty { null })
            .setCategory(NotificationCompat.CATEGORY_EVENT)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(content)
            .build()
        try { manager.notify(id, notification) } catch (_: SecurityException) { /* permission revoked meanwhile */ }
    }

    private fun formatTime(local: Context, zone: String, ms: Long): String {
        val locale = local.resources.configuration.locales.get(0)
        return DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, locale)
            .apply { timeZone = TimeZone.getTimeZone(zone) }
            .format(Date(ms))
    }

    /** Creates (or renames, after a language change) the "Matchday" channel. */
    private fun ensureChannel(context: Context, local: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, local.getString(R.string.matchday_channel), NotificationManager.IMPORTANCE_HIGH),
        )
    }
}

/** Fired by AlarmManager (explicit intent, not exported). The check and posting run off the main thread. */
class MatchdayAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != MatchdayAlarms.ACTION_ALARM) return
        val matchId = intent.getStringExtra(MatchdayAlarms.EXTRA_MATCH)
        val offset = intent.getIntExtra(MatchdayAlarms.EXTRA_OFFSET, -1)
        if (!MatchdayLogic.isValidMatchId(matchId) || offset !in MatchdayLogic.OFFSETS) return
        val app = context.applicationContext
        val pending = goAsync()
        Thread {
            try {
                MatchdayNotifier.handleAlarm(app, matchId!!, offset)
            } catch (_: Exception) {
                // Never crash the process from an alarm; the page re-checks followed matches when opened.
            } finally {
                pending.finish()
            }
        }.start()
    }
}

/**
 * Alarms do not survive a reboot or an app update; re-arm them from the stored schedule. Exported only
 * because these are system broadcasts; any other action is ignored, and re-arming is idempotent.
 */
class MatchdayBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            ACTION_EXACT_ALARM_PERMISSION_CHANGED,
            -> runCatching { MatchdayAlarms.rescheduleStored(context.applicationContext) }
        }
    }

    private companion object {
        /** AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED (API 31): upgrade inexact alarms to exact. */
        const val ACTION_EXACT_ALARM_PERMISSION_CHANGED = "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED"
    }
}
