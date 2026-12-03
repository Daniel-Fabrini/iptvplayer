package app.nexus.player

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID

/**
 * Hands a play request from the bridge to PlayerActivity without putting it in the Intent (a request
 * with guide data can exceed the Binder transaction limit). The JSON is kept in memory and in a file in
 * cacheDir (for process death while the player is open); the Intent only carries a random token.
 */
object PlayRequestStore {
    private const val FILE = "nexus-play-request.json"
    private const val TOKEN_FILE = "nexus-play-request.token"
    private var memory: Pair<String, String>? = null

    @Synchronized
    fun put(context: Context, json: String): String {
        val token = UUID.randomUUID().toString()
        memory = token to json
        runCatching {
            File(context.cacheDir, FILE).writeText(json)
            File(context.cacheDir, TOKEN_FILE).writeText(token)
        }
        return token
    }

    /** The request for this token, from memory or (after process death) from the cache file. */
    @Synchronized
    fun get(context: Context, token: String?): String? {
        if (token.isNullOrBlank()) return null
        memory?.let { (t, json) -> if (t == token) return json }
        return runCatching {
            if (File(context.cacheDir, TOKEN_FILE).readText() == token) File(context.cacheDir, FILE).readText() else null
        }.getOrNull()
    }

    /** Forgets the request for this token (the player closed for good). A newer request is kept. */
    @Synchronized
    fun clear(context: Context, token: String?) {
        if (token.isNullOrBlank()) return
        if (memory?.first == token) memory = null
        runCatching {
            val tokenFile = File(context.cacheDir, TOKEN_FILE)
            if (tokenFile.readText() == token) { File(context.cacheDir, FILE).delete(); tokenFile.delete() }
        }
    }
}

/** Native player state that outlives a request: the app language chosen in the web UI, and the event queue. */
@SuppressLint("UseKtx")
object PlayerSettingsStore {
    private const val FILE = "nexus.player"
    private const val KEY_LOCALE = "locale"
    private const val KEY_EVENTS = "events"

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun locale(context: Context): String? = normalizeLocaleTag(prefs(context).getString(KEY_LOCALE, null))

    fun setLocale(context: Context, tag: String): Boolean {
        val normalized = normalizeLocaleTag(tag) ?: return false
        prefs(context).edit().putString(KEY_LOCALE, normalized).apply()
        return true
    }

    @Synchronized
    fun queueEvent(context: Context, event: JSONObject) {
        val p = prefs(context)
        p.edit().putString(KEY_EVENTS, PlayerEvents.append(p.getString(KEY_EVENTS, null), event)).commit()
    }

    /** Removes and returns all pending events. */
    @Synchronized
    fun takeEvents(context: Context): List<JSONObject> {
        val p = prefs(context)
        val events = PlayerEvents.parse(p.getString(KEY_EVENTS, null))
        if (events.isNotEmpty()) p.edit().remove(KEY_EVENTS).commit()
        return events
    }

    /** A context whose resources use the app language, so native strings follow the in-app choice. */
    fun localized(base: Context): Context {
        val tag = locale(base) ?: return base
        val config = Configuration(base.resources.configuration)
        config.setLocale(Locale.forLanguageTag(tag))
        return base.createConfigurationContext(config)
    }
}
