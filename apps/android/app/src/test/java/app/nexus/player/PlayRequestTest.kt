package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class PlayRequestTest {
    @Test fun parsesRequestFromWebView() {
        val r = PlayRequest.parse(
            """{"live":true,"index":1,"items":[{"key":"a","title":"A","url":"https://x/a.m3u8","number":1},{"key":"b","title":"B","url":"http://x/b.ts"}],"userAgent":"UA"}""",
        )
        assertEquals(2, r.items.size)
        assertEquals(1, r.index)
        assertEquals("UA", r.userAgent)
        assertNull(r.items[1].number)
    }

    @Test fun dropsNonHttpUrlsAndClampsIndex() {
        val r = PlayRequest.parse("""{"index":9,"items":[{"key":"a","url":"file:///etc/hosts"},{"key":"b","url":"https://x/b.mpd"}]}""")
        assertEquals(1, r.items.size)
        assertEquals(0, r.index)
        assertThrows(IllegalArgumentException::class.java) { PlayRequest.parse("""{"items":[{"key":"a","url":"javascript:alert(1)"}]}""") }
    }

    @Test fun detectsContainers() {
        assertEquals(StreamKind.HLS, detectStreamKind("https://h/live/index.m3u8?token=1"))
        assertEquals(StreamKind.DASH, detectStreamKind("https://h/manifest.mpd"))
        assertEquals(StreamKind.PROGRESSIVE, detectStreamKind("http://h/live/u/p/123.ts"))
        assertEquals(StreamKind.PROGRESSIVE, detectStreamKind("http://h/movie/u/p/9.mkv"))
    }

    @Test fun retryPolicyBacksOffAndStops() {
        val p = RetryPolicy(maxAttempts = 4, baseMs = 1000, capMs = 4000)
        assertEquals(listOf(1000L, 2000L, 4000L, 4000L, null), List(5) { p.next() })
        p.reset()
        assertEquals(1000L, p.next())
    }

    @Test fun redactsCredentials() {
        assertEquals("host:8080", redactHost("http://user:pass@host:8080/live/user/pass/1.ts"))
        assertEquals("h", redactHost("https://h?username=u&password=p"))
    }
}

class RedirectTest {
    @Test fun followsRelativeAndCrossProtocolRedirects() {
        assertEquals("http://cdn.example/list.m3u", resolveRedirect("https://p.example/get.php?u=1", "http://cdn.example/list.m3u"))
        assertEquals("https://p.example/b/list.m3u", resolveRedirect("https://p.example/a/get.php", "/b/list.m3u"))
        assertNull(resolveRedirect("https://p.example/", "file:///etc/passwd"))
        assertNull(resolveRedirect("https://p.example/", null))
    }
}
