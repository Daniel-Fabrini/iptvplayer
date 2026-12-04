package app.nexus.player

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.util.Collections

/** Starts the real server on localhost and talks HTTP to it (what the phone's browser does). */
class PairingServerTest {
    private var now = 0L
    private val secret = ByteArray(32) { (it + 9).toByte() }
    private val sid = "Zyxwvutsrqponmlkjihgf_"
    private val events = Collections.synchronizedList(mutableListOf<String>())
    private val listener = object : PairingServer.Listener {
        override fun onConnected(sessionId: String, code: String) { events.add("connected:$code") }
        override fun onPayload(sessionId: String, payloadJson: String) { events.add("payload:${JSONObject(payloadJson).getString("type")}") }
        override fun onExpired(sessionId: String) { events.add("expired") }
        override fun onError(sessionId: String, code: String) { events.add("error:$code") }
    }
    private val assets = PairingServer.Assets { path ->
        when (path) { "www/pair.html" -> "<!doctype html><title>pair</title>".toByteArray(); "www/assets/pair-1.js" -> "1".toByteArray(); else -> null }
    }
    private val session = PairingSession(sid, secret, PairingSession.TTL_MS) { now }
    private val server = PairingServer(session, assets, listener, { now }, lingerMs = 20_000)

    @After fun tearDown() = server.stop()

    private fun start() = server.start(InetAddress.getLoopbackAddress(), 0)

    private data class Res(val code: Int, val body: String, val headers: Map<String, List<String>>)

    private fun req(method: String, path: String, body: String? = null): Res {
        val c = java.net.URI("http://127.0.0.1:${server.port}$path").toURL().openConnection() as HttpURLConnection
        c.instanceFollowRedirects = false
        c.connectTimeout = 3000
        c.readTimeout = 3000
        c.requestMethod = method
        if (body != null) { c.doOutput = true; c.outputStream.use { it.write(body.toByteArray()) } }
        val code = c.responseCode
        val text = runCatching { (if (code < 400) c.inputStream else c.errorStream)?.use { String(it.readBytes()) } ?: "" }.getOrDefault("")
        return Res(code, text, c.headerFields.filterKeys { k: String? -> k != null })
    }

    @Test fun fullFlowOverHttp() {
        start()
        val phone = TestPhone(secret, sid)
        val redirect = req("GET", "/p/$sid")
        assertEquals(301, redirect.code)
        assertEquals("/p/$sid/", redirect.headers["Location"]?.first())
        val page = req("GET", "/p/$sid/")
        assertEquals(200, page.code)
        assertTrue(page.headers["Content-Security-Policy"]!!.first().contains("connect-src 'self'"))
        assertEquals("no-store", page.headers["Cache-Control"]!!.first())
        assertEquals(200, req("GET", "/p/$sid/assets/pair-1.js").code)
        assertEquals(404, req("GET", "/p/$sid/assets/other.js").code)
        assertEquals(JSONObject("""{"state":"waiting"}""").toMap(), JSONObject(req("GET", "/p/$sid/status").body).toMap())
        assertEquals(200, req("POST", "/p/$sid/hello", phone.hello()).code)
        assertEquals("connected:${session.code}", events.last())
        assertEquals(200, req("POST", "/p/$sid/submit", phone.config(TestPhone.m3u())).code)
        assertEquals("payload:m3u-url", events.last())
        assertEquals(409, req("POST", "/p/$sid/submit", phone.config(TestPhone.m3u())).code)
        assertTrue(server.report(true, "ok"))
        assertEquals(JSONObject("""{"state":"done","result":"ok"}""").toMap(), JSONObject(req("GET", "/p/$sid/status").body).toMap())
        assertEquals(410, req("POST", "/p/$sid/submit", phone.config(TestPhone.m3u())).code)
        now += 20_000 // linger over: the server stops by itself
        waitStopped()
    }

    private fun waitStopped() {
        val deadline = System.currentTimeMillis() + 3000
        while (server.isRunning && System.currentTimeMillis() < deadline) Thread.sleep(50)
        assertTrue(!server.isRunning)
    }

    @Test fun unknownSessionIs404AndWrongKeyIs403() {
        start()
        assertEquals(404, req("GET", "/p/AAAAAAAAAAAAAAAAAAAAAA/").code)
        assertEquals(404, req("GET", "/").code)
        assertEquals(405, req("GET", "/p/$sid/hello").code)
        assertEquals(403, req("POST", "/p/$sid/hello", TestPhone(ByteArray(32), sid).hello()).code)
        java.net.Socket("127.0.0.1", server.port).use { sock ->
            sock.getOutputStream().write("POST /p/$sid/hello HTTP/1.1\r\nContent-Length: ${PairingHttp.MAX_BODY + 1}\r\n\r\n".toByteArray())
            assertTrue(String(sock.getInputStream().readBytes()).startsWith("HTTP/1.1 413"))
        }
    }

    @Test fun burnedAfterFiveFailures() {
        start()
        val wrong = TestPhone(ByteArray(32), sid)
        repeat(4) { assertEquals(403, req("POST", "/p/$sid/hello", wrong.hello()).code) }
        assertEquals(410, req("POST", "/p/$sid/hello", wrong.hello()).code)
        assertEquals("error:burned", events.last())
        // The server then closes: either 410 or connection refused.
        val after = runCatching { req("POST", "/p/$sid/hello", TestPhone(secret, sid).hello()).code }.getOrDefault(410)
        assertEquals(410, after)
    }

    @Test fun expiredSessionIsGoneAndStopsTheServer() {
        start()
        now = PairingSession.TTL_MS
        assertEquals(410, runCatching { req("GET", "/p/$sid/").code }.getOrDefault(410))
        waitStopped()
        assertTrue(events.contains("expired"))
    }
}
