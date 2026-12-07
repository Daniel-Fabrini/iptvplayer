package app.nexus.player

import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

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

    fun open(url: String, connectMs: Int = 20_000, readMs: Int = 90_000, accept: String = "*/*"): HttpURLConnection {
        var current = url
        repeat(MAX_REDIRECTS + 1) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = connectMs
                readTimeout = readMs
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "NEXUS/${BuildConfig.VERSION_NAME} (Android)")
                setRequestProperty("Accept", accept)
            }
            val code = conn.responseCode
            if (code !in 300..399) return conn
            val next = resolveRedirect(current, conn.getHeaderField("Location"))
            conn.disconnect()
            current = next ?: throw java.io.IOException("Invalid redirect")
        }
        throw java.io.IOException("Too many redirects")
    }

    @Volatile private var images: ImageCache? = null
    /** At most 6 image downloads at once, so logos never starve playlist/EPG fetches. */
    private val imageSlots = Semaphore(6)

    /** Call once with the app's cache directory (MainActivity.onCreate). */
    fun init(cacheDir: File) { if (images == null) images = ImageCache(File(cacheDir, "nx-img")) }

    /**
     * Artwork (`&img=1`): short timeouts, redirects followed (http↔https), capped at 2 MB, cached on disk
     * (cacheDir/nx-img, 7 days, ~40 MB LRU) and in memory, so a logo is downloaded once, not per scroll.
     */
    fun image(url: String?): WebResourceResponse {
        if (url == null || !PlayRequest.isAllowedUrl(url)) return error("UnsupportedUrl")
        val cache = images
        cache?.get(url)?.let { (type, bytes) -> return imageResponse(type, bytes) }
        if (!imageSlots.tryAcquire(15, TimeUnit.SECONDS)) return error("Busy")
        return try {
            cache?.get(url)?.let { (type, bytes) -> return imageResponse(type, bytes) }
            val conn = open(url, connectMs = 4_000, readMs = 8_000, accept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8")
            try {
                if (conn.responseCode !in 200..299) return error("Http${conn.responseCode}")
                val declared = conn.contentLengthLong
                if (declared > ImageCacheLogic.MAX_BYTES) return error("TooLarge")
                val bytes = conn.inputStream.use { readCapped(it, ImageCacheLogic.MAX_BYTES) } ?: return error("TooLarge")
                val type = ImageCacheLogic.imageType(conn.contentType, bytes) ?: return error("NotImage")
                cache?.put(url, type, bytes)
                imageResponse(type, bytes)
            } finally { conn.disconnect() }
        } catch (e: Exception) {
            error(e.javaClass.simpleName)
        } finally {
            imageSlots.release()
        }
    }

    private fun readCapped(input: java.io.InputStream, max: Long): ByteArray? {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) return out.toByteArray()
            out.write(buf, 0, n)
            if (out.size() > max) return null
        }
    }

    private fun imageResponse(type: String, bytes: ByteArray) =
        WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "private, max-age=604800"), ByteArrayInputStream(bytes))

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
