package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Faster live starts: TS for Xtream live channels with the HLS fallback, the server memory, and DNS pre-resolution. */
class LiveStreamFormatTest {
    private val hls = "http://panel.example:8080/live/ana%40x/p%2Fw/1234.m3u8"
    private val ts = "http://panel.example:8080/live/ana%40x/p%2Fw/1234.ts"

    // ---------- the TS address ----------

    @Test fun xtreamLiveHlsBecomesTs() {
        assertEquals(ts, LiveStreamFormat.xtreamTsUrl(hls))
        assertEquals("https://h/live/u/p/9.ts", LiveStreamFormat.xtreamTsUrl("https://h/live/u/p/9.M3U8"))
    }

    @Test fun anythingElseIsLeftAlone() {
        assertNull(LiveStreamFormat.xtreamTsUrl(ts)) // already TS
        assertNull(LiveStreamFormat.xtreamTsUrl("http://h/movie/u/p/9.m3u8")) // VOD
        assertNull(LiveStreamFormat.xtreamTsUrl("http://h/timeshift/u/p/60/2026-12-30:10-00/9.m3u8")) // catch-up
        assertNull(LiveStreamFormat.xtreamTsUrl("http://h/live/u/p/9.m3u8?token=x")) // a token: not the address we build
        assertNull(LiveStreamFormat.xtreamTsUrl("http://h/live/channel/index.m3u8")) // other servers
        assertNull(LiveStreamFormat.xtreamTsUrl("http://h/hls/u/p/9.m3u8"))
        assertNull(LiveStreamFormat.xtreamTsUrl("rtmp://h/live/u/p/9.m3u8"))
    }

    @Test fun liveTsAddressesAreRecognisedAfterRedirectsToo() {
        assertTrue(LiveStreamFormat.isLiveTsAddress(ts))
        assertTrue(LiveStreamFormat.isLiveTsAddress("http://10.0.0.5:25461/live/u/p/9.ts?token=abc"))
        assertFalse(LiveStreamFormat.isLiveTsAddress(hls))
        assertFalse(LiveStreamFormat.isLiveTsAddress("http://h/hls/abc/123.ts")) // an HLS segment
        assertFalse(LiveStreamFormat.isLiveTsAddress("http://h/movie/u/p/9.ts"))
    }

    @Test fun serverAndHostNeverCarryThePathOrTheCredentials() {
        assertEquals("panel.example:8080", LiveStreamFormat.serverOf(hls))
        assertEquals("panel.example", LiveStreamFormat.hostOf(hls))
        assertEquals("cdn.example", LiveStreamFormat.hostOf("https://user:secret@CDN.example/live/u/p/1.ts"))
        assertEquals("::1", LiveStreamFormat.hostOf("http://[::1]:80/x"))
        assertEquals("h", LiveStreamFormat.serverOf("http://h/live/u p/x y/1.m3u8")) // unencoded characters: still the host
        assertNull(LiveStreamFormat.hostOf("file:///sdcard/x.ts"))
    }

    // ---------- TS → HLS fallback ----------

    @Test fun opensTsThenTheHlsAddressOnceWhenTsFailsBeforeItsFirstFrame() {
        val f = TsFallback()
        assertEquals(ts, f.addressFor("c1", hls, enabled = true))
        assertTrue(f.onFailure("c1", PlaybackCause.NOT_FOUND, firstFrameShown = false, offline = false))
        // The same opening loads again (the fallback, a decoder switch…): HLS.
        assertEquals(hls, f.addressFor("c1", hls, enabled = true))
        // HLS failing too goes to the normal recovery: no second fallback.
        assertFalse(f.onFailure("c1", PlaybackCause.NOT_FOUND, firstFrameShown = false, offline = false))
        // Another channel starts on TS again.
        assertEquals("http://panel.example:8080/live/ana%40x/p%2Fw/77.ts", f.addressFor("c2", hls.replace("1234", "77"), enabled = true))
    }

    @Test fun noFallbackOncePlayingOfflineForDecoderErrorsOrWhenNotOnTs() {
        val f = TsFallback()
        f.addressFor("c1", hls, enabled = true)
        assertFalse(f.onFailure("c1", PlaybackCause.NETWORK, firstFrameShown = true, offline = false)) // a drop after playing
        f.addressFor("c1", hls, enabled = true)
        assertFalse(f.onFailure("c1", PlaybackCause.NETWORK, firstFrameShown = false, offline = true)) // waits for the network
        assertFalse(f.onFailure("c1", PlaybackCause.DECODER, firstFrameShown = false, offline = false)) // the same in HLS
        assertTrue(f.onFailure("c1", PlaybackCause.SLOW_START, firstFrameShown = false, offline = false))
        // Disabled (remembered address, VOD, catch-up, a server that refuses TS) or not an Xtream live address: as given.
        val g = TsFallback()
        assertEquals(hls, g.addressFor("c1", hls, enabled = false))
        assertFalse(g.onFailure("c1", PlaybackCause.NOT_FOUND, firstFrameShown = false, offline = false))
        assertEquals("http://h/x.m3u8", g.addressFor("c2", "http://h/x.m3u8", enabled = true))
    }

