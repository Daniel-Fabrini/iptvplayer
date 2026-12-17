package app.nexus.player

import androidx.media3.exoplayer.ExoPlayer

/**
 * Process-level holder for the preview player while it moves from PreviewPlayer (MainActivity) to
 * PlayerActivity. Holds at most one player; whoever takes it owns it (and must release it). UI thread only.
 */
object PreviewHandoff {
    private var held: Pair<ExoPlayer, HandoffKey>? = null

    /** PreviewPlayer gives up [player] (already detached from its view and listener). Replaces (releases) any older one. */
    fun offer(player: ExoPlayer, key: HandoffKey) {
        clear()
        held = player to key
    }

    /** The held player when [accept] says it fits; otherwise it is released and null returned. */
    fun take(accept: (HandoffKey) -> Boolean): ExoPlayer? {
        val (player, key) = held ?: return null
        held = null
        if (accept(key)) return player
        player.release()
        return null
    }

    /** Releases a player nobody took (e.g. the full player never opened). */
    fun clear() {
        held?.first?.release()
        held = null
    }
}
