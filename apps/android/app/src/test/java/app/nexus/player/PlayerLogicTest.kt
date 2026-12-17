package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ErrorClassificationTest {
    @Test fun attributesHttpFailuresToTheProvider() {
        assertEquals(PlaybackCause.ACCESS_DENIED, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 401))
        assertEquals(PlaybackCause.ACCESS_DENIED, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 403))
        assertEquals(PlaybackCause.NOT_FOUND, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 404))
        assertEquals(PlaybackCause.NOT_FOUND, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 410))
        assertEquals(PlaybackCause.SERVER_ERROR, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 503))
        assertEquals(PlaybackCause.SERVER_ERROR, classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, null))
        assertEquals(PlaybackCause.BAD_MANIFEST, classifyPlaybackError(MediaErrorCodes.PARSING_MANIFEST_MALFORMED, null))
        assertEquals(PlaybackCause.BAD_MANIFEST, classifyPlaybackError(MediaErrorCodes.IO_INVALID_HTTP_CONTENT_TYPE, null))
        for (c in listOf(PlaybackCause.ACCESS_DENIED, PlaybackCause.NOT_FOUND, PlaybackCause.SERVER_ERROR, PlaybackCause.BAD_MANIFEST)) {
            assertEquals(ErrorSource.PROVIDER, c.source)
        }
        assertFalse(PlaybackCause.ACCESS_DENIED.recoverable)
        assertFalse(PlaybackCause.NOT_FOUND.recoverable)
        assertTrue(PlaybackCause.SERVER_ERROR.recoverable)
    }

    @Test fun networkPlayerAndUnknown() {
        assertEquals(PlaybackCause.NETWORK, classifyPlaybackError(MediaErrorCodes.IO_NETWORK_CONNECTION_FAILED, null))
        assertEquals(PlaybackCause.NETWORK, classifyPlaybackError(MediaErrorCodes.IO_NETWORK_CONNECTION_TIMEOUT, null))
        assertEquals(PlaybackCause.NETWORK, classifyPlaybackError(MediaErrorCodes.TIMEOUT, null))
        assertEquals(PlaybackCause.DECODER, classifyPlaybackError(MediaErrorCodes.DECODER_INIT_FAILED, null))
        assertEquals(PlaybackCause.DECODER, classifyPlaybackError(MediaErrorCodes.DECODING_FAILED, null))
        assertEquals(PlaybackCause.UNSUPPORTED, classifyPlaybackError(MediaErrorCodes.DECODING_FORMAT_UNSUPPORTED, null))
        assertEquals(PlaybackCause.UNSUPPORTED, classifyPlaybackError(MediaErrorCodes.PARSING_CONTAINER_UNSUPPORTED, null))
        assertEquals(PlaybackCause.UNSUPPORTED, classifyPlaybackError(6004, null)) // DRM
        assertEquals(PlaybackCause.BEHIND_LIVE_WINDOW, classifyPlaybackError(MediaErrorCodes.BEHIND_LIVE_WINDOW, null))
        assertEquals(PlaybackCause.UNKNOWN, classifyPlaybackError(MediaErrorCodes.UNSPECIFIED, null))
        assertEquals(ErrorSource.PLAYER, PlaybackCause.UNSUPPORTED.source)
        assertEquals(ErrorSource.NETWORK, PlaybackCause.NETWORK.source)
    }
}

class RecoveryPlannerTest {
    @Test fun retriesWithBackoffThenGivesUp() {
        val p = RecoveryPlanner(maxRetries = 3, baseMs = 1000, capMs = 4000)
        assertEquals(RecoveryAction.Retry(1000, 1, 3), p.onError(PlaybackCause.NETWORK, offline = false))
        assertEquals(RecoveryAction.Retry(2000, 2, 3), p.onError(PlaybackCause.SERVER_ERROR, offline = false))
        assertEquals(RecoveryAction.Retry(4000, 3, 3), p.onError(PlaybackCause.STREAM_ENDED, offline = false))
        assertEquals(RecoveryAction.GiveUp(PlaybackCause.NETWORK), p.onError(PlaybackCause.NETWORK, offline = false))
        p.healthy()
        assertEquals(RecoveryAction.Retry(1000, 1, 3), p.onError(PlaybackCause.NETWORK, offline = false))
    }

    @Test fun definitiveErrorsAreNotRetried() {
        val p = RecoveryPlanner()
        assertEquals(RecoveryAction.GiveUp(PlaybackCause.ACCESS_DENIED), p.onError(PlaybackCause.ACCESS_DENIED, offline = false))
        assertEquals(RecoveryAction.GiveUp(PlaybackCause.UNSUPPORTED), p.onError(PlaybackCause.UNSUPPORTED, offline = true))
        assertEquals(0, p.attempts)
    }

