package app.nexus.player

import org.json.JSONObject

/**
 * Per-series audio / subtitle memory (Phase 4.1). Mirror of packages/core/src/trackMemory.ts: the web
 * app sends the remembered choice with each episode request (PlayRequest.series), the player applies it
 * only when a matching track exists, and reports new choices back (PlayerEvents.track →
 * window.__nexusTrackChoice). Pure: no Android types, unit-tested on the JVM.
 */
data class TrackChoice(val language: String? = null, val label: String? = null, val off: Boolean = false) {
    fun toJson(): JSONObject = JSONObject().apply {
        if (off) put("off", true) else { language?.let { put("language", it) }; label?.let { put("label", it) } }
    }

    companion object {
        private val LANGUAGE = Regex("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$")
        const val MAX_LABEL = 120

        fun isValidLanguage(code: String?) = code != null && LANGUAGE.matches(code)

        /** A validated choice, or null when there is nothing usable to remember. */
        fun of(language: String?, label: String?, off: Boolean = false): TrackChoice? {
            if (off) return TrackChoice(off = true)
            val lang = language?.takeIf { isValidLanguage(it) }
            val lbl = label?.trim()?.take(MAX_LABEL)?.takeIf { it.isNotEmpty() }
            return if (lang == null && lbl == null) null else TrackChoice(lang, lbl)
        }

        fun parse(o: JSONObject?): TrackChoice? {
            if (o == null) return null
            if (o.optBoolean("off", false)) return TrackChoice(off = true)
            return of(o.optString("language", "").ifBlank { null }, o.optString("label", "").ifBlank { null })
        }
    }
}

/** A track the current stream offers; `id` is the caller's own index. */
data class TrackOption(val id: Int, val language: String?, val label: String?)

/** The series of an episode request and what was remembered for it. */
data class SeriesTracks(val id: String, val audio: TrackChoice? = null, val subtitle: TrackChoice? = null) {
    companion object {
        const val MAX_ID = 512

        fun parse(o: JSONObject?): SeriesTracks? {
            val id = o?.optString("id", "")?.takeIf { it.isNotBlank() && it.length <= MAX_ID } ?: return null
            return SeriesTracks(id, TrackChoice.parse(o.optJSONObject("audio")), TrackChoice.parse(o.optJSONObject("subtitle")))
        }
    }
}

/** What to do with subtitles for a remembered choice. */
sealed class SubtitlePick {
    object Off : SubtitlePick()
    data class Track(val id: Int) : SubtitlePick()
}

object TrackMemory {
    private fun base(lang: String?) = lang?.lowercase()?.substringBefore('-')
    private fun norm(s: String?) = s?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }

    /**
     * The track for a remembered choice, or null when none matches (keep the global preferences).
     * Exact language tag first, then base language; among several, the same label wins. Without a
     * language an exact label match is required. Never returns an id that is not in [tracks].
     */
    fun pickTrack(tracks: List<TrackOption>, choice: TrackChoice?): Int? {
        if (choice == null || choice.off || tracks.isEmpty()) return null
        val label = norm(choice.label)
        val lang = choice.language?.lowercase()
        if (lang != null) {
            val exact = tracks.filter { it.language?.lowercase() == lang }
            val same = exact.ifEmpty { tracks.filter { base(it.language) == base(lang) } }
            if (same.isEmpty()) return null
            return (label?.let { l -> same.firstOrNull { norm(it.label) == l } } ?: same.first()).id
        }
        if (label == null) return null
        return tracks.firstOrNull { norm(it.label) == label }?.id
    }

    /** Off when the viewer turned subtitles off, a matching track, or null (global preferences). */
    fun pickSubtitle(tracks: List<TrackOption>, choice: TrackChoice?): SubtitlePick? {
        if (choice == null) return null
        if (choice.off) return SubtitlePick.Off
        return pickTrack(tracks, choice)?.let { SubtitlePick.Track(it) }
    }

    /** The choice describing a selected track (null track = subtitles off). */
    fun choiceOf(track: TrackOption?): TrackChoice? =
        if (track == null) TrackChoice(off = true) else TrackChoice.of(track.language, track.label)
}
