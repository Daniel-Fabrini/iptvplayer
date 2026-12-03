package app.nexus.player

import android.content.Intent
import android.webkit.JavascriptInterface

/**
 * JavaScript interface exposed as `window.NexusAndroid` (see apps/mobile/src/native/bridge.ts).
 * Only the bundled app can call it: MainActivity refuses to navigate to any other origin.
 * Kept deliberately small: version, play, setLocale, saveDocument (backups), the encrypted settings store
 * and Matchday (sports token, reminder schedule, notification and exact-alarm permissions). Every input is
 * size-limited and validated; malformed input returns false instead of throwing (except secureGet,
 * which fails closed on undecryptable values). Source downloads do not go through this interface:
 * see NativeHttp (streamed, same-origin fetch). Nothing here logs request contents.
 */
class NexusBridge(private val activity: MainActivity, private val secure: SecureStore = SecureStore(activity.applicationContext)) {
    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    /**
     * Opens the native player. The request (channel list with short guides and player settings) is
     * handed over through PlayRequestStore, not the Intent, so large lists stay under the Binder limit.
     * Returns false when nothing in the request is playable natively (e.g. rtmp://, udp://) or the JSON
     * is invalid / too large, so the page can say so.
     */
    @JavascriptInterface
    fun play(request: String?): Boolean {
        if (request == null || request.length > PlayRequest.MAX_CHARS) return false
        val parsed = runCatching { PlayRequest.parse(request) }.getOrNull() ?: return false
        // The request's language is a fallback for shells where setLocale was never called.
        parsed.locale?.let { if (PlayerSettingsStore.locale(activity) == null) PlayerSettingsStore.setLocale(activity, it) }
        val token = PlayRequestStore.put(activity.applicationContext, request)
        activity.runOnUiThread {
            activity.startActivity(Intent(activity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_TOKEN, token))
        }
        return true
    }

    /** The app language ("pt-PT", "pt-BR" or "en") for native screens. False for any other tag. */
    @JavascriptInterface
    fun setLocale(tag: String?): Boolean = tag != null && tag.length <= MAX_TAG && PlayerSettingsStore.setLocale(activity, tag)

    /**
     * Encrypted settings (see SecureStore). Returns null when absent. A value that exists but cannot be
     * decrypted surfaces in JavaScript as an exception, so the page fails closed instead of treating
     * the setting as never set.
     */
    @JavascriptInterface
    fun secureGet(key: String?): String? = if (key != null && SecureStore.isAllowedKey(key)) secure.get(key) else null

    /** True only once the value is stored and verified by reading it back. */
    @JavascriptInterface
    fun secureSet(key: String?, value: String?): Boolean =
        key != null && value != null && SecureStore.isAllowedKey(key) && value.length <= MAX_VALUE && secure.set(key, value)

    /**
     * Saves a backup file where the user chooses (system picker). Only JSON, bounded size, a plain
     * file name. The result comes back through window.__nexusSaveResult(ok, error).
     */
    @JavascriptInterface
    fun saveDocument(name: String?, mime: String?, text: String?): Boolean {
        if (name == null || text == null || mime != "application/json") return false
        if (text.length > MAX_DOCUMENT || !FILE_NAME.matches(name)) return false
        return activity.saveDocument(name, text)
    }

    @JavascriptInterface
    fun secureRemove(key: String?): Boolean = key != null && SecureStore.isAllowedKey(key) && secure.remove(key)

    /** Native side only (MainActivity's /__nexus/sports route): the token never crosses into JavaScript. */
    fun sportsToken(): String? = secure.sportsToken()

    /** Stores the football-data.org token (`[A-Za-z0-9]{1,128}`). It can be replaced or cleared, never read back. */
    @JavascriptInterface
    fun sportsKeySet(key: String?): Boolean = key != null && MatchdayLogic.SPORTS_KEY.matches(key) && secure.setSportsToken(key)

    @JavascriptInterface
    fun sportsKeyPresent(): Boolean = runCatching { secure.hasSportsToken() }.getOrDefault(false)

    @JavascriptInterface
    fun sportsKeyClear(): Boolean = runCatching { secure.clearSportsToken() }.getOrDefault(false)

    /**
     * Replaces every Matchday reminder (docs/matchday.md, "Schedule JSON"). False, with nothing changed, for
     * invalid JSON, an unknown reminder offset or more than 200 items. Past matches are ignored.
     */
    @JavascriptInterface
    fun matchdaySchedule(json: String?): Boolean {
        val schedule = MatchdayLogic.parseSchedule(json, System.currentTimeMillis()) ?: return false
        return runCatching { MatchdayAlarms.replace(activity.applicationContext, schedule) }.isSuccess
    }

    /** "granted", "denied" or "default" (Android 13+, never asked). */
    @JavascriptInterface
    fun notificationStatus(): String = runCatching { MatchdayNotifier.notificationStatus(activity) }.getOrDefault("denied")

    /** Result through window.__nexusNotifications(status). */
    @JavascriptInterface
    fun requestNotifications(): Boolean = runCatching { activity.requestNotifications() }.isSuccess

    @JavascriptInterface
    fun exactAlarms(): Boolean = runCatching { MatchdayAlarms.canScheduleExact(activity) }.getOrDefault(false)

    @JavascriptInterface
    fun openExactAlarmSettings(): Boolean = runCatching { activity.openExactAlarmSettings() }.getOrDefault(false)

    private companion object {
        const val MAX_VALUE = 256 * 1024
        const val MAX_TAG = 16
        const val MAX_DOCUMENT = 50 * 1024 * 1024
        val FILE_NAME = Regex("^[A-Za-z0-9._-]{1,80}\\.json$")
    }
}
