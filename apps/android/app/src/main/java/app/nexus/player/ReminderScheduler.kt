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
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray

/**
 * Programme reminders on Android: stores the alarm list handed over by the web app (NexusBridge
 * .remindersSchedule), schedules one AlarmManager alarm per reminder (exact when the system allows
 * it, otherwise inexact) and posts the notification when an alarm fires. Pure rules: ReminderLogic.
 */
object ReminderScheduler {
    private const val FILE = "nexus.reminders"
    private const val KEY_ALARMS = "alarms"
    private const val KEY_POSTED = "posted"
    private const val KEY_ASKED = "notificationsAsked"
    const val CHANNEL_ID = "reminders"
    const val ACTION_FIRE = "app.nexus.player.REMINDER_FIRE"
    const val EXTRA_ID = "reminderId"

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun stored(context: Context): List<ReminderAlarm> =
        runCatching { ReminderLogic.parse(prefs(context).getString(KEY_ALARMS, null) ?: "[]") }.getOrDefault(emptyList())

    /** Replaces every scheduled reminder with [alarms]. */
    @Synchronized
    fun replaceAll(context: Context, alarms: List<ReminderAlarm>) {
        val app = context.applicationContext
        val am = app.getSystemService(AlarmManager::class.java) ?: return
        for (old in stored(app)) existing(app, old.id)?.let { am.cancel(it); it.cancel() }
        prefs(app).edit().putString(KEY_ALARMS, ReminderLogic.toJson(alarms)).apply()
        val now = System.currentTimeMillis()
        for (a in ReminderLogic.pending(alarms, now)) set(app, am, a, now)
    }

    /** After a reboot, an app update or a change of the exact-alarm permission. */
    fun rescheduleStored(context: Context) = replaceAll(context, stored(context))

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(AlarmManager::class.java) ?: return false
        return am.canScheduleExactAlarms()
    }

    private fun intent(context: Context, id: String) = Intent(context, ReminderReceiver::class.java)
        .setAction(ACTION_FIRE)
        // The data makes each reminder's PendingIntent distinct even if two ids share a request code.
        .setData(Uri.parse("nexus-reminder://alarm/${ReminderLogic.notificationId(id)}"))
        .putExtra(EXTRA_ID, id)

    private fun existing(context: Context, id: String): PendingIntent? = PendingIntent.getBroadcast(
        context, ReminderLogic.notificationId(id), intent(context, id), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun set(context: Context, am: AlarmManager, a: ReminderAlarm, now: Long) {
        val pi = PendingIntent.getBroadcast(
            context, ReminderLogic.notificationId(a.id), intent(context, a.id), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val at = maxOf(a.at, now + 1_000)
        try {
            if (canScheduleExact(context)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        } catch (_: SecurityException) {
            // Exact alarms revoked between the check and the call: fall back to an inexact alarm.
            runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) }
        }
    }

    // --- notifications ---

    fun notificationsAsked(context: Context): Boolean = prefs(context).getBoolean(KEY_ASKED, false)
    fun setNotificationsAsked(context: Context) = prefs(context).edit().putBoolean(KEY_ASKED, true).apply()

    /** "granted", "denied" or "default" (Android 13+, not asked yet). */
    fun notificationStatus(context: Context): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return if (notificationsAsked(context)) "denied" else "default"
        return if (NotificationManagerCompat.from(context).areNotificationsEnabled()) "granted" else "denied"
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        // Re-created every time so its name follows the app language.
        val channel = NotificationChannel(CHANNEL_ID, context.getString(R.string.reminders_channel), NotificationManager.IMPORTANCE_HIGH)
        channel.description = context.getString(R.string.reminders_channel_description)
        nm.createNotificationChannel(channel)
    }

    private fun posted(context: Context): List<String> = runCatching {
        val arr = JSONArray(prefs(context).getString(KEY_POSTED, null) ?: "[]")
        (0 until arr.length()).map { arr.getString(it) }
    }.getOrDefault(emptyList())

    /**
     * Posts the notification for reminder [id] if it is still scheduled, not yet posted and not over.
     * The POST_NOTIFICATIONS permission is checked explicitly below (Android 13+) and SecurityException is caught.
     */
    @SuppressLint("MissingPermission")
    fun fire(context: Context, id: String) {
        val app = context.applicationContext
        val alarm = stored(app).firstOrNull { it.id == id } ?: return
        val now = System.currentTimeMillis()
        val posted = posted(app)
        if (!ReminderLogic.shouldPost(alarm, posted, now)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val ctx = PlayerSettingsStore.localized(app)
        ensureChannel(ctx)
        val open = Intent(app, MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_ROUTE, ReminderLogic.routeFor(alarm.channelKey))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notificationId = ReminderLogic.notificationId(alarm.id)
        val content = PendingIntent.getActivity(app, notificationId, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val time = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(alarm.start))
        val title = ctx.getString(if (alarm.start <= now) R.string.reminder_title_now else R.string.reminder_title_soon, alarm.title)
        val notification = NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_nx_guide)
            .setContentTitle(title)
            .setContentText(ctx.getString(R.string.reminder_body, alarm.channelName, time))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(content)
            .setTimeoutAfter(maxOf(60_000L, alarm.stop - now))
            .build()
        try {
            NotificationManagerCompat.from(app).notify(notificationId, notification)
            prefs(app).edit().putString(KEY_POSTED, JSONArray(ReminderLogic.remember(posted, alarm.id)).toString()).apply()
        } catch (_: SecurityException) {
            // Permission revoked: nothing to show.
        }
    }
}

/** Fires one reminder (explicit intents from our own alarms only: not exported). */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ReminderScheduler.ACTION_FIRE) return
        val id = intent.getStringExtra(ReminderScheduler.EXTRA_ID) ?: return
        ReminderScheduler.fire(context, id)
    }
}

/** Alarms do not survive a reboot or an app update: schedule the stored reminders again. */
class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED,
            -> ReminderScheduler.rescheduleStored(context)
        }
    }
}