    @Test fun offlineWaitsForTheNetworkWithoutSpendingRetries() {
        val p = RecoveryPlanner(maxRetries = 2)
        repeat(5) { assertEquals(RecoveryAction.WaitForNetwork, p.onError(PlaybackCause.NETWORK, offline = true)) }
        assertEquals(0, p.attempts)
    }

    @Test fun decoderReprepareThenSwitchThenGiveUp() {
        val p = RecoveryPlanner()
        assertEquals(RecoveryAction.ReprepareDecoder, p.onError(PlaybackCause.DECODER, offline = false))
        assertEquals(RecoveryAction.SwitchDecoder, p.onError(PlaybackCause.DECODER, offline = false))
        assertEquals(RecoveryAction.GiveUp(PlaybackCause.DECODER), p.onError(PlaybackCause.DECODER, offline = false))
    }

    @Test fun behindLiveWindowSeeksToTheEdgeAFewTimesThenRetries() {
        val p = RecoveryPlanner(maxRetries = 1, maxLiveEdgeSeeks = 2)
        assertEquals(RecoveryAction.SeekToLiveEdge, p.onError(PlaybackCause.BEHIND_LIVE_WINDOW, offline = false))
        assertEquals(RecoveryAction.SeekToLiveEdge, p.onError(PlaybackCause.BEHIND_LIVE_WINDOW, offline = false))
        assertTrue(p.onError(PlaybackCause.BEHIND_LIVE_WINDOW, offline = false) is RecoveryAction.Retry)
        assertTrue(p.onError(PlaybackCause.BEHIND_LIVE_WINDOW, offline = false) is RecoveryAction.GiveUp)
    }
}

class NumberEntryTest {
    @Test fun collectsUpToFiveDigitsAndCommits() {
        val e = NumberEntry()
        assertFalse(e.isOpen)
        listOf(1, 2, 3, 4, 5).forEach { assertTrue(e.press(it)) }
        assertFalse(e.press(6)) // max 5 digits
        assertEquals("12345", e.digits)
        assertEquals(12345, e.commit())
        assertFalse(e.isOpen)
    }

    @Test fun backspaceRemovesDigitsAndClosesWhenEmpty() {
        val e = NumberEntry()
        e.press(4); e.press(2)
        assertTrue(e.backspace())
        assertEquals("4", e.digits)
        assertFalse(e.backspace())
        assertNull(e.commit())
    }

    @Test fun zeroIsNotAChannel() {
        val e = NumberEntry()
        e.press(0); e.press(0)
        assertNull(e.commit())
        e.press(0); e.press(7)
        assertEquals(7, e.commit())
        assertFalse(e.press(10))
    }

    @Test fun findsNumbersOnlyInsideTheScopedList() {
        val scoped = listOf(1, 5, null, 123)
        assertEquals(3, indexOfChannelNumber(scoped, 123))
        assertEquals(-1, indexOfChannelNumber(scoped, 2)) // channel 2 exists elsewhere but not in this list
    }
}

class ZapControllerTest {
    @Test fun rapidPressesCollapseIntoOneSwitch() {
        val z = ZapController(delayMs = 400)
        assertEquals(6, z.press(current = 5, delta = 1, size = 10, now = 0))
        assertEquals(7, z.press(current = 5, delta = 1, size = 10, now = 100))
        assertEquals(8, z.press(current = 5, delta = 1, size = 10, now = 200))
        assertNull(z.poll(now = 500)) // last press at 200: due at 600
        assertEquals(8, z.poll(now = 600))
        assertNull(z.poll(now = 700))
        assertFalse(z.pending)
    }

    @Test fun wrapsAroundAndCanBeCancelled() {
        val z = ZapController()
        assertEquals(9, z.press(0, -1, 10, 0))
        assertEquals(0, z.press(0, +1, 10, 10))
        z.cancel()
        assertNull(z.poll(10_000))
        assertEquals(0, wrapIndex(10, 10))
        assertEquals(9, wrapIndex(-1, 10))
    }
}

class GuideTest {
    private val a = GuideProgramme("A", 1_000, 2_000)
    private val b = GuideProgramme("B", 2_000, 3_000)
    private val c = GuideProgramme("C", 3_000, 4_000)

    @Test fun nowNextAndLater() {
        val g = guideAt(listOf(c, a, b), 1_500)
        assertEquals(a, g.now)
        assertEquals(b, g.next)
        assertEquals(listOf(c), g.later)
        assertEquals(0.5f, g.progress, 0.001f)
    }

