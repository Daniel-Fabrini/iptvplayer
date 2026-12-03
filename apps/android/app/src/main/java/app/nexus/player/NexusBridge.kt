package app.nexus.player

import android.content.Intent
import android.webkit.JavascriptInterface

/**
 * JavaScript interface exposed as `window.NexusAndroid` (see apps/mobile/src/native/bridge.ts).
 * Only the bundled app can call it: MainActivity refuses to navigate to any other origin.
 * Source downloads do not go through this interface: see NativeHttp (streamed, same-origin fetch).
 */
class NexusBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun play(request: String) {
        if (runCatching { PlayRequest.parse(request) }.isFailure) return // invalid or no http(s) items
        activity.runOnUiThread {
            activity.startActivity(Intent(activity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_REQUEST, request))
        }
    }
}
