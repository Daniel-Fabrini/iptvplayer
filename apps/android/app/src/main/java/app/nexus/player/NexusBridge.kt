package app.nexus.player

import android.content.Intent
import android.webkit.JavascriptInterface

/**
 * JavaScript interface exposed as `window.NexusAndroid` (see apps/mobile/src/native/bridge.ts).
 * Only the bundled app can call it: MainActivity refuses to navigate to any other origin.
 * Source downloads do not go through this interface: see NativeHttp (streamed, same-origin fetch).
 */
class NexusBridge(private val activity: MainActivity, private val secure: SecureStore = SecureStore(activity.applicationContext)) {
    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    /** Returns false when nothing in the request is playable natively (e.g. rtmp://, udp://), so the page can say so. */
    fun play(request: String): Boolean {
        if (runCatching { PlayRequest.parse(request) }.isFailure) return false
        activity.runOnUiThread {
            activity.startActivity(Intent(activity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_REQUEST, request))
        }
        return true
    }

    /**
     * Encrypted settings (see SecureStore). Returns null when absent. A value that exists but cannot be
     * decrypted surfaces in JavaScript as an exception, so the page fails closed instead of treating
     * the setting as never set.
     */
    @JavascriptInterface
    fun secureGet(key: String): String? = secure.get(key)

    /** True only once the value is stored and verified by reading it back. */
    @JavascriptInterface
    fun secureSet(key: String, value: String): Boolean = SecureStore.isAllowedKey(key) && value.length <= MAX_VALUE && secure.set(key, value)

    @JavascriptInterface
    fun secureRemove(key: String): Boolean = SecureStore.isAllowedKey(key) && secure.remove(key)

    private companion object { const val MAX_VALUE = 256 * 1024 }
}