    @Test fun gapAndEmptyGuideInventNothing() {
        val g = guideAt(listOf(c), 2_500)
        assertNull(g.now)
        assertEquals(c, g.next)
        val empty = guideAt(emptyList(), 0)
        assertNull(empty.now); assertNull(empty.next); assertTrue(empty.later.isEmpty())
    }
}

class LiveWindowTest {
    @Test fun dvrOnlyWithARealSeekableWindow() {
        assertTrue(hasDvrWindow(live = true, dynamic = true, seekable = true, windowDurationMs = 3_600_000))
        assertFalse(hasDvrWindow(live = true, dynamic = true, seekable = true, windowDurationMs = 30_000)) // a short HLS sliding window
        assertFalse(hasDvrWindow(live = true, dynamic = true, seekable = false, windowDurationMs = 3_600_000))
        assertFalse(hasDvrWindow(live = false, dynamic = false, seekable = true, windowDurationMs = 3_600_000))
        assertTrue(isBehindLive(60_000))
        assertFalse(isBehindLive(12_000))
    }

    @Test fun autoplayNextOnlyForVodWithANextItem() {
        assertEquals(1, nextAutoplayIndex(live = false, autoNext = true, index = 0, size = 3))
        assertNull(nextAutoplayIndex(live = false, autoNext = true, index = 2, size = 3))
        assertNull(nextAutoplayIndex(live = false, autoNext = false, index = 0, size = 3))
        assertNull(nextAutoplayIndex(live = true, autoNext = true, index = 0, size = 3))
    }
}

class PlayerPrefsTest {
    @Test fun parsesAndValidates() {
        val p = PlayerPrefs.parse(
            JSONObject(
                """{"buffer":{"minMs":5000,"maxMs":30000,"playbackMs":1000},"userAgent":"VLC/3","decoder":"software",
                   "audioLanguage":"pt","subtitleLanguage":"en-GB","subtitles":false,"aspect":"fill","numberTimeoutMs":3000,
                   "externalPlayer":"direct","headers":{"X-Token":"abc","Bad Name":"x","Host":"evil","X-Inject":"a\r\nb"}}""",
            ),
        )
        assertEquals(BufferMs(5000, 30000, 1000, 2000), p.buffer)
        assertEquals("VLC/3", p.userAgent)
        assertEquals(DecoderPreference.SOFTWARE, p.decoder)
        assertEquals(DecoderPreference.HARDWARE, p.decoder.fallback())
        assertEquals("pt", p.audioLanguage)
        assertEquals("en-GB", p.subtitleLanguage)
        assertFalse(p.subtitles)
        assertEquals(AspectPref.FILL, p.aspect)
        assertEquals(3000L, p.numberTimeoutMs)
        assertEquals(ExternalPlayerMode.DIRECT, p.externalPlayer)
        assertEquals(mapOf("X-Token" to "abc"), p.headers)
    }

    @Test fun invalidValuesFallBackToDefaults() {
        val p = PlayerPrefs.parse(JSONObject("""{"buffer":{"minMs":1000,"maxMs":500,"playbackMs":1},"decoder":"turbo","aspect":"?","numberTimeoutMs":99999,"userAgent":"a\nb","audioLanguage":"<script>"}"""))
        assertNull(p.buffer)
        assertEquals(DecoderPreference.AUTO, p.decoder)
        assertEquals(AspectPref.AUTO, p.aspect)
        assertEquals(5000L, p.numberTimeoutMs)
        assertNull(p.userAgent)
        assertNull(p.audioLanguage)
        assertEquals(BufferMs.LIVE_DEFAULT, p.bufferFor(live = true))
        assertEquals(PlayerPrefs.DEFAULT, PlayerPrefs.parse(null))
    }

    @Test fun bufferRespectsMedia3Invariants() {
        val clamped = BufferMs.of(2000, 2000, 10_000)!! // playback can never exceed the minimum buffer
        assertEquals(2000, clamped.playbackMs)
        assertEquals(2000, clamped.rebufferMs)
        assertNull(BufferMs.of(2000, 2000, 20_000))
        val ok = BufferMs.of(2000, 2000, 2000)!!
        assertTrue(ok.playbackMs <= ok.minMs && ok.rebufferMs <= ok.minMs && ok.maxMs >= ok.minMs)
        assertNull(BufferMs.of(70_000, 80_000, 1000))
        assertNull(BufferMs.of(10_000, 130_000, 1000))
    }

    @Test fun localeTags() {
        assertEquals("pt-BR", normalizeLocaleTag("pt-br"))
        assertEquals("pt-PT", normalizeLocaleTag("pt"))
        assertEquals("en", normalizeLocaleTag("en-US"))
        assertEquals("es", normalizeLocaleTag("es-MX"))
        assertNull(normalizeLocaleTag("fr"))
        assertNull(normalizeLocaleTag(null))
    }
}

