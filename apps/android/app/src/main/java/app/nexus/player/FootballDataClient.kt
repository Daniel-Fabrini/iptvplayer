package app.nexus.player

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** One football-data.org response: status, body, and the rate-limit headers only (names in lower case). */
class FdResponse(val status: Int, val body: ByteArray, val headers: Map<String, String> = emptyMap()) {
    fun text(): String = String(body, Charsets.UTF_8)
}

/** One GET (an interface so the requests are unit-tested without a network). */
fun interface FdTransport {
    /** Throws IOException when the server could not be reached (DNS, refused, timeout…). */
    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String>): FdResponse
}

/**
 * HttpURLConnection, ~10 s timeouts, answers read up to FootballDataLogic.MAX_BYTES. Redirects are NOT followed (the key
 * must never reach another address). Only the rate-limit headers are read back. Blocking: never on the main thread.
 */
object FdUrlTransport : FdTransport {
    /** The response headers passed on: the minute's requests left and when the count resets. */
    val RATE_HEADERS = listOf("X-Requests-Available-Minute", "X-RequestCounter-Reset")

    override fun get(url: String, headers: Map<String, String>): FdResponse {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = FootballDataLogic.TIMEOUT_MS
            conn.readTimeout = FootballDataLogic.TIMEOUT_MS
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            for ((k, v) in headers) conn.setRequestProperty(k, v)
            val status = conn.responseCode
            val rate = HashMap<String, String>()
            for (name in RATE_HEADERS) conn.getHeaderField(name)?.let { rate[name.lowercase()] = it }
            val stream: InputStream? = if (status in 200..299) conn.inputStream else conn.errorStream
            return FdResponse(status, stream?.use { readCapped(it) } ?: ByteArray(0), rate)
        } finally {
            conn.disconnect()
        }
    }

    private fun readCapped(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) return out.toByteArray()
            out.write(buf, 0, n)
            if (out.size() > FootballDataLogic.MAX_BYTES) throw IOException("Answer too large")
        }
    }
}

/**
 * football-data.org client (blocking: call from a background thread). Every request is a checked [FdCall] turned into
 * its URL here, checked again (FootballDataLogic.isAllowedUrl) and let through the shell's own rate gate before the key
 * is put in its X-Auth-Token header. The key is never logged and never part of an answer.
 */
class FootballDataClient(
    private val apiKey: String,
    private val transport: FdTransport = FdUrlTransport,
    private val gate: FdRateGate = FdRateGate(),
) {
    val available: Boolean get() = apiKey.isNotBlank()

    fun fetch(id: String, call: FdCall): JSONObject {
        if (!available) return FootballDataLogic.failure(id, "unavailable")
        val url = FootballDataLogic.url(call)
        if (!FootballDataLogic.isAllowedUrl(url)) return FootballDataLogic.failure(id, "refused")
        val wait = gate.tryAcquire()
        if (wait > 0) return FootballDataLogic.failure(id, "rate", reset = ((wait + 999) / 1000).toInt())
        val response = try {
            transport.get(url, FootballDataLogic.headers(apiKey))
        } catch (e: IOException) {
            return FootballDataLogic.failure(id, "network")
        }
        val left = FootballDataLogic.intHeader(response.headers["x-requests-available-minute"])
        val reset = FootballDataLogic.intHeader(response.headers["x-requestcounter-reset"])
        gate.onAnswer(response.status, left, reset)
        return FootballDataLogic.answer(id, call, response.status, response.text(), left, reset)
    }
}
