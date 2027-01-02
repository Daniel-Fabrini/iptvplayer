package app.nexus.player

import android.content.Context
import org.json.JSONObject

/** Persisted per-channel / per-content manual picture-size override (500 entries, 180 days). Main thread only. */
object AspectOverrideStore {
    const val CAPACITY = 500
    const val TTL_MS = 180L * 24 * 60 * 60 * 1000
    private const val PREFS = "nexus-startup"
    private const val KEY = "aspectOverride"
    private var lru: ExpiringLru? = null

    private fun lru(context: Context): ExpiringLru = lru ?: ExpiringLru.parse(
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null), CAPACITY, TTL_MS, System.currentTimeMillis(),
    ).also { lru = it }

    fun get(context: Context, key: String): AspectPref? {
        val name = lru(context).get(key, System.currentTimeMillis())?.optString("a") ?: return null
        return AspectPref.values().firstOrNull { it.name == name }
    }

    fun put(context: Context, key: String, pref: AspectPref) {
        val now = System.currentTimeMillis()
        val l = lru(context)
        l.put(key, JSONObject().put("a", pref.name), now)
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, l.serialize(now)).apply()
    }
}
