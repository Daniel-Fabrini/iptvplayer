package app.nexus.player

/** Where D-pad focus is inside an open side panel (channel list / mini-guide). */
enum class PanelFocus { LIST, CLOSE, OUTSIDE }

/** Remote keys a side panel cares about; everything else is ignored while it is open. */
enum class PanelKey { UP, DOWN, LEFT, RIGHT, OK, OTHER }

/** What the player does with a key while a panel is open. */
sealed class PanelAction {
    /** Select (and focus) this list row, scrolling it into view. */
    data class SelectRow(val index: Int) : PanelAction()
    object FocusClose : PanelAction()
    /** OK on a row: zap to it (or just close when it is the playing channel). */
    data class Activate(val index: Int) : PanelAction()
    object Close : PanelAction()
    /** Swallow the key: never let it reach the player controls underneath. */
    object Consume : PanelAction()
    /** Not a panel key (media keys, Back, digits): normal handling. */
    object PassThrough : PanelAction()
}

/**
 * D-pad inside an open side panel. The panel traps focus: up/down move one row (stopping at the ends; up from
 * the first row reaches the close button), left/right toggle between the list and the close button, OK zaps
 * or closes. Focus that somehow sits outside the panel is pulled back to the list. Keys never fall through to
 * the PlayerView, whose controller would otherwise show and seek on D-pad.
 * [selected] is the list's selected row (-1 when none), [current] the playing channel.
 */
fun panelKeyAction(key: PanelKey, focus: PanelFocus, selected: Int, current: Int, count: Int): PanelAction {
    if (key == PanelKey.OTHER) return PanelAction.PassThrough
    if (count <= 0) return if (key == PanelKey.OK && focus == PanelFocus.CLOSE) PanelAction.Close else PanelAction.Consume
    val row = if (selected in 0 until count) selected else current.coerceIn(0, count - 1)
    return when (focus) {
        PanelFocus.OUTSIDE -> PanelAction.SelectRow(row)
        PanelFocus.CLOSE -> when (key) {
            PanelKey.OK -> PanelAction.Close
            PanelKey.DOWN, PanelKey.LEFT -> PanelAction.SelectRow(row)
            else -> PanelAction.Consume
        }
        PanelFocus.LIST -> when (key) {
            PanelKey.UP -> if (row > 0) PanelAction.SelectRow(row - 1) else PanelAction.FocusClose
            PanelKey.DOWN -> if (row < count - 1) PanelAction.SelectRow(row + 1) else PanelAction.Consume
            PanelKey.RIGHT -> PanelAction.FocusClose
            PanelKey.LEFT -> PanelAction.Consume
            PanelKey.OK -> PanelAction.Activate(row)
            PanelKey.OTHER -> PanelAction.PassThrough
        }
    }
}

/** Row focused when a panel opens: the playing channel. */
fun panelInitialRow(current: Int, count: Int): Int = if (count <= 0) -1 else current.coerceIn(0, count - 1)
