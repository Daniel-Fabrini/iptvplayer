package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.zip.GZIPOutputStream

/**
 * The Sports hub's TV listings (Trivela, Onde Dá?): the allow-list (two pages, https, same-host redirects only), the
 * request the page may make, the headers (nothing about the viewer), the trimming before the bridge, the body cap and the
 * shell's own per-source gate. Fixtures (src/test/resources/listings): the trimmed real rows of 2 January 2027 inside a
 * placeholder page. Only Android's org.json API is used (keys(), opt…; no keySet()).
 */
class ListingsTest {
    private fun fixture(name: String): String = javaClass.classLoader!!.getResource("listings/$name")!!.readText()
    private val trivela = ListingsLogic.SOURCES["trivela"]!!
    private val ondeda = ListingsLogic.SOURCES["ondeda"]!!

    /** Records every request and answers from a script. */
    private class FakeTransport(private val answer: (String) -> ListingsResponse) : ListingsTransport {
        val urls = ArrayList<String>()
        val headers = ArrayList<Map<String, String>>()
        override fun get(url: String, headers: Map<String, String>): ListingsResponse { urls += url; this.headers += headers; return answer(url) }
    }

    private fun client(t: ListingsTransport, gate: ListingsGate = ListingsGate(gapMs = 0)) = ListingsClient("1.5.1", t, gate)
    private fun keysOf(o: JSONObject): Set<String> { val out = HashSet<String>(); val it = o.keys(); while (it.hasNext()) out += it.next() as String; return out }

    // ---------- allow-list ----------

    @Test fun exactlyTheTwoPages() {
        assertEquals("https://trivela.com.br/onde-assistir/futebol-ao-vivo-os-jogos-de-hoje-na-tv/", ListingsLogic.urlOf("trivela"))
        assertEquals("https://ondeda.com/", ListingsLogic.urlOf("ondeda"))
        assertEquals(2, ListingsLogic.SOURCES.size)
        assertTrue(ListingsLogic.isAllowedUrl(trivela))
        assertTrue(ListingsLogic.isAllowedUrl(ondeda))
        for (url in listOf(
            "http://ondeda.com/", "https://ondeda.com", "https://ondeda.com/jogos", "https://www.ondeda.com/", "https://ondeda.com.evil.example/",
            "https://trivela.com.br/", "https://trivela.com.br/onde-assistir/futebol-ao-vivo-os-jogos-de-hoje-na-tv/?x=1",
            "https://user@ondeda.com/", "https://ondeda.com:8443/", "file:///etc/hosts", "", null,
        )) assertFalse("$url", ListingsLogic.isAllowedUrl(url))
        assertNull(ListingsLogic.urlOf("zerozero"))
        assertNull(ListingsLogic.urlOf(null))
    }

    @Test fun redirectsOnlyToTheSameHostOverHttps() {
        assertEquals("https://ondeda.com/pt/", ListingsLogic.redirectTarget(ondeda, "/pt/"))
        assertEquals("https://ondeda.com/hoje", ListingsLogic.redirectTarget(ondeda, "https://ondeda.com/hoje"))
        assertEquals("https://trivela.com.br/onde-assistir/jogos-de-hoje/", ListingsLogic.redirectTarget(trivela, "../jogos-de-hoje/"))
        assertEquals("https://ONDEDA.com/x", ListingsLogic.redirectTarget(ondeda, "https://ONDEDA.com/x")) // hosts compare case-insensitively
        for (location in listOf(
            "http://ondeda.com/", "https://www.ondeda.com/", "https://evil.example/", "//evil.example/x", "https://user:pw@ondeda.com/",
            "https://ondeda.com:444/", "https://ondeda.com/#frag", "javascript:alert(1)", "", null,
        )) assertNull("$location", ListingsLogic.redirectTarget(ondeda, location))
    }

