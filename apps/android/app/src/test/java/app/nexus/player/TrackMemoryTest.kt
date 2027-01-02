package app.nexus.player

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackMemoryTest {
    private val audio = listOf(
        TrackOption(0, "en", "English"),
        TrackOption(1, "pt-BR", "Português (Brasil)"),
        TrackOption(2, "pt-PT", "Português"),
        TrackOption(3, "en", "English · Commentary"),
    )

    @Test fun picksByLanguageThenLabel() {
        assertEquals(2, TrackMemory.pickTrack(audio, TrackChoice("pt-PT")))
        assertEquals(1, TrackMemory.pickTrack(audio, TrackChoice("pt")))
        assertEquals(3, TrackMemory.pickTrack(audio, TrackChoice("en", "english · commentary")))
        assertEquals(0, TrackMemory.pickTrack(audio, TrackChoice("en", "Other")))
        assertEquals(6, TrackMemory.pickTrack(listOf(TrackOption(5, null, "Dub"), TrackOption(6, null, "Original")), TrackChoice(label = "original")))
    }

    @Test fun neverAppliesAnUnavailableTrack() {
        assertNull(TrackMemory.pickTrack(audio, TrackChoice("es")))
        assertNull(TrackMemory.pickTrack(emptyList(), TrackChoice("en")))
        assertNull(TrackMemory.pickTrack(audio, null))
        assertNull(TrackMemory.pickTrack(audio, TrackChoice()))
        assertNull(TrackMemory.pickTrack(listOf(TrackOption(5, null, "Dub")), TrackChoice(label = "Original")))
    }

    @Test fun subtitlesOffIsAValidChoice() {
        assertEquals(SubtitlePick.Off, TrackMemory.pickSubtitle(audio, TrackChoice(off = true)))
        assertEquals(SubtitlePick.Track(1), TrackMemory.pickSubtitle(audio, TrackChoice("pt-BR")))
        assertNull(TrackMemory.pickSubtitle(audio, TrackChoice("fr")))
        assertNull(TrackMemory.pickSubtitle(audio, null))
    }

    @Test fun choiceOfSelectedTrack() {
        assertEquals(TrackChoice("pt-BR", "Português (Brasil)"), TrackMemory.choiceOf(audio[1]))
        assertEquals(TrackChoice(off = true), TrackMemory.choiceOf(null))
        assertNull(TrackMemory.choiceOf(TrackOption(0, "???", " ")))
        assertEquals(TrackChoice(label = "Original"), TrackMemory.choiceOf(TrackOption(0, "und!", "Original")))
    }

    @Test fun parsesSeriesFromRequest() {
        val s = SeriesTracks.parse(JSONObject("""{"id":"xtseries:7","audio":{"language":"en","label":"English"},"subtitle":{"off":true}}"""))!!
        assertEquals("xtseries:7", s.id)
        assertEquals(TrackChoice("en", "English"), s.audio)
        assertEquals(TrackChoice(off = true), s.subtitle)
        assertNull(SeriesTracks.parse(JSONObject("""{"id":""}""")))
        assertNull(SeriesTracks.parse(null))
        assertNull(SeriesTracks.parse(JSONObject("""{"id":"x","audio":{"language":"bad code"}}"""))!!.audio)
    }

    @Test fun requestCarriesSeriesAndFrameRate() {
        val r = PlayRequest.parse(
            """{"live":false,"index":0,"items":[{"key":"e1","url":"https://x/e1.mp4"}],"series":{"id":"s1","subtitle":{"language":"pt"}},"prefs":{"autoFrameRate":"always"}}""",
        )
        assertEquals(SeriesTracks("s1", null, TrackChoice("pt")), r.series)
        assertEquals(AutoFrameRate.ALWAYS, r.prefs.autoFrameRate)
        val plain = PlayRequest.parse("""{"index":0,"items":[{"key":"a","url":"https://x/a.m3u8"}],"prefs":{"autoFrameRate":"bogus"}}""")
        assertNull(plain.series)
        assertEquals(AutoFrameRate.OFF, plain.prefs.autoFrameRate)
    }

    @Test fun trackAndZapEvents() {
        val e = PlayerEvents.track("s1", TrackChoice("en"), TrackChoice(off = true))!!
        assertEquals("s1", e.getString("seriesId"))
        assertTrue(e.getJSONObject("subtitle").getBoolean("off"))
        assertTrue(PlayerEvents.script(e)!!.contains("__nexusTrackChoice"))
        assertNull(PlayerEvents.track("", TrackChoice("en"), null))
        assertNull(PlayerEvents.track("s1", null, null))
        // A newer choice for the same series replaces the older one in the queue.
        var q = PlayerEvents.append(null, e)
        q = PlayerEvents.append(q, PlayerEvents.track("s1", TrackChoice("pt"), TrackChoice(off = true))!!)
        assertEquals(1, PlayerEvents.parse(q).size)

        val z1 = PlayerEvents.zap(850, start = true, seq = 1)!!
        val z2 = PlayerEvents.zap(1200, start = false, seq = 2)!!
        assertEquals("start", z1.getString("kind"))
        assertTrue(PlayerEvents.script(z2)!!.contains("__nexusZap"))
        assertEquals(2, PlayerEvents.parse(PlayerEvents.append(PlayerEvents.append(null, z1), z2)).size)
        assertNull(PlayerEvents.zap(-1, false, 3))
        assertNull(PlayerEvents.zap(PlayerEvents.MAX_ZAP_MS + 1, false, 3))
    }

    @Test fun liveGuideRouteIsAllowed() {
        assertTrue(ReminderLogic.isAllowedRoute("/live"))
        assertFalse(ReminderLogic.isAllowedRoute("/live/x"))
        assertFalse(ReminderLogic.isAllowedRoute("/settings"))
    }
}
