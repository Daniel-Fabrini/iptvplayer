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
    private const val MAX_REDIRECTS = 8

    fun open(url: String): HttpURLConnection {
        var current = url
        repeat(MAX_REDIRECTS + 1) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = 20_000
                readTimeout = 90_000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "NEXUS/${BuildConfig.VERSION_NAME} (Android)")
                setRequestProperty("Accept", "*/*")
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
        return try {
            val conn = open(url)
            val status = conn.responseCode
            val type = conn.contentType?.substringBefore(';')?.trim()?.ifBlank { null } ?: "application/octet-stream"
            val body = (if (status in 200..299) conn.inputStream else conn.errorStream) ?: ByteArrayInputStream(ByteArray(0))
            WebResourceResponse(type, null, status, conn.responseMessage?.ifBlank { null } ?: "OK", mapOf("Cache-Control" to "no-store"), body)
        } catch (e: Exception) {
            error(e.javaClass.simpleName)
        }
    }

    private fun error(kind: String) = WebResourceResponse(
        "text/plain", "utf-8", 502, "Bad Gateway", mapOf("X-Nexus-Error" to kind, "Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)),
    )
}
