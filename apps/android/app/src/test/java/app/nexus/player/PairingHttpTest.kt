package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.ByteArrayInputStream

class PairingHttpTest {
    private fun read(s: String) = PairingHttp.read(ByteArrayInputStream(s.toByteArray(Charsets.ISO_8859_1)))
    private fun status(s: String) = assertThrows(PairingHttp.HttpError::class.java) { read(s) }.status

    @Test fun parsesGetAndPost() {
        val g = read("GET /p/abc?x=1 HTTP/1.1\r\nHost: a\r\n\r\n")
        assertEquals("GET", g.method); assertEquals("/p/abc", g.path); assertEquals("a", g.headers["host"])
        val p = read("POST /p/x/submit HTTP/1.1\r\nContent-Length: 5\r\n\r\nhelloEXTRA")
        assertEquals("hello", String(p.body))
    }

    @Test fun enforcesLimits() {
        assertEquals(413, status("POST / HTTP/1.1\r\nContent-Length: ${PairingHttp.MAX_BODY + 1}\r\n\r\n"))
        assertEquals(411, status("POST / HTTP/1.1\r\n\r\n"))
        assertEquals(411, status("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"))
        assertEquals(431, status("GET / HTTP/1.1\r\nX: ${"a".repeat(PairingHttp.MAX_HEADER)}\r\n\r\n"))
        assertEquals(405, status("PUT / HTTP/1.1\r\n\r\n"))
        assertEquals(400, status("GET nopath HTTP/1.1\r\n\r\n"))
        assertEquals(400, status("GET / HTTP/1.1\r\nbroken\r\n\r\n"))
        assertEquals(400, status("POST / HTTP/1.1\r\nContent-Length: 10\r\n\r\nshort"))
        assertEquals(400, status("GET / HTTP/1.1\r\n")) // connection closed before the end of the headers
    }

    @Test fun routes() {
        val sid = "abcdefghijklmnopqrstuv"
        assertEquals(PairingHttp.Route.Redirect(sid), PairingHttp.route("GET", "/p/$sid"))
        assertEquals(PairingHttp.Route.Page(sid), PairingHttp.route("GET", "/p/$sid/"))
        assertEquals(PairingHttp.Route.Asset(sid, "pair-AB_1.js"), PairingHttp.route("GET", "/p/$sid/assets/pair-AB_1.js"))
        assertEquals(PairingHttp.Route.Hello(sid), PairingHttp.route("POST", "/p/$sid/hello"))
        assertEquals(PairingHttp.Route.Submit(sid), PairingHttp.route("POST", "/p/$sid/submit"))
        assertEquals(PairingHttp.Route.Status(sid), PairingHttp.route("GET", "/p/$sid/status"))
        assertEquals(PairingHttp.Route.MethodNotAllowed, PairingHttp.route("GET", "/p/$sid/submit"))
        assertEquals(PairingHttp.Route.MethodNotAllowed, PairingHttp.route("POST", "/p/$sid/status"))
        assertEquals(PairingHttp.Route.NotFound, PairingHttp.route("GET", "/p/$sid/assets/../../secret.js"))
        assertEquals(PairingHttp.Route.NotFound, PairingHttp.route("GET", "/p/$sid/assets/index.html"))
        assertEquals(PairingHttp.Route.NotFound, PairingHttp.route("GET", "/p/short/"))
        assertEquals(PairingHttp.Route.NotFound, PairingHttp.route("GET", "/"))
    }
}
