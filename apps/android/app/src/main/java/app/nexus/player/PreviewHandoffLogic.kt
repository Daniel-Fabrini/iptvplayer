package app.nexus.player

/*
 * Pure rules of the preview → full-screen handoff (no Android dependencies, unit-tested on the JVM).
 * When the viewer opens the channel being previewed, the already-prepared preview ExoPlayer is handed to
 * PlayerActivity instead of being released and the stream loaded again (PreviewHandoff holds it in between).
 */

/** What a player's data source was built with: a handed-off player is only reused for the same stream and HTTP identity. */
data class HandoffKey(val url: String, val userAgent: String?, val referrer: String?, val headers: Map<String, String>)

object PreviewHandoffLogic {
    /** The preview has something worth handing over: a player that is loading or playing (not failed / stopped). */
    fun canOffer(hasPlayer: Boolean, state: PreviewState, paused: Boolean): Boolean =
        hasPlayer && !paused && (state == PreviewState.LOADING || state == PreviewState.PLAYING)

    /**
     * The full player adopts the offered player only for the same stream and HTTP identity, for live TV, and
     * only when the viewer's settings need nothing the preview player was not built with (decoder choice,
     * custom buffer). Anything else: the offered player is released and the stream loaded normally.
     */
    fun accepts(offered: HandoffKey?, wanted: HandoffKey?, live: Boolean, catchup: Boolean, decoderAuto: Boolean, customBuffer: Boolean): Boolean =
        offered != null && wanted != null && offered == wanted && live && !catchup && decoderAuto && !customBuffer

    /** Key of a preview request, with the same User-Agent / Referer precedence the players use. */
    fun keyOf(url: String, prefs: PlayerPrefs, userAgent: String?, referrer: String?): HandoffKey =
        HandoffKey(url, prefs.userAgent ?: userAgent, referrer, prefs.headers)
}