    @Test fun onlyAKnownSourceAndAPlainId() {
        assertEquals("r1" to "trivela", ListingsLogic.parseRequest("""{"id":"r1","source":"trivela"}"""))
        assertEquals("ls-2" to "ondeda", ListingsLogic.parseRequest("""{"id":"ls-2","source":"ondeda"}"""))
        for (json in listOf(
            """{"id":"r1","source":"https://ondeda.com/"}""", """{"id":"r1","source":"other"}""", """{"id":"r 1","source":"ondeda"}""",
            """{"source":"ondeda"}""", """{"id":"r1"}""", """{"id":1,"source":"ondeda"}""", "not json", "", null,
            """{"id":"${"x".repeat(300)}","source":"ondeda"}""",
        )) assertNull("$json", ListingsLogic.parseRequest(json))
    }

    @Test fun headersSayOnlyTheAppAndItsVersion() {
        val h = ListingsLogic.headers("1.5.1")
        assertEquals("PIPO/1.5.1 (Android; TV listings)", h["User-Agent"])
        assertEquals("gzip", h["Accept-Encoding"])
        assertEquals(setOf("User-Agent", "Accept", "Accept-Encoding"), h.keys)
        // A version can never add a header line.
        assertFalse(ListingsLogic.headers("1.5.1\r\nX-Evil: 1")["User-Agent"]!!.contains("\n"))
    }

    // ---------- trimming ----------

    @Test fun trivelaKeepsTheDayHeaderAndTheTableOnly() {
        val out = ListingsLogic.trim("trivela", fixture("trivela.html"))!!
        assertTrue(out.startsWith("<div class=\"tvs-ct\">37 jogos neste sabado (02/01/2027)"))
        assertTrue(out.endsWith("</table>"))
        assertTrue(out.contains("Brighton x Manchester United"))
        assertTrue(out.contains("<span class=\"tvs-tg\">ESPN</span>"))
        assertFalse(out.contains("Placeholder"))
        assertFalse(out.contains("<header"))
        assertFalse(out.contains("application/ld+json"))
        // A page without the header or the table: nothing.
        assertNull(ListingsLogic.trim("trivela", "<html><table class=\"tvs-tbl\"></table></html>"))
        assertNull(ListingsLogic.trim("trivela", "<div class=\"tvs-ct\">37 jogos</div><p>no table</p>"))
        assertNull(ListingsLogic.trim("trivela", ""))
    }

    @Test fun ondeDaKeepsItsJsonLdOnly() {
        val out = ListingsLogic.trim("ondeda", fixture("ondeda.html"))!!
        assertTrue(out.startsWith("<script type=\"application/ld+json\">{"))
        assertTrue(out.endsWith("</script>"))
        assertTrue(out.contains("\"Sporting vs Santa Clara\""))
        assertTrue(out.contains("\"BTV, Canal 11\""))
        assertFalse(out.contains("Placeholder"))
        assertFalse(out.contains("var x"))
        assertFalse(out.contains("<style"))
        // The JSON is untouched: it still parses (Android's org.json).
        val json = JSONObject(out.removePrefix("<script type=\"application/ld+json\">").removeSuffix("</script>"))
        assertEquals(8, json.getJSONArray("itemListElement").length())
        assertTrue(keysOf(json).contains("@type"))
        assertNull(ListingsLogic.trim("ondeda", "<html><script>var a = 1;</script></html>"))
        assertNull(ListingsLogic.trim("other", fixture("ondeda.html")))
    }

    // ---------- the client ----------

    @Test fun fetchesTheAllowListedPageAndAnswersTheTrimmedOne() {
        val t = FakeTransport { ListingsResponse(200, fixture("trivela.html").toByteArray()) }
        val a = client(t).fetch("r1", "trivela")
        assertEquals(listOf(trivela), t.urls)
        assertEquals("PIPO/1.5.1 (Android; TV listings)", t.headers[0]["User-Agent"])
        assertEquals(true, a.getBoolean("ok"))
        assertEquals("r1", a.getString("id"))
        assertEquals("trivela", a.getString("source"))
        assertTrue(a.getString("body").startsWith("<div class=\"tvs-ct\">"))
        assertEquals(setOf("id", "source", "ok", "body"), keysOf(a))
    }

