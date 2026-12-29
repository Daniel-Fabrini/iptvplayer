package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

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

/** Channel versions ("Quality"): parsing, switching through the zap path, "Try another quality", the event for the web app. */
class PlayVariantTest {
    private val espn = """{"live":true,"index":0,"items":[
        {"key":"espn-hd","title":"ESPN HD","url":"https://x/espn-hd.m3u8","number":3,"logo":"https://x/espn.png","variantGroup":"BR|espn","variants":[
            {"key":"espn-fhd","title":"ESPN FHD","url":"https://x/espn-fhd.m3u8","label":"FHD"},
            {"key":"espn-hd","title":"ESPN HD","url":"https://x/espn-hd.m3u8","label":"HD"},
            {"key":"espn-sd","title":"ESPN SD","url":"https://x/espn-sd.m3u8","label":"SD"}]},
        {"key":"cnn","title":"CNN Brasil","url":"https://x/cnn.m3u8"}]}"""

    @Test fun parsesTheVersionsOfEachChannel() {
        val r = PlayRequest.parse(espn)
        val item = r.items[0]
        assertEquals(listOf("FHD", "HD", "SD"), item.variants.map { it.label })
        assertEquals(PlayVariant("espn-fhd", "ESPN FHD", "https://x/espn-fhd.m3u8", "FHD"), item.variants[0])
        assertEquals("BR|espn", item.variantGroup)
        assertEquals(1, item.currentVariantIndex())
        // No opening order sent: the list order.
        assertEquals(listOf("espn-fhd", "espn-hd", "espn-sd"), item.fallbackOrder())
        assertEquals(emptyList<PlayVariant>(), r.items[1].variants)
        assertNull(r.items[1].variantGroup)
    }

    @Test fun readsTheOpeningOrderKeepingOnlyKnownVersions() {
        val r = PlayRequest.parse(espn.replace(""""variantGroup":"BR|espn",""", """"variantGroup":"BR|espn","variantOrder":["espn-hd","ghost","espn-sd"],"""))
        // Unknown keys dropped, versions left out appended in list order.
        assertEquals(listOf("espn-hd", "espn-sd", "espn-fhd"), r.items[0].fallbackOrder())
        assertEquals(listOf("espn-hd", "espn-sd", "espn-fhd"), r.withVariantAt(0, r.items[0].variants[0]).items[0].fallbackOrder())
    }

    @Test fun keepsOnlyPlayableVersionsAndNeedsTwoIncludingItsOwn() {
        val item = { variants: String -> PlayRequest.parse("""{"index":0,"items":[{"key":"a","url":"https://x/a","variantGroup":"g","variants":$variants}]}""").items[0] }
        // Non-http, blank and repeated keys are skipped; a missing label falls back to the name.
        val v = item("""[{"key":"a","url":"https://x/a","label":"HD"},{"key":"b","url":"rtmp://x/b","label":"SD"},{"key":"","url":"https://x/c","label":"4K"},
            {"key":"a","url":"https://x/a2","label":"HD²"},{"key":"d","title":"Name D","url":"http://x/d"}]""")
        assertEquals(listOf("a" to "HD", "d" to "Name D"), v.variants.map { it.key to it.label })
        // Fewer than two left, or the item's own key missing: no versions (and no group).
        assertEquals(emptyList<PlayVariant>(), item("""[{"key":"a","url":"https://x/a","label":"HD"}]""").variants)
        val foreign = item("""[{"key":"b","url":"https://x/b","label":"HD"},{"key":"c","url":"https://x/c","label":"SD"}]""")
        assertEquals(emptyList<PlayVariant>(), foreign.variants)
        assertNull(foreign.variantGroup)
        // A malformed list never rejects the request.
        assertEquals(emptyList<PlayVariant>(), item("\"nope\"").variants)
        val many = (0 until 40).joinToString(",", "[", "]") { """{"key":"${if (it == 0) "a" else "k$it"}","url":"https://x/$it","label":"L$it"}""" }
        assertEquals(PlayRequest.MAX_VARIANTS, item(many).variants.size)
    }

    @Test fun switchingVersionKeepsTheChannelAndOnlyChangesWhatIsPlayed() {
        val r = PlayRequest.parse(espn)
        val sd = r.items[0].variants[2]
        val next = r.withVariantAt(0, sd)
        val item = next.items[0]
        assertEquals("espn-sd", item.key)
        assertEquals("ESPN SD", item.title)
        assertEquals("https://x/espn-sd.m3u8", item.url)
        assertEquals(3, item.number)
        assertEquals("https://x/espn.png", item.logo)
        assertEquals(r.items[0].variants, item.variants)
        assertEquals("BR|espn", item.variantGroup)
        assertEquals(2, item.currentVariantIndex())
        assertEquals(r.items[1], next.items[1])
        assertEquals(r.index, next.index)
        // Not a version of that channel, or no such item: nothing changes.
        assertSame(r, r.withVariantAt(1, sd))
        assertSame(r, r.withVariantAt(9, sd))
        assertSame(r, r.withVariantAt(0, PlayVariant("other", "Other", "https://x/o", "HD")))
    }

    @Test fun tryAnotherQualityGoesToTheNextVersionAndWraps() {
        val item = PlayRequest.parse(espn).items[0]
        assertEquals("espn-sd", item.nextVariant()?.key)
        assertEquals("espn-fhd", item.withVariant(item.variants[2]).nextVariant()?.key)
        assertNull(PlayRequest.parse(espn).items[1].nextVariant())
    }

    @Test fun reportsTheChoiceToTheWebApp() {
        val e = PlayerEvents.variant("BR|espn", "espn-sd")!!
        assertEquals("variant", e.getString("type"))
        assertEquals("BR|espn", e.getString("key"))
        assertEquals("BR|espn", e.getString("group"))
        assertEquals("espn-sd", e.getString("channel"))
        assertNull(PlayerEvents.variant("", "espn-sd"))
        assertNull(PlayerEvents.variant("BR|espn", " "))
        val script = PlayerEvents.script(e)!!
        assertTrue(script.contains("window.__nexusVariantChoice"))
        // A newer choice for the same channel replaces the older one in the queue.
        val queue = PlayerEvents.append(PlayerEvents.append(null, e), PlayerEvents.variant("BR|espn", "espn-fhd")!!)
        assertEquals(listOf("espn-fhd"), PlayerEvents.parse(queue).map { it.getString("channel") })
        assertEquals("variant", JSONObject(PlayerEvents.parse(queue)[0].toString()).getString("type"))
        // A version that opened by itself: flagged, and in its own slot (it never replaces a choice made in "Quality").
        val auto = PlayerEvents.variant("BR|espn", "espn-sd", automatic = true)!!
        assertEquals(true, auto.getBoolean("auto"))
        assertEquals("auto:BR|espn", auto.getString("key"))
        assertEquals(2, PlayerEvents.parse(PlayerEvents.append(queue, auto)).size)
        assertTrue(!e.has("auto"))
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
