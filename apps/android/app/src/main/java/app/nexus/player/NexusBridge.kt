package app.nexus.player

import android.content.Intent
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * JavaScript interface exposed as `window.NexusAndroid` (see apps/mobile/src/native/bridge.ts).
 * Only the bundled app can call it: MainActivity refuses to navigate to any other origin.
 * URLs are never logged (they can embed provider credentials).
 */
class NexusBridge(private val activity: MainActivity, private val web: WebView) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun play(request: String) {
        if (runCatching { PlayRequest.parse(request) }.isFailure) return // invalid or no http(s) items
        activity.runOnUiThread {
            activity.startActivity(Intent(activity, PlayerActivity::class.java).putExtra(PlayerActivity.EXTRA_REQUEST, request))
        }
    }

    @JavascriptInterface
    fun httpGet(id: String, url: String) {
        if (!PlayRequest.isAllowedUrl(url)) { deliver(id, 0, null, "Unsupported URL scheme"); return }
        scope.launch {
            val result = runCatching { download(url) }
            result.fold(
                onSuccess = { (status, bytes) -> deliver(id, status, bytes?.let { Base64.encodeToString(it, Base64.NO_WRAP) }, null) },
                onFailure = { deliver(id, 0, null, it.javaClass.simpleName) },
            )
        }
    }

    private fun download(url: String): Pair<Int, ByteArray?> {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000
            readTimeout = 60_000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "NEXUS/${BuildConfig.VERSION_NAME} (Android)")
            setRequestProperty("Accept-Encoding", "identity") // .gz guides are decoded in JS (decodePayload)
        }
        try {
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val bytes = stream?.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    total += n
                    check(total <= MAX_BYTES) { "Response too large" }
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            }
            return status to bytes
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun deliverOnMain(js: String) = withContext(Dispatchers.Main) { web.evaluateJavascript(js, null) }

    private fun deliver(id: String, status: Int, base64: String?, error: String?) {
        val js = "window.__nexusNative&&window.__nexusNative.resolve(${JSONObject.quote(id)},$status," +
            "${base64?.let { JSONObject.quote(it) } ?: "null"},${error?.let { JSONObject.quote(it) } ?: "null"})"
        scope.launch { deliverOnMain(js) }
    }

    fun close() = scope.cancel()

    companion object {
        /** Large XMLTV guides can reach tens of MB; refuse anything absurd. */
        const val MAX_BYTES = 150L * 1024 * 1024
    }
}