    @Test fun followsASameHostRedirectButNotAnother() {
        var n = 0
        val same = FakeTransport { if (n++ == 0) ListingsResponse(301, ByteArray(0), "/pt/") else ListingsResponse(200, fixture("ondeda.html").toByteArray()) }
        assertTrue(client(same).fetch("r1", "ondeda").getBoolean("ok"))
        assertEquals(listOf(ondeda, "https://ondeda.com/pt/"), same.urls)

        val other = FakeTransport { ListingsResponse(302, ByteArray(0), "https://tracker.example/ondeda") }
        val a = client(other).fetch("r2", "ondeda")
        assertEquals("redirect", a.getString("error"))
        assertEquals(1, other.urls.size) // never asked

        val loop = FakeTransport { ListingsResponse(302, ByteArray(0), "/again") }
        assertEquals("redirect", client(loop).fetch("r3", "ondeda").getString("error"))
        assertEquals(ListingsLogic.MAX_REDIRECTS + 1, loop.urls.size)
    }

    @Test fun failuresAreKinds() {
        assertEquals("http", client(FakeTransport { ListingsResponse(503, ByteArray(0)) }).fetch("r1", "ondeda").getString("error"))
        assertEquals(503, client(FakeTransport { ListingsResponse(503, ByteArray(0)) }).fetch("r1", "ondeda").getInt("status"))
        assertEquals("network", client(FakeTransport { throw IOException("timeout") }).fetch("r1", "ondeda").getString("error"))
        assertEquals("format", client(FakeTransport { ListingsResponse(200, "<html>new design</html>".toByteArray()) }).fetch("r1", "trivela").getString("error"))
        assertEquals("refused", client(FakeTransport { error("never") }).fetch("r1", "other").getString("error"))
    }

    @Test fun theShellAsksEachSourceAtMostEveryTenMinutes() {
        var now = 1_000_000L
        val gate = ListingsGate(clock = { now })
        val t = FakeTransport { ListingsResponse(200, fixture("ondeda.html").toByteArray()) }
        val c = client(t, gate)
        assertTrue(c.fetch("a", "ondeda").getBoolean("ok"))
        assertEquals("rate", c.fetch("b", "ondeda").getString("error"))
        assertTrue(ListingsGate(clock = { now }).tryAcquire("trivela"))
        now += ListingsLogic.MIN_GAP_MS - 1
        assertEquals("rate", c.fetch("c", "ondeda").getString("error"))
        now += 1
        assertTrue(c.fetch("d", "ondeda").getBoolean("ok"))
        assertEquals(2, t.urls.size)
    }

    @Test fun bodiesAreCappedAndGzipIsRead() {
        val big = ByteArray(ListingsLogic.MAX_BYTES + 1) { 'a'.code.toByte() }
        try { ListingsUrlTransport.readCapped(ByteArrayInputStream(big)); error("not capped") } catch (e: IOException) { assertNotNull(e.message) }
        assertEquals(10, ListingsUrlTransport.readCapped(ByteArrayInputStream(ByteArray(10))).size)
        val zipped = ByteArrayOutputStream().also { o -> GZIPOutputStream(o).use { it.write("<p>olá</p>".toByteArray()) } }.toByteArray()
        assertEquals("<p>olá</p>", String(ListingsUrlTransport.readCapped(java.util.zip.GZIPInputStream(ByteArrayInputStream(zipped))), Charsets.UTF_8))
    }

    @Test fun answersAreSmallJson() {
        val f = ListingsLogic.failure("r1", "ondeda", "http", 500)
        assertEquals(setOf("id", "source", "ok", "error", "status"), keysOf(f))
        assertFalse(f.getBoolean("ok"))
        val ok = ListingsLogic.answer("r1", "trivela", "<div/>")
        assertEquals("<div/>", ok.optString("body"))
    }
}
