package app.nexus.player

import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Native HTTP used by the WebView for playlists, XMLTV guides and the Xtream API.
 * The page calls fetch("/__nexus/fetch?url=…") on its own origin; MainActivity intercepts it and
 * this object answers by streaming the provider's response, so there is no CORS restriction, no
 * base64 copy and no size limit imposed by the JS bridge. Redirects are followed manually,
 * including https → http, which HttpURLConnection refuses to do on its own. URLs are never logged.
 */
object NativeHttp {
    const val PATH = "/__nexus/fetch"
    const val SPORTS_PATH = "/__nexus/sports"
    private const val MAX_REDIRECTS = 8

    /**
     * Opens [url], following redirects manually. [headers] (e.g. the football-data.org token) are sent
     * only while the request stays on the original host over https: a redirect elsewhere never carries them.
     */
    fun open(
        url: String,
        headers: Map<String, String> = emptyMap(),
        connectTimeoutMs: Int = 20_000,
        readTimeoutMs: Int = 90_000,
    ): HttpURLConnection {
        val originHost = URL(url).host
        var current = url
        repeat(MAX_REDIRECTS + 1) {
            val target = URL(current)
            val trusted = target.protocol.equals("https", true) && target.host.equals(originHost, true)
            val conn = (target.openConnection() as HttpURLConnection).apply {
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "NEXUS/${BuildConfig.VERSION_NAME} (Android)")
                setRequestProperty("Accept", "*/*")
                if (trusted) headers.forEach { (k, v) -> setRequestProperty(k, v) }
            }
            val code = conn.responseCode
            if (code !in 300..399) return conn
            val next = resolveRedirect(current, conn.getHeaderField("Location"))
            conn.disconnect()
            current = next ?: throw java.io.IOException("Invalid redirect")
        }
        throw java.io.IOException("Too many redirects")
    }

    fun proxy(url: String?): WebResourceResponse {
        if (url == null || !PlayRequest.isAllowedUrl(url)) return error("UnsupportedUrl")
        return stream(url, emptyMap())
    }

    /**
     * /__nexus/sports: football-data.org with the device token (X-Auth-Token), which never reaches the page.
     * Only https://api.football-data.org/v4/… (else 502 UnsupportedUrl); no token → 401 NoSportsKey.
     */
    fun proxySports(url: String?, token: String?): WebResourceResponse {
        if (!MatchdayLogic.isSportsUrl(url)) return error("UnsupportedUrl")
        if (token.isNullOrEmpty()) return WebResourceResponse(
            "text/plain", "utf-8", 401, "Unauthorized", mapOf("X-Nexus-Error" to "NoSportsKey", "Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
        )
        return stream(url!!, mapOf("X-Auth-Token" to token))
    }

    private fun stream(url: String, headers: Map<String, String>): WebResourceResponse = try {
        val conn = open(url, headers)
        val status = conn.responseCode
        val type = conn.contentType?.substringBefore(';')?.trim()?.ifBlank { null } ?: "application/octet-stream"
        val body = (if (status in 200..299) conn.inputStream else conn.errorStream) ?: ByteArrayInputStream(ByteArray(0))
        WebResourceResponse(type, null, status, conn.responseMessage?.ifBlank { null } ?: "OK", mapOf("Cache-Control" to "no-store"), body)
    } catch (e: Exception) {
        error(e.javaClass.simpleName)
    }

    private fun error(kind: String) = WebResourceResponse(
        "text/plain", "utf-8", 502, "Bad Gateway", mapOf("X-Nexus-Error" to kind, "Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
    )
}