class PlayRequestExtrasTest {
    @Test fun parsesLogoProgrammesAndPrefs() {
        val r = PlayRequest.parse(
            """{"live":true,"index":0,"autoNext":false,"locale":"pt-BR","prefs":{"aspect":"stretch"},
               "items":[{"key":"a","title":"A","url":"https://x/a.m3u8","logo":"https://x/a.png",
               "programmes":[{"title":"Late","start":3000,"stop":4000},{"title":"News","start":1000,"stop":2000},{"title":"","start":1,"stop":2},{"title":"Bad","start":5,"stop":4}]},
               {"key":"b","url":"https://x/b.m3u8","logo":"javascript:alert(1)"}]}""",
        )
        assertEquals("https://x/a.png", r.items[0].logo)
        assertNull(r.items[1].logo)
        assertEquals(listOf("News", "Late"), r.items[0].programmes.map { it.title })
        assertTrue(r.items[1].programmes.isEmpty())
        assertEquals(AspectPref.STRETCH, r.prefs.aspect)
        assertEquals("pt-BR", r.locale)
        assertFalse(r.autoNext)
    }

    @Test fun oldRequestsStillParse() {
        val r = PlayRequest.parse("""{"live":false,"index":0,"items":[{"key":"m","title":"M","url":"https://x/m.mp4"}],"startAt":42.5}""")
        assertEquals(PlayerPrefs.DEFAULT, r.prefs)
        assertEquals(42.5, r.startAtSec!!, 0.0)
        assertNull(r.locale)
    }

    @Test fun refusesOversizedRequests() {
        val big = "x".repeat(PlayRequest.MAX_CHARS + 1)
        assertTrue(runCatching { PlayRequest.parse(big) }.isFailure)
    }
}

class PlayerEventsTest {
    @Test fun queuesAndReplacesProgressPerKey() {
        var q: String? = null
        q = PlayerEvents.append(q, PlayerEvents.progress("ep1", 1000, 60_000)!!)
        q = PlayerEvents.append(q, PlayerEvents.progress("ep2", 5000, 60_000)!!)
        q = PlayerEvents.append(q, PlayerEvents.progress("ep1", 9000, 60_000)!!)
        q = PlayerEvents.append(q, PlayerEvents.pref("externalPlayer", "direct"))
        val events = PlayerEvents.parse(q)
        assertEquals(3, events.size)
        assertEquals(listOf("ep2", "ep1", "externalPlayer"), events.map { it.getString("key") })
        assertEquals(9000L, events[1].getLong("positionMs"))
        assertNull(PlayerEvents.progress("x", 10, 0))
        assertTrue(PlayerEvents.parse("not json").isEmpty())
    }

    @Test fun scriptQuotesTheEventAndChecksTheHandler() {
        val s = PlayerEvents.script(PlayerEvents.progress("a\"</script>", 1, 2)!!)!!
        assertTrue(s.contains("typeof window.__nexusProgress!=='function'"))
        assertFalse(s.contains("</script>"))
        assertNull(PlayerEvents.script(JSONObject().put("type", "other")))
    }

    @Test fun queueIsBounded() {
        var q: String? = null
        repeat(80) { q = PlayerEvents.append(q, PlayerEvents.progress("k$it", 1, 2)!!) }
        assertEquals(PlayerEvents.MAX_EVENTS, PlayerEvents.parse(q).size)
    }
}

class CatchupFailureTest {
    @Test fun explainsArchiveFailuresSpecifically() {
        assertEquals(CatchupFailure.REFUSED, catchupFailure(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 403)))
        assertEquals(CatchupFailure.GONE, catchupFailure(classifyPlaybackError(MediaErrorCodes.IO_BAD_HTTP_STATUS, 404)))
        assertEquals(CatchupFailure.TIMEOUT, catchupFailure(PlaybackCause.SLOW_START))
        assertEquals(CatchupFailure.TIMEOUT, catchupFailure(PlaybackCause.NETWORK))
        assertEquals(CatchupFailure.SERVER, catchupFailure(PlaybackCause.SERVER_ERROR))
        assertNull(catchupFailure(PlaybackCause.DECODER))
        assertNull(catchupFailure(PlaybackCause.UNSUPPORTED))
    }

    @Test fun playRequestCarriesTheCatchupFlag() {
        assertTrue(PlayRequest.parse("""{"live":false,"index":0,"catchup":true,"items":[{"key":"a","url":"https://x/a.ts"}]}""").catchup)
        assertFalse(PlayRequest.parse("""{"index":0,"items":[{"key":"a","url":"https://x/a.ts"}]}""").catchup)
    }
}
