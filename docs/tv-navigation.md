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

## Auditoria TV 2

Second round of reports from an LG TV (photos + video). Audit of the code **before** the fixes below.

| # | Report | Where it comes from | Cause |
|---|---|---|---|
| 1 | First launch shows "Não foi possível carregar a biblioteca. Verifique a conexão…" with no source | `screens/Splash.tsx` (`usePreload` → `splash.error`), `screens/Home.tsx` (`media.status === 'error'` → `home.loadError` StateView), `screens/VodLibrary.tsx` (`vod.loadError`) | The splash only knows "all loaded" vs "something failed". It never asks whether the viewer **has** a source: an empty library and a failed load end in the same error copy. Any failure of the bundled demo / guide / storage on first run therefore reads as a connection problem. No welcome / onboarding state exists. |
| 1B | After adding a list a completion step ("…foi adicionada" / "Ver TV") | `PairPhone.tsx` `case 'done'` (buttons `pair.openLive`, Sources); `AddSource.tsx` navigates to `/live` | Extra confirmation screen; success goes to Live TV instead of Home. |
| 1C | Real failure message is vague | Splash `splash.errorHint`, Home `media.error.message` (raw English repository text) | No cause (connection / authorisation / source), no "Gerir fontes", raw provider error text. |
| 2 | Home: after going down and back up the hero is hidden | `remoteNavigation.reveal()` | `reveal` scrolls by the *smallest* amount that shows the focused control; returning to the hero's Play button only brings the button into view, the artwork/title above stays scrolled out. |
| 2b | Scroll offset carried over between routes | `App.tsx` / `.shell__content` | `<main>` is shared by every route and never reset; only `VodLibrary` saved its own offset (and restored it on tab switches too). Route changes that are not Back keep the old `scrollTop`. |
| 3 | Movie detail: poster + title + year + rating + empty space, no synopsis | `MediaDetail.tsx` `MovieDetail` in a 480/760 px bottom `Sheet` | Xtream `get_vod_streams` carries no plot for most providers; `get_vod_info` was never called (`XtreamClient` had no `vodInfo`). Sheet is a narrow phone layout, no "Voltar", Play not focused on open (close × focused first). |
| 4 | Series flow | `SeriesDetail` + `SourceManager.loadEpisodes` + core `xtreamEpisodes` | Episodes loaded on demand (good) but episode plot / thumbnail (`info.plot`, `info.movie_image`) and series details (`info` block of `get_series_info`) dropped; season chips are a horizontal `ChipRow` (not a rail zone); after playback the sheet remounts on the default season and focus goes to the close button. |
| 5 | Live TV channel list jumps while navigating | `layout/VirtualList.tsx` | `useLayoutEffect` **without deps** re-measures *the first rendered row* on every render. Rows differ in height (with/without now/next/progress lines, guide still loading), so as the window moves the measured height flips and every row's `translateY` changes: the highlight and rows jump. |
| 5b | Favourite gives inconsistent feedback | `LiveTv.tsx` (`visible` filter), `ChannelRow` | No confirmation; in the Favourites filter un-favouriting removes the focused row immediately → focus lost (body) and the list shifts. |
| 6 | Search field pops the keyboard on Up | `LiveTv` `.live-search`, `VodLibrary` `.vod-toolbar` `SearchField` in the sticky header | The text field is the nearest control above the list/grid, so Up focuses it; on Android TV focusing an editable field opens the IME. |
| 7 | Global | `remoteNavigation.ts` | Text fields are focusable by arrows with no "armed" state; otherwise the single controller is sound (no second controller found: only `GuideGrid` claims keys locally). |

### Fixes (this round)

- **States (1):** `Splash` decides between *welcome* (no own source and nothing loaded: `/welcome`, no error words), *Home* (loaded), and *load error* (an own source failed: cause + "your sources and settings were not deleted" + Tentar novamente / Gerir fontes / Continuar sem carregar). Home shows the same distinction. Add / pair success go straight to Home (completion step removed).
- **Hero (2):** controls inside `[data-nav-scroll-top]` (the Home hero) and the first control of a screen scroll `<main>` to the top. The shell remembers `scrollTop` per history entry: Back restores it, any other navigation starts at the top.
- **Movie detail (3):** `XtreamClient.vodInfo` + `xtreamVodDetails`; `SourceManager.mediaDetails` (memory cache, graceful fallback); wide TV detail panel (poster not cropped, original title, year, genres, rating, duration, synopsis, quality, director/cast), Assistir focused on open, Favorito, Voltar.
- **Series (4):** episodes keep plot / thumbnail / duration; series details from `get_series_info`; season selector is a rail of focusable tabs; the sheet remembers season + episode per series so Back from the player lands on the same episode.
- **Live list (5):** `VirtualList` measures once per list and only grows; rows have a fixed height; favourite toggle announces "Adicionado aos favoritos" / "Removido dos favoritos" (`aria-live` toast) and, in the Favourites filter, an un-favourited channel stays in place until the filter changes (no reorder, no focus loss).
- **Search (6/7):** no text field sits in a navigation zone any more: Live TV / Cinema / Series show a "Pesquisar" button that opens a search sheet on OK; Home has a "Pesquisar" button (channels, programmes, films, series). The controller keeps every text field `readonly` while it is reached with the remote; OK arms it (the keyboard opens only then); Back closes the sheet and focus returns to the button.

### Validating round 2 on a real TV

1. Fresh install (or all own sources removed): the splash leads to "Bem-vindo ao NEXUS" — no error wording; "Adicionar lista", "Configurar pelo celular" (shell with pairing) and, while the demo is on, "Explorar a demonstração".
2. Add a list (form or phone pairing): after the import the app opens **Home** directly; older sources are still in Settings → Sources.
3. Turn the router off and reopen: "Não foi possível carregar suas listas", a likely cause, "Suas fontes e configurações não foram apagadas", and Tentar novamente / Gerenciar fontes / Continuar sem carregar.
4. Home: Down to the last rail, then Up all the way: when Play/Favourite of the hero get focus the whole hero (artwork + title) is visible. Open a movie from a rail, Back: same card focused, same scroll.
5. Cinema: OK on a poster opens the large panel with Assistir focused; synopsis, duration, genres, original title / director / cast when the provider sends them ("O provedor não enviou sinopse…" otherwise). Back closes it on the same poster.
6. Series: OK on a series, Down to the seasons, Left/Right + OK switch season, Down through episodes (the panel scrolls with focus), OK plays; Back from the player reopens the panel on that season with that episode focused.
7. Live TV: hold Down through a long list: the rows and the highlight do not jump; Right to the star, OK: "Adicionado aos favoritos"; in Favoritos, un-favouriting keeps the row (and focus) until the category changes.
8. Search: no text field is reachable with the arrows; "Buscar" opens the search panel, the keyboard opens only after OK on the field; Back closes the panel and focus returns to "Buscar".
