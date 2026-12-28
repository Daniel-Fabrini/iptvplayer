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
        assertNull(r.listName)
        val named = PlayRequest.parse("""{"index":0,"listName":"Brazil · News","items":[{"key":"a","url":"https://x/a.m3u8"}]}""")
        assertEquals("Brazil · News", named.listName)
    }

    @Test fun incognitoIsOffUnlessTheWebAppAsksForIt() {
        val item = """[{"key":"a","url":"https://x/a.m3u8"}]"""
        assertEquals(false, PlayRequest.parse("""{"index":0,"items":$item}""").incognito)
        assertEquals(true, PlayRequest.parse("""{"index":0,"incognito":true,"items":$item}""").incognito)
    }

    @Test fun skipsMalformedNeighboursButNeverTheRequestedItem() {
        // Regression: one item without a url/key used to reject the whole channel list.
        val r = PlayRequest.parse("""{"index":2,"items":[{"key":"a","url":"https://x/a.m3u8"},{"key":"b"},{"key":"c","url":"https://x/c.m3u8"},{"url":"https://x/d"}]}""")
        assertEquals(listOf("a", "c"), r.items.map { it.key })
        assertEquals("c", r.items[r.index].key)
        assertThrows(IllegalArgumentException::class.java) {
            PlayRequest.parse("""{"index":1,"items":[{"key":"a","url":"https://x/a.m3u8"},{"key":"b"}]}""")
        }
    }

    @Test fun dropsNonHttpNeighboursButKeepsTheRequestedItem() {
        val r = PlayRequest.parse("""{"index":2,"items":[{"key":"a","url":"https://x/a.m3u8"},{"key":"b","url":"rtmp://x/b"},{"key":"c","url":"https://x/c.mpd"}]}""")
        assertEquals(listOf("a", "c"), r.items.map { it.key })
        assertEquals("c", r.items[r.index].key) // regression: index must follow the requested item, not shift to a neighbour
        assertThrows(IllegalArgumentException::class.java) {
            PlayRequest.parse("""{"index":1,"items":[{"key":"a","url":"https://x/a.m3u8"},{"key":"b","url":"rtmp://x/b"}]}""")
        }
        assertThrows(IllegalArgumentException::class.java) { PlayRequest.parse("""{"index":9,"items":[{"key":"a","url":"https://x/a"}]}""") }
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

class FailureTest {
    @Test fun classifiesHttpStatuses() {
        assertEquals(FailureKind.ACCESS_DENIED, classifyHttpStatus(401))
        assertEquals(FailureKind.ACCESS_DENIED, classifyHttpStatus(403))
        assertEquals(FailureKind.NOT_FOUND, classifyHttpStatus(404))
        assertEquals(FailureKind.NOT_FOUND, classifyHttpStatus(410))
        assertEquals(FailureKind.RETRY, classifyHttpStatus(503))
        assertEquals(FailureKind.RETRY, classifyHttpStatus(null))
    }

    @Test fun resumeIndexIsClamped() {
        assertEquals(3, resumeIndex(3, 0, 10))
        assertEquals(0, resumeIndex(null, 0, 10))
        assertEquals(9, resumeIndex(42, 0, 10))
        assertEquals(0, resumeIndex(5, 0, 0))
    }
}
