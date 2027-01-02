package app.nexus.player

import org.junit.Assert.assertEquals
import org.junit.Test

class PanelKeyLogicTest {
    private fun a(key: PanelKey, focus: PanelFocus = PanelFocus.LIST, sel: Int = 5, cur: Int = 5, n: Int = 67) =
        panelKeyAction(key, focus, sel, cur, n)

    @Test fun upAndDownMoveOneRowInsideTheList() {
        assertEquals(PanelAction.SelectRow(6), a(PanelKey.DOWN))
        assertEquals(PanelAction.SelectRow(4), a(PanelKey.UP))
    }

    @Test fun endsStopInsideThePanel() {
        assertEquals(PanelAction.Consume, a(PanelKey.DOWN, sel = 66))
        assertEquals(PanelAction.FocusClose, a(PanelKey.UP, sel = 0))
    }

    @Test fun leftRightReachTheCloseButtonAndBack() {
        assertEquals(PanelAction.FocusClose, a(PanelKey.RIGHT))
        assertEquals(PanelAction.Consume, a(PanelKey.LEFT))
        assertEquals(PanelAction.SelectRow(5), a(PanelKey.LEFT, PanelFocus.CLOSE))
        assertEquals(PanelAction.SelectRow(5), a(PanelKey.DOWN, PanelFocus.CLOSE))
        assertEquals(PanelAction.Consume, a(PanelKey.UP, PanelFocus.CLOSE))
        assertEquals(PanelAction.Consume, a(PanelKey.RIGHT, PanelFocus.CLOSE))
        assertEquals(PanelAction.Close, a(PanelKey.OK, PanelFocus.CLOSE))
    }

    @Test fun okActivatesTheSelectedRow() {
        assertEquals(PanelAction.Activate(9), a(PanelKey.OK, sel = 9))
    }

    @Test fun noSelectionFallsBackToThePlayingChannel() {
        assertEquals(PanelAction.SelectRow(13), a(PanelKey.DOWN, sel = -1, cur = 12))
        assertEquals(PanelAction.Activate(12), a(PanelKey.OK, sel = -1, cur = 12))
    }

    @Test fun focusOutsideIsPulledBackAndOtherKeysPassThrough() {
        for (k in listOf(PanelKey.UP, PanelKey.DOWN, PanelKey.LEFT, PanelKey.RIGHT, PanelKey.OK)) {
            assertEquals(PanelAction.SelectRow(5), a(k, PanelFocus.OUTSIDE))
        }
        assertEquals(PanelAction.PassThrough, a(PanelKey.OTHER))
        assertEquals(PanelAction.PassThrough, a(PanelKey.OTHER, PanelFocus.OUTSIDE))
    }

    @Test fun initialRowIsThePlayingChannel() {
        assertEquals(12, panelInitialRow(12, 67))
        assertEquals(66, panelInitialRow(99, 67))
        assertEquals(-1, panelInitialRow(0, 0))
    }
}
