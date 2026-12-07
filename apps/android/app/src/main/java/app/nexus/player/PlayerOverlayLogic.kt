package app.nexus.player

/** What the player is doing, as reported by PlayerActivity from Media3 events. */
enum class StatusKind { NONE, LOADING, BUFFERING, RECONNECTING, RECOVERING, OFFLINE, PAUSED }

/** Where the status is shown: nowhere, as the centred loader, or as a discreet chip at the top. */
enum class StatusPlacement { HIDDEN, CENTER, CHIP }

data class StatusOverlay(val placement: StatusPlacement, val spinner: Boolean, val controllerAllowed: Boolean)

/**
 * One rule for what is shown over the video (docs/tv-navigation.md, Auditoria TV 3 #3). Before, the
 * loader was always centred, exactly where Media3's play/pause control appears, and a key press during
 * loading showed the controls on top of it.
 *
 *  - an error panel is open: no status, no controls (the panel has Retry / Back);
 *  - before the first frame of the current item (opening, channel switch, a stall or reconnect before it
 *    started): the centred loader with the channel name, and NO playback controls (nothing to pause);
 *  - once it played: buffering / reconnecting / offline are a discreet chip at the top, controls usable;
 *  - paused: a discreet chip without spinner;
 *  - playing: nothing.
 */
fun statusOverlay(kind: StatusKind, started: Boolean, errorShown: Boolean): StatusOverlay = when {
    errorShown -> StatusOverlay(StatusPlacement.HIDDEN, spinner = false, controllerAllowed = false)
    kind == StatusKind.NONE -> StatusOverlay(StatusPlacement.HIDDEN, spinner = false, controllerAllowed = true)
    kind == StatusKind.PAUSED -> StatusOverlay(StatusPlacement.CHIP, spinner = false, controllerAllowed = true)
    !started -> StatusOverlay(StatusPlacement.CENTER, spinner = true, controllerAllowed = false)
    else -> StatusOverlay(StatusPlacement.CHIP, spinner = true, controllerAllowed = true)
}

/**
 * Statuses that are over once the player is actually playing (frames advancing). Media3 does not always
 * report BUFFERING -> READY in an order that cleared the chip (0.9.9: "Carregando o vídeo…" stayed on a
 * playing video after a zap), so onIsPlayingChanged(true) clears these too. Reconnect / recovery / offline
 * are left to their own flows.
 */
fun clearsWhenPlaying(kind: StatusKind): Boolean = kind == StatusKind.PAUSED || kind == StatusKind.BUFFERING || kind == StatusKind.LOADING
