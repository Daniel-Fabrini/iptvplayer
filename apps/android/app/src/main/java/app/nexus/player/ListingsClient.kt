package app.nexus.player

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.GZIPInputStream

/** One listing page's response: status, (decompressed) body and a redirect's Location. */
class ListingsResponse(val status: Int, val body: ByteArray, val location: String? = null) {
    fun text(): String = String(body, Charsets.UTF_8)
}

/** One GET (an interface so the requests are unit-tested without a network). */
fun interface ListingsTransport {
    /** Throws IOException when the server could not be reached (DNS, refused, timeout, too large…). */
    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String>): ListingsResponse
}

/**
 * HttpURLConnection, 10 s timeouts, no cookies, no cache, redirects NOT followed here (the client checks each one),
 * gzip decoded here (Accept-Encoding is set explicitly, so Android does not decode it itself), bodies read up to
 * ListingsLogic.MAX_BYTES. Blocking: never on the main thread.
 */
object ListingsUrlTransport : ListingsTransport {
    override fun get(url: String, headers: Map<String, String>): ListingsResponse {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = ListingsLogic.TIMEOUT_MS
            conn.readTimeout = ListingsLogic.TIMEOUT_MS
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            for ((k, v) in headers) conn.setRequestProperty(k, v)
            val status = conn.responseCode
            if (status in 300..399) return ListingsResponse(status, ByteArray(0), conn.getHeaderField("Location"))
            if (status !in 200..299) return ListingsResponse(status, ByteArray(0))
            val gzip = conn.contentEncoding?.trim()?.equals("gzip", ignoreCase = true) == true
            val body = conn.inputStream.use { raw -> (if (gzip) GZIPInputStream(raw) else raw).use { readCapped(it) } }
            return ListingsResponse(status, body)
        } finally {
            conn.disconnect()
        }
    }

    fun readCapped(input: InputStream, max: Int = ListingsLogic.MAX_BYTES): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) return out.toByteArray()
            out.write(buf, 0, n)
            if (out.size() > max) throw IOException("Answer too large")
        }
    }
}

/**
 * The listings client (blocking: call from a background thread). A request names a source; its URL comes from the
 * allow-list, is checked again before every hop, and a redirect is followed only to the same host. The page is trimmed
 * (ListingsLogic.trim) before it is answered.
 */
class ListingsClient(
    private val version: String,
    private val transport: ListingsTransport = ListingsUrlTransport,
    private val gate: ListingsGate = ListingsGate(),
) {
    fun fetch(id: String, source: String): JSONObject {
        var url = ListingsLogic.urlOf(source) ?: return ListingsLogic.failure(id, source, "refused")
        if (!ListingsLogic.isAllowedUrl(url)) return ListingsLogic.failure(id, source, "refused")
        if (!gate.tryAcquire(source)) return ListingsLogic.failure(id, source, "rate")
        val headers = ListingsLogic.headers(version)
        for (hop in 0..ListingsLogic.MAX_REDIRECTS) {
            val response = try {
                transport.get(url, headers)
            } catch (e: IOException) {
                return ListingsLogic.failure(id, source, "network")
            }
            if (response.status in 300..399) {
                url = ListingsLogic.redirectTarget(url, response.location) ?: return ListingsLogic.failure(id, source, "redirect", response.status)
                continue
            }
            if (response.status !in 200..299) return ListingsLogic.failure(id, source, "http", response.status)
            val trimmed = ListingsLogic.trim(source, response.text()) ?: return ListingsLogic.failure(id, source, "format", response.status)
            return ListingsLogic.answer(id, source, trimmed)
        }
        return ListingsLogic.failure(id, source, "redirect")
    }
}