    @Test fun aHandedOverPreviewOnTsKeepsTheFallback() {
        val f = TsFallback()
        f.adopted("c1", hls, ts)
        assertTrue(f.onFailure("c1", PlaybackCause.UNSUPPORTED, firstFrameShown = false, offline = false))
        val g = TsFallback()
        g.adopted("c1", hls, hls) // the preview had already gone back to HLS
        assertFalse(g.onFailure("c1", PlaybackCause.UNSUPPORTED, firstFrameShown = false, offline = false))
    }

    @Test fun firstFrameTellsWhetherTsWorkedOrWasRefused() {
        val f = TsFallback()
        f.addressFor("c1", hls, enabled = true)
        assertEquals(TsOutcome("panel.example:8080", refused = false), f.onFirstFrame("c1"))
        assertNull(f.onFirstFrame("c1"))
        // Refused (404 on TS) and HLS played: the server is reported.
        f.addressFor("c2", hls, enabled = true)
        f.onFailure("c2", PlaybackCause.NOT_FOUND, firstFrameShown = false, offline = false)
        f.addressFor("c2", hls, enabled = true)
        assertEquals(TsOutcome("panel.example:8080", refused = true), f.onFirstFrame("c2"))
        // A passing problem (network) is not a refusal.
        f.addressFor("c3", hls, enabled = true)
        f.onFailure("c3", PlaybackCause.NETWORK, firstFrameShown = false, offline = false)
        f.addressFor("c3", hls, enabled = true)
        assertNull(f.onFirstFrame("c3"))
    }

    @Test fun aServerGetsHlsDirectlyOnlyAfterTwoRefusalsAndForAWeek() {
        val m = TsHostMemory()
        val now = 1_000_000L
        m.record(TsOutcome("s:1", refused = true), now)
        assertFalse(m.refusesTs("s:1", now)) // once can be "too many connections"
        m.record(TsOutcome("s:1", refused = true), now)
        assertTrue(m.refusesTs("s:1", now))
        val back = TsHostMemory.parse(m.serialize())
        assertTrue(back.refusesTs("s:1", now + 1))
        assertFalse(back.refusesTs("s:1", now + TsHostMemory.TTL_MS + 1))
        // TS that plays clears it.
        m.record(TsOutcome("s:1", refused = false), now)
        assertFalse(m.refusesTs("s:1", now))
        assertFalse(TsHostMemory.parse("garbage").refusesTs("s:1", now))
        assertFalse(m.refusesTs(null, now))
    }

    // ---------- DNS pre-resolution ----------

    @Test fun dnsPrewarmOnlyEverLooksUpHostNames() {
        val looked = ArrayList<String>()
        val dns = DnsPrewarm(minIntervalMs = 60_000)
        dns.run(listOf(hls, "http://edge.example:8000/live/ana%40x/p%2Fw/1234.ts?token=abc", hls, null), 0) { looked += it }
        assertEquals(listOf("panel.example", "edge.example"), looked)
        // Never an address: no scheme, path, port, user, password or query reaches the resolver.
        assertTrue(looked.none { it.contains('/') || it.contains(':') || it.contains('@') || it.contains('?') || it.contains("ana") })
        // Not again within a minute; again after.
        dns.run(listOf(hls), 30_000) { looked += it }
        assertEquals(2, looked.size)
        dns.run(listOf(hls), 61_000) { looked += it }
        assertEquals(listOf("panel.example", "edge.example", "panel.example"), looked)
        // Literal addresses need no lookup; a failing lookup is ignored.
        assertTrue(DnsPrewarm().hostsToResolve(listOf("http://10.0.0.5:25461/live/u/p/1.ts", "http://[::1]/x"), 0).isEmpty())
        DnsPrewarm().run(listOf(hls), 0) { throw java.net.UnknownHostException(it) }
    }

    @Test fun previewRequestsCarryIncognito() {
        val r = PreviewRequest.parse("""{"key":"c","title":"C","url":"$hls","incognito":true}""")
        assertTrue(r.incognito)
        assertFalse(PreviewRequest.parse("""{"key":"c","title":"C","url":"$hls"}""").incognito)
    }
}
