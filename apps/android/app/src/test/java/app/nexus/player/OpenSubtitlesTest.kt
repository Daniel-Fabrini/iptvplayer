package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException

/**
 * Online subtitles (OpenSubtitles.com): request building, answer parsing, errors, the cache by file id and the
 * side-loaded track. The JSON fixtures (src/test/resources/opensubtitles) are shaped after the opensubtitlescom 0.1.5
 * Python and opensubtitles.com 1.1.0 npm clients' sources — unverified against the live API (no key in development).
 */
class OpenSubtitlesTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun fixture(name: String): String = javaClass.classLoader!!.getResource("opensubtitles/$name")!!.readText()

    /** Records every request and answers from a script. */
    private class FakeTransport(private val answer: (OsRequest) -> OsResponse) : OsTransport {
        val requests = ArrayList<OsRequest>()
        override fun send(request: OsRequest): OsResponse { requests += request; return answer(request) }
    }

    private val srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\nOlá\r\n"
    private fun client(t: OsTransport, key: String = "mock-key-123") =
        OpenSubtitlesClient(key, "1.5.0", SubtitleCache(tmp.newFolder(), java.io.File(tmp.newFolder(), "session")), t)

    private val movie = SubtitleSearch(mapOf("query" to "The Matrix", "type" to "movie", "year" to "1999"), listOf("pt-br", "pt-pt", "en", "es"))

    // ---------- request building ----------

    @Test fun searchRequestHasTheKeyTheUserAgentAndParametersInAlphabeticalOrder() {
        val t = FakeTransport { OsResponse(200, fixture("search-movie.json").toByteArray()) }
        client(t).search(movie)
        val r = t.requests.single()
        assertEquals("GET", r.method)
        assertEquals("https://api.opensubtitles.com/api/v1/subtitles?languages=en,es,pt-br,pt-pt&query=the+matrix&type=movie&year=1999", r.url)
        assertEquals("mock-key-123", r.headers["Api-Key"])
        assertEquals("PIPO v1.5.0", r.headers["User-Agent"])
        assertEquals("application/json", r.headers["Accept"])
        assertNull(r.body)
    }

    @Test fun queryStringMatchesTheWebApps() {
        // Same strings as packages/core/test/subtitles.test.ts (core subtitleQueryString).
        assertEquals("episode_number=2&languages=en,es&parent_tmdb_id=1399&season_number=1&type=episode",
            OpenSubtitlesLogic.queryString(mapOf("parent_tmdb_id" to "1399", "season_number" to "1", "episode_number" to "2", "type" to "episode"), listOf("es", "en")))
        assertEquals("languages=en&query=ocean%27s+eleven&type=movie", OpenSubtitlesLogic.queryString(mapOf("query" to "Ocean's Eleven", "type" to "movie"), listOf("en")))
        assertEquals("languages=pt-pt&tmdb_id=603&type=movie", OpenSubtitlesLogic.queryString(mapOf("tmdb_id" to "603", "type" to "movie"), listOf("pt-pt", "pt-pt", "xx-yy")))
        // Parameters the app does not send, or bad values, never reach the URL.
        assertEquals("languages=en&type=movie", OpenSubtitlesLogic.queryString(mapOf("type" to "movie", "user_id" to "1", "tmdb_id" to "abc"), listOf("en")))
    }

    @Test fun downloadPostsTheFileIdAndFetchesTheLinkWithoutTheKey() {
        val t = FakeTransport { r ->
            when {
                r.url.endsWith("/download") -> OsResponse(200, fixture("download-ok.json").toByteArray())
                else -> OsResponse(200, srt.toByteArray())
            }
        }
        val out = client(t).download(1001L, SubtitleKeep.CACHE)
        assertTrue(out is DownloadOutcome.Saved)
        val post = t.requests[0]
        assertEquals("POST", post.method)
        assertEquals("https://api.opensubtitles.com/api/v1/download", post.url)
        assertEquals(1001L, JSONObject(post.body!!).getLong("file_id"))
        assertEquals("application/json", post.headers["Content-Type"])
        assertEquals("mock-key-123", post.headers["Api-Key"])
        val get = t.requests[1]
        assertEquals("https://www.opensubtitles.com/download/mock-token/subfile/The.Matrix.1999.srt", get.url)
        assertNull(get.headers["Api-Key"]) // the key only ever goes to the API
        assertEquals("PIPO v1.5.0", get.headers["User-Agent"])
    }

    @Test fun headers() {
        assertEquals(listOf("Api-Key", "User-Agent", "Accept"), OpenSubtitlesLogic.headers("k", "2.0").keys.toList())
        assertEquals("application/json", OpenSubtitlesLogic.headers("k", "2.0", json = true)["Content-Type"])
    }

    // ---------- answers ----------

    @Test fun parsesSearchResultsAndRanksThemInTheViewersOrder() {
        val results = OpenSubtitlesLogic.parseSearch(fixture("search-movie.json"))
        assertEquals(listOf(1001L, 1002L, 1003L, 1004L, 1005L), results.map { it.fileId }) // the entry without files is skipped
        val en = results[0]
        assertEquals("en", en.language)
        assertEquals("The.Matrix.1999.1080p.BluRay.x264", en.release)
        assertEquals(120345L, en.downloads)
        assertEquals("The.Matrix.1999.1080p.BluRay.x264.srt", en.fileName)
        assertEquals("pt-br", results[1].language)
        assertTrue(results[1].hearingImpaired)
        assertTrue(results[3].machineTranslated) // ai_translated
        assertEquals("", results[4].release) // null release
        assertFalse(results[4].hearingImpaired) // null flag
        val ranked = OpenSubtitlesLogic.rank(results, listOf("pt-br", "pt-pt", "en", "es"))
        // pt-br human (not hearing impaired first), pt-br AI last of its language, then pt-pt, then en.
        assertEquals(listOf(1003L, 1002L, 1004L, 1005L, 1001L), ranked.map { it.fileId })
    }

    @Test fun searchErrors() {
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NO_RESULTS)),
            client(FakeTransport { OsResponse(200, fixture("search-empty.json").toByteArray()) }).search(movie))
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.INVALID_KEY)),
            client(FakeTransport { OsResponse(403, fixture("error-invalid-key.json").toByteArray()) }).search(movie))
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.INVALID_KEY)),
            client(FakeTransport { OsResponse(401, ByteArray(0)) }).search(movie))
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.NETWORK)),
            client(FakeTransport { throw IOException("offline") }).search(movie))
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.SERVER)),
            client(FakeTransport { OsResponse(502, "<html>".toByteArray()) }).search(movie))
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.SERVER)),
            client(FakeTransport { OsResponse(200, "not json".toByteArray()) }).search(movie))
        // Without a key nothing is sent.
        val none = FakeTransport { OsResponse(200, ByteArray(0)) }
        assertEquals(SearchOutcome.Failed(SubtitleFailure(SubtitleErrorKind.INVALID_KEY)), client(none, key = "").search(movie))
        assertTrue(none.requests.isEmpty())
    }

    @Test fun downloadQuotaSaysWhenItResets() {
        val t = FakeTransport { OsResponse(406, fixture("download-quota.json").toByteArray()) }
        val out = client(t).download(1001L, SubtitleKeep.CACHE)
        assertEquals(DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.QUOTA, 1_798_599_600_000L)), out)
        assertEquals(1, t.requests.size) // no file request after a refusal
        assertEquals(1_798_599_600_000L, OpenSubtitlesLogic.parseResetUtc("2026-12-30T03:00:00.000Z"))
        assertNull(OpenSubtitlesLogic.parseResetUtc("soon"))
        // A 200 without a link but with nothing remaining is the quota too; other 4xx with remaining ≤ 0 as well.
        assertEquals(DownloadAnswer.Failed(SubtitleFailure(SubtitleErrorKind.QUOTA, null)), OpenSubtitlesLogic.parseDownload(200, "{\"remaining\":0}"))
        assertEquals(SubtitleFailure(SubtitleErrorKind.QUOTA, null), OpenSubtitlesLogic.failureOf(400, "{\"remaining\":-1}"))
        assertEquals(SubtitleFailure(SubtitleErrorKind.SERVER), OpenSubtitlesLogic.failureOf(429, "{\"message\":\"Throttle limit reached\"}"))
        assertEquals(DownloadAnswer.Link("https://x/f.srt", null, null), OpenSubtitlesLogic.parseDownload(200, "{\"link\":\"https://x/f.srt\"}"))
    }

    @Test fun downloadRejectsWhatIsNotASubtitle() {
        val t = FakeTransport { r -> if (r.url.endsWith("/download")) OsResponse(200, fixture("download-ok.json").toByteArray()) else OsResponse(200, "<html>Not found</html>".toByteArray()) }
        assertEquals(DownloadOutcome.Failed(SubtitleFailure(SubtitleErrorKind.BAD_FILE)), client(t).download(7L, SubtitleKeep.CACHE))
    }

    // ---------- cache by file id ----------

    @Test fun aDownloadedSubtitleIsCachedByFileIdAndNeverSpendsQuotaAgain() {
        val t = FakeTransport { r -> if (r.url.endsWith("/download")) OsResponse(200, fixture("download-ok.json").toByteArray()) else OsResponse(200, srt.toByteArray()) }
        val c = client(t)
        val first = c.download(1001L, SubtitleKeep.CACHE) as DownloadOutcome.Saved
        assertEquals("srt", first.format)
        assertEquals("1001.srt", first.file!!.name)
        assertEquals(srt, first.text())
        assertEquals(2, t.requests.size)
        val again = c.download(1001L, SubtitleKeep.CACHE) as DownloadOutcome.Saved
        assertEquals(first.file, again.file)
        assertEquals(2, t.requests.size) // served from the cache
        assertEquals(first.file, c.cache.cached(1001L))
        assertNull(c.cache.cached(9999L))
    }

    @Test fun incognitoKeepsNoLastingCopy() {
        val t = FakeTransport { r -> if (r.url.endsWith("/download")) OsResponse(200, fixture("download-ok.json").toByteArray()) else OsResponse(200, srt.toByteArray()) }
        val c = client(t)
        val session = c.download(5L, SubtitleKeep.SESSION) as DownloadOutcome.Saved
        assertEquals("session", session.file!!.parentFile!!.name)
        c.cache.clearSession()
        assertNull(c.cache.cached(5L))
        val none = c.download(6L, SubtitleKeep.NONE) as DownloadOutcome.Saved
        assertNull(none.file)
        assertEquals(srt, none.text())
        assertNull(c.cache.cached(6L))
    }

    @Test fun legacyEncodingsBecomeUtf8() {
        val latin1 = byteArrayOf(0x4F, 0x6C, 0xE1.toByte()) // "Olá" in Windows-1252
        assertArrayEquals("Olá".toByteArray(Charsets.UTF_8), OpenSubtitlesLogic.toUtf8(latin1))
        val bom = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + "Olá".toByteArray(Charsets.UTF_8)
        assertArrayEquals("Olá".toByteArray(Charsets.UTF_8), OpenSubtitlesLogic.toUtf8(bom))
        val utf16 = byteArrayOf(0xFF.toByte(), 0xFE.toByte()) + "Olá".toByteArray(Charsets.UTF_16LE)
        assertArrayEquals("Olá".toByteArray(Charsets.UTF_8), OpenSubtitlesLogic.toUtf8(utf16))
        assertEquals("vtt", OpenSubtitlesLogic.formatOf("WEBVTT\n\n00:01.000 --> 00:02.000\nHi".toByteArray()))
        assertEquals("srt", OpenSubtitlesLogic.formatOf(srt.toByteArray()))
        assertTrue(OpenSubtitlesLogic.looksLikeSubtitle(srt.toByteArray(), "srt"))
        assertFalse(OpenSubtitlesLogic.looksLikeSubtitle("WEBVTT".toByteArray(), "vtt"))
    }

    // ---------- the side-loaded track ----------

    @Test fun subtitleConfigurationMimeLanguageAndLabel() {
        val s = OpenSubtitlesLogic.trackSpec(1001L, "srt", "pt-br", "Português (BR)")
        assertEquals(SubtitleTrackSpec("opensubtitles:1001", "application/x-subrip", "pt-BR", "Português (BR) · OpenSubtitles.com"), s)
        assertEquals("text/vtt", OpenSubtitlesLogic.trackSpec(2L, "vtt", "en", "English").mimeType)
        assertEquals("en", OpenSubtitlesLogic.trackSpec(2L, "vtt", "en", "English").language)
        // Media3 prefixes the ids of merged sources ("1:…"): still the same track.
        assertTrue(OpenSubtitlesLogic.matchesTrack("1:opensubtitles:1001", null, s))
        assertTrue(OpenSubtitlesLogic.matchesTrack("opensubtitles:1001", null, s))
        assertTrue(OpenSubtitlesLogic.matchesTrack(null, "Português (BR) · OpenSubtitles.com", s))
        assertFalse(OpenSubtitlesLogic.matchesTrack("1:opensubtitles:10011", "Português", s))
    }

    // ---------- what the web app sends ----------

    @Test fun subtitleSearchFromThePlayRequestIsValidated() {
        val json = """{"live":false,"index":0,"items":[{"key":"xtvod:1","title":"Matrix","url":"https://h/m.mp4","detail":"Legendado",
            "subtitleSearch":{"params":{"tmdb_id":"603","type":"movie","user_id":"9","query":null},"languages":["pt-br","EN","xx"],
            "chosen":{"fileId":1003,"language":"pt-br","release":"Matrix.1080p","format":"srt"}}}]}"""
        val item = PlayRequest.parse(json).items[0]
        assertEquals("Legendado", item.detail)
        val s = item.subtitleSearch!!
        assertEquals(mapOf("tmdb_id" to "603", "type" to "movie"), s.params)
        assertEquals(listOf("pt-br", "en"), s.languages)
        assertEquals(ChosenSubtitle(1003L, "pt-br", "Matrix.1080p", "srt"), s.chosen)
        // Nothing to search with, or no type: no search. No languages: Brazil, Portugal, English, Spanish.
        assertNull(SubtitleSearch.parse(JSONObject("""{"params":{"type":"movie"},"languages":["en"]}""")))
        assertNull(SubtitleSearch.parse(JSONObject("""{"params":{"tmdb_id":"603"}}""")))
        assertEquals(listOf("pt-br", "pt-pt", "en", "es"), SubtitleSearch.parse(JSONObject("""{"params":{"query":"x","type":"movie"}}"""))!!.languages)
        assertNull(ChosenSubtitle.parse(JSONObject("""{"fileId":1,"language":"pt-br","format":"ass"}""")))
        assertNull(PlayRequest.parse("""{"live":true,"index":0,"items":[{"key":"c","title":"C","url":"https://h/c.m3u8"}]}""").items[0].subtitleSearch)
    }

    @Test fun theChoiceIsReportedToTheWebApp() {
        val chosen = PlayerEvents.subtitle("xtep:2", ChosenSubtitle(77L, "pt-br", "X.S01E02", "srt"))!!
        assertEquals("subtitle", chosen.getString("type"))
        assertEquals("xtep:2", chosen.getString("item"))
        assertEquals(77L, chosen.getLong("fileId"))
        assertEquals("X.S01E02", chosen.getString("release"))
        val off = PlayerEvents.subtitle("xtep:2", null)!!
        assertTrue(off.getBoolean("off"))
        assertNull(PlayerEvents.subtitle("", null))
        assertTrue(PlayerEvents.script(off)!!.contains("__nexusSubtitleChoice"))
        // A newer choice for the same item replaces the older one in the queue.
        val queue = PlayerEvents.append(PlayerEvents.append(null, chosen), off)
        assertEquals(1, PlayerEvents.parse(queue).size)
    }

    @Test fun answersToThePage() {
        val r = SubtitleResult(1L, "en", "R", 3L, false, true, "f.srt")
        val search = OpenSubtitlesLogic.searchAnswer("sub1", listOf(r))
        assertEquals("sub1", search.getString("id"))
        assertTrue(search.getBoolean("ok"))
        assertEquals(1L, search.getJSONArray("results").getJSONObject(0).getLong("fileId"))
        assertTrue(search.getJSONArray("results").getJSONObject(0).getBoolean("machineTranslated"))
        val fail = OpenSubtitlesLogic.failureAnswer("sub2", SubtitleFailure(SubtitleErrorKind.QUOTA, 5L))
        assertEquals("quota", fail.getString("error"))
        assertEquals(5L, fail.getLong("resetAt"))
        assertNotNull(OpenSubtitlesLogic.fileAnswer("sub3", 1L, "WEBVTT", "vtt").optJSONObject("file"))
    }
}
