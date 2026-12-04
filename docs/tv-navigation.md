# TV remote (D-pad) navigation

## Reported problems (13 s video of the TV, Home screen)

Frames at 1 fps show the Home screen on the TV with the top navigation ("Início" active):
focus goes Assistir → Favorito → "Adicione sua lista" correctly, then further Down presses
**scroll the page with no visible focus** through "Canais favoritos" (an empty section with no
controls) and the "Filmes" rail, until focus reappears on "Ver tudo" and later on a "Séries" card.

- **A. Down scrolls like a web page.** Android WebView's built-in spatial navigation scrolls the
  document when it finds no control "close enough" in the arrow's direction (text-only sections,
  controls farther than a viewport away). Our old handler only intervened in four special cases and
  let every other arrow press fall through to the WebView.
- **B. Left/Right in content changes the top tab.** The WebView's spatial navigation treats the
  whole page as one plane: Left/Right at the end of a row / from the hero may pick a top-navigation
  link as the nearest control, and OK then opens that tab.

## Audit (before this change)

| Where | What | Notes |
|---|---|---|
| `apps/mobile/src/layout/remoteNavigation.ts` `installRemoteNavigation` | `document` keydown, arrows only | Handled: first press with nothing focused, topbar → Down, tab bar → Up/Right, poster grid / channel list item by item, text fields. **Everything else fell through to the WebView** (default scroll + engine spatial navigation). |
| `apps/mobile/src/App.tsx` | installs the above on `<main>` | TV top navigation (`.nx-tv-topbar`) and phone `TabBar` have **no** key handlers of their own. |
| `apps/mobile/src/screens/live/GuideGrid.tsx` | React `onKeyDown` on `.epg__scroll` | Claims arrows with `preventDefault()` inside the guide; leaves Up at row 0 / Left on the channel column unhandled. Runs before the document listener (bubbling). |
| `apps/mobile/src/player/PlayerScreen.tsx` | `window` keydown | Player route is outside the shell, so it never competes with the shell controller. |
| `packages/ui` `CheckField` | Enter toggles | Kept. `Inputs.tsx` selector scrolls selected chip with `scrollIntoView({block:'nearest'})`. |
| `packages/ui` `Rail` | plain `div.nx-rail` (overflow-x) | No key handling; WebView scrolled it natively. |
| Dialogs / sheets | native `<dialog>` + `showModal()` | `installSystemBack` (`native/bridge.ts`) closes the top `dialog[open]` on the Android Back key; the browser makes the page behind inert. |
| Android shell `MainActivity` | no `dispatchKeyEvent` override | D-pad keys reach the WebView as `ArrowUp/Down/Left/Right`, OK as `Enter`; Back is mapped to `window.__nexusBack`. `PlayerActivity` (native player) has its own D-pad handling, unaffected. |
| `tabIndex` | only `-1` on hidden file input and on the guide scroller | |
| Scrolling | `.shell__content` is the scroll container; `revealRow` aligned grid rows under `.sticky-top`; no smooth scrolling | |

Conflicts: two controllers (ours + the WebView's spatial navigation) acted on the same key presses,
and whichever did not `preventDefault()` let the WebView scroll.

## Architecture (after)

One document-level controller, `installRemoteNavigation(main)`, owns every arrow press once the remote
is in use (`remoteLikely()`: `window.NexusAndroid` or `(pointer: none)`, or focus already on a shell
control — keyboard users). Touch phones are unaffected: with nothing focused and no remote, arrows
are left alone.

- **Always `preventDefault()`** on arrows it owns, so the WebView never scrolls or moves focus itself.
- **Zones** (`data-nav-zone` or class equivalents):
  - `topbar` (`.nx-tv-topbar`): Left/Right between tabs (no wrap); Down enters the screen (last
    focused control of this screen, else its saved position, else `[data-nav-primary]`, else the first
    visible control); Up does nothing.
  - `main`: nearest control in the direction (axis gap + 2 × sideways offset). Left/Right consider
    only controls on the same line and **never** leave for the top navigation. Up with nothing above
    → the active top tab. Down with nothing below → scroll to the end (trailing text).
  - `rail` (`.nx-rail`): Left/Right stay inside (stop at the ends); Up/Down leave it. Entering a rail
    lands on its remembered item, else its first fully visible item.
  - `grid` (`.poster-grid`, `.vlist`): item by item keeping the column; partial last row; leaving it
    vertically never jumps to a sidebar beside it.
  - `dialog` (`dialog[open]`, `[role=dialog]`, `[aria-modal]`): focus trapped; when it closes (Back
    via `installSystemBack`, Escape, a button) focus returns to the control that opened it.
  - `tabbar` (phone bottom bar / tablet side rail): legacy behaviour kept.
- **Local handlers claim keys** by calling `preventDefault()` in their own keydown handler (React
  handlers run first). The controller skips `defaultPrevented` events. Used by the TV guide grid.
- **Value controls**: `input[type=range]` keeps Left/Right; a `<select>` keeps its arrows only without
  a remote (with a remote, OK opens the picker and arrows move on). Segmented controls / switches are
  buttons: arrows move, OK activates. Text fields: unchanged from a7f6be6 (Up/Down leave, Left/Right
  only at the caret ends).
- **Enter/OK**: native buttons/links/checkboxes activate natively; elements with an interactive
  `role` but no native activation get `click()`.
- **Scrolling**: focus with `preventScroll`, then reveal only if not fully visible: rails scroll
  sideways, `main` scrolls by the smallest amount below the sticky header (+16 px margin), instantly.
- **Route changes**: `remoteRouteChanged()` (called by the shell after each navigation, retried while
  data loads) focuses the restored control on Back (POP) or the screen's primary control
  (`data-nav-primary`, Home's Play) on a new screen — unless the viewer is in the top navigation.
- **Focus ring**: TV media query uses the ivory `--nx-color-semantic-focus-ring` outline (gold stays
  the active-state colour).

## Validating with a real remote

1. Install the APK, open NEXUS. Home: the Play button of the hero has the ivory focus ring.
2. Press Down repeatedly: focus moves Play → Add playlist → section links → first card of each rail;
   the page scrolls only to keep the focused control visible; no Down press scrolls without moving focus
   (except the last one, which reveals the footer text).
3. In the Movies rail press Right/Left: focus moves along the rail and stops at the ends; the top tab
   ("Início") never changes.
4. Press Up until you reach the top navigation; Left/Right now move between tabs; OK opens one; Down
   enters the screen.
5. Live TV: Down through the categories, Right into the channel list, Up/Down per channel, Right to
   the favourite star, Left back. Open the guide and check arrows move through programmes.
6. Cinema / Series: grid keeps the column on Up/Down; OK opens the detail sheet; arrows stay inside
   it; Back closes it and focus returns to the same poster.
7. Settings and sub-screens: Up/Down through options; open a sub-screen, Back returns to the same
   option.
