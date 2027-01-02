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
| `apps/mobile/src/screens/live/GuideGrid.tsx` (replaced in Module 5 by `screens/guide/EpgGrid.tsx`, see "TV guide grid" below) | React `onKeyDown` on `.epg__scroll` | Claims arrows with `preventDefault()` inside the guide; leaves Up at row 0 / Left on the channel column unhandled. Runs before the document listener (bubbling). |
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
  - `topbar` (`.nx-tv-topbar`, the Module 0 app header): Left/Right across every control of the row
    (For you, Live, Movies, Series, Guide, Sports, search, Settings, profile; no wrap); Down enters the
    screen (last focused control of this screen, else its saved position, else `[data-nav-primary]`,
    else the first visible control); Up does nothing. "Up to the top" lands on the current entry
    (`aria-current="page"`: a tab, or the Settings button on Settings / Sources screens) when it is laid out.
  - `main`: nearest control in the direction (axis gap + 2 × sideways offset). Left/Right consider
    only controls on the same line and **never** leave for the top navigation. Up with nothing above
    → the active top tab. Down with nothing below → scroll to the end (trailing text); Left/Right with
    nothing that way while that scroll left the focused control out of view → show it again.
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
  Pages marked `data-nav-snap` (the Movies / Series details pages) never have a block cut in half by the top edge,
  right under the app header: their blocks are the children of the marked elements (a nested `data-nav-snap` stands
  for its own children: the episode rows). Going up, the block above the focused one comes into view whole too;
  going down, a block the edge would cut scrolls away entirely; a page too short for that gains the room at its end.
  Every other screen keeps the smallest scroll.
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

## Auditoria TV 3

Third round of reports from a real LG / Android TV. Photos and video were not available to this audit:
every cause below was found by reading the code and reproducing in Chromium (Playwright, 960×540 CSS px,
`pointer: none`) or in Vitest. Nothing here has been validated on the physical TV yet.

| # | Report | Where | Cause |
|---|---|---|---|
| 1 | Right then Left jumps to the row above (Home rails, Cinema / Series grids) | `remoteNavigation.nearestInDirection` (Left/Right fallback), `moveInCollection` edges | Left/Right geometry accepted **any** candidate whose box overlapped the focused one by a single pixel (`yGap === 0`) and scored only the horizontal gap; ties went to DOM order, i.e. the upper row. Reproduced: grid row 2 → Left lands on the nearest genre of the sidebar (any overlap) → Right lands on the first card of row 1. A focused card grown by `scale()` overlaps the row above by a few pixels and makes the same mistake possible inside free layouts. Up/Down used `r.bottom <= a.top + 1`, so the grown focused card could not even reach the row above. At the edge of a grid row the fallback was the same unconstrained geometry. |
| 2a | Home: top cards partly hidden behind the top bar | `remoteNavigation.reveal` | Reveal scrolled by the smallest amount to show the focused **card** only, 16 px under the top edge of `<main>` — the rail's title stayed hidden and the card (with its 1.04 scale, ring and glow) sat right under the top bar and its 36 px shadow. The scroll container is already below the TV top bar (it is a flex item, not an overlay); the problem was what was revealed, not the header height. |
| 2b | Home: Up from lower sections lands on an "X" | `Home.tsx` (`vod-rail-remove` on Continue watching / favourite channel cards), `remoteNavigation.move` / `railMemory` | The "remove" × of each rail card is a separate focusable inside the rail. Entering a rail vertically picked "its remembered item, else its first fully visible focusable": a card scrolled half out on the left still has its × fully visible, so the × was chosen; and Right from a card onto its × made the rail remember the ×. Closed sheets render nothing (`Sheet` mounts its body only while open), so no hidden dialog button was involved. |
| 3 | Player: "Carregando…" over the central pause control | `PlayerActivity` (`nx_status` centred in `activity_player.xml` while Media3's controller, whose play/pause is also centred, can be shown), web `PlayerScreen` (`.player__status` spinner centred under `.player__center`) | One overlay was used for every non-playing state (loading, buffering, reconnecting, offline) and the controls were never told about it: a key press during loading showed the controller on top of the loader. No separate states for loading vs buffering vs paused. |
| 4 | Startup: "Não foi possível carregar suas listas" (stored data could not be read), Retry works | `DataContext.usePreload`, `Resource.load`, `Splash.tsx`, `storage/idb.ts` | **Reproduced in Vitest.** (a) The splash judged the library as soon as the first reads returned. On every launch something forces a reload *while those reads run*: the logo directory finishing (`DataProvider` reloads channels), the start-up sync of the refresh scheduler, the demo retirement (`emit()`). `Resource.load(true)` during a read queues another read (`again`) that starts right after the first one ends, so the splash saw `channels: loading` — not success, but no error either — and `failureCause(undefined)` classified it as **storage** ("stored data could not be read"). Retry worked because by then nothing was pending. The error was shown while a read was still pending. (b) Secondary, in `idb.ts`: a connection closed by the WebView (`close` / `versionchange`) made the next `db.transaction()` throw `InvalidStateError`; a transient open failure (`UnknownError`) or `blocked` was not retried and `blocked` stayed cached. (c) The technical cause was never logged. |
| 5A | Series detail slow to open | `SourceManager.loadEpisodes` / `mediaDetails` | Opening a series made **two** `get_series_info` calls (details and episodes, not shared), then decrypted the whole VOD catalogue, re-encrypted it with the new episodes, wrote it back and called `emit()` — which made `DataProvider` reload **channels, guide and catalogue** (tens of thousands of items decrypted again on the main thread) before the episodes could show. |
| 5B | "No episodes" shown before episodes arrive | `MediaDetail.SeriesDetail` / `useEpisodes` | The hook went back to `idle` when the request resolved, but the episodes were read from `item.episodes`, which only changes after the full catalogue reload of 5A: in between, "idle + no episodes" rendered "no episodes". No distinction between loading, loaded, truly empty, failure and invalid response. |
| 5C/D | Seasons/episodes and detail panel cut off | `vod.css` detail sheet | Season tabs showed no episode counts; the sheet body scrolls but the long episode list and the header shared one column on TV. (Layout reviewed in Chromium at 960×540.) |
| 6 | Sidebar ↔ grid | `VodLibrary` / `LiveTv` sidebars had no zone | Sidebars were plain buttons reached by geometry: Left from the grid went to whichever genre overlapped, Right came back to whichever card overlapped (see 1), Up/Down inside the sidebar could leave it sideways. |
| 7 | No quick way back to the top tabs | `bridge.handleSystemBack` | Back with nothing open went straight to history back / exit; the only way to the tabs from deep in a list was pressing Up row by row. |
| 8 | Performance | see "Performance (round 3)" below | Measured with a generated catalogue: see the numbers there. Main cost found: series open (5A). |

### Fixes (round 3)

- **Rows (1):** Left/Right consider only candidates on the same line (one box's vertical centre inside the
  other's band — centres do not move with `scale()`), scored by horizontal gap + 4× centre offset. Up/Down
  use centres with tolerance, so a scaled focused card still reaches its neighbours. At the end of a grid
  row nothing happens; Left from the first column goes to the sidebar's **active** filter; another control
  of the same item (a channel's star) is still reachable.
- **Sidebar (6):** `data-nav-zone="sidebar"` (Cinema, Series, Live TV categories): Up/Down walk the filters,
  Up from the first goes straight to the active tab of the top navigation (never back up through the
  list beside it, which is scrolled under the sticky column; even when the column itself is scrolled), Left does nothing, Right enters the collection beside it on the item
  the viewer left (else its first visible item). OK applies the filter and focus stays on the filter.
- **Home (2):** rails sit in `data-nav-section` blocks revealed as a whole (title + rail, 16 px margin);
  the × buttons are `data-nav-secondary`: still reachable with Right from their card, but never the landing
  point of a vertical move and never remembered by the rail.
- **Back to the tabs (7):** see "Quick access to the top navigation".

- **Player (3):** one overlay state (`player/overlayState.ts`, Kotlin `PlayerOverlayLogic.statusOverlay`):
  before the first frame a centred loader with the title and NO controls; after it, buffering /
  reconnecting / paused are a discreet chip at the top and the controls stay usable; an error shows only
  the error panel (controller disabled). JVM tests: `PlayerOverlayLogicTest`.
- **Start-up error (4):** reproduced (mock provider, 3/3 cold starts on f315fa3): a reload queued during
  the splash's first read (logo directory, start-up sync) left a resource "loading" when the splash
  checked it, which was classified as a storage error. The splash now awaits `Resource.settled()`;
  IndexedDB retries a closed connection / transient open failure once and records the technical cause
  (`console.warn [nexus/idb]`). Tests: `test/tv3.test.tsx`, `storage/idb.test.ts`.
- **Series (5):** details and episodes share ONE `get_series_info` (deduplicated, cached, sealed save in
  the background); episodes notify only media listeners (channels/guide are not reloaded). The panel opens
  with list data at once; loading / empty / provider error / invalid response are separate states with
  Retry; season tabs show counts; Play takes focus once enabled.
- **Performance (8):** start-up decryption (`secretBox.unb64`) used a per-character string build that blocked
  the main thread ~1.2 s with large lists; it is a plain byte loop now.

### Performance (round 3)

Reproducible: `npm run build && node scripts/perf/tv-perf.cjs` (mock provider: 20 000 channels,
10 000 movies, 3 000 series, 300 ms series-info delay; Chromium 960×540, `pointer: none`). Same machine,
baseline = f315fa3 built from a worktree with `DIST=`.

| Measure | Before (f315fa3) | After |
| --- | --- | --- |
| Cold start outcome (3 runs) | load-error screen 3/3 | Home 3/3 |
| Cold start to first Home card | n/a (error) | 1.64–1.69 s (bound by the 1.6 s splash minimum; data ready ~0.43 s) |
| Stored reads (channels/media/epg) | ~1.5 s | 0.32–0.37 s |
| Longest main-thread task at start | 1.2–1.4 s | 0.24–0.27 s |
| Import of the source | ~2.3 s | ~2.2 s |
| Open a series: panel | — | ~30–40 ms |
| Open a series: episodes listed | ~2.18 s, 2 requests | ~0.82 s, 1 request |
| Reopen the same series | — | ~33 ms, 0 requests |

Not measured: React render counts. Numbers are from desktop Chromium; a TV WebView is slower in absolute
terms.

### Performance (round 4): D-pad scrolling on a throttled CPU

Reproducible: `npm run build && node scripts/perf/tv-nav-perf.cjs` (mock provider: 20 000 channels,
21 000 movies, 3 000 series, generated artwork on every item — 600×900 posters, 400×400 logos —
`--images 1`; Chromium 960×540, `pointer: none`, **CPU throttled 6×** to approximate a TV box). For each
screen the first item is focused and an arrow is held (one key every 120 ms). `stepMs` = key press → focus
moved and two frames painted; long tasks = main-thread tasks > 50 ms during the run; dropped frames =
frames missed against 60 Hz. `PROFILE=<scenario>` adds a CPU profile (build with `--minify false`).

Causes found (CPU profiles):
1. **Live TV list**: `formatTime` built a new `Intl.DateTimeFormat` for every row on every scroll step
   (2–3 per row, ~1.7 s of self time in a 60-step run). Formatters (time/date/number/plural/display names)
   are now cached per locale.
2. **Cinema / Series grids**: `loading="lazy"` lets Chromium start every image within ~1250–2500 px, so each
   revealed page fetched and decoded dozens of full-size posters at once (288 image requests in 11 steps).
   Artwork now gets its `src` only within 240 px of the viewport, at most 6 load at once (newest first;
   cards scrolled away are dropped), and TMDB-style URLs ask for card-sized images (`w342`/`w185`).
3. Grid **stuck on "Mostrar mais"**: the reveal observer cannot see past the scrolling container, so holding
   Down stopped on the button after 11 rows; focusing one of the last cards now reveals the next page.
4. **Blur on TV GPUs**: the sticky toolbar blurred the grid scrolling under it (`backdrop-filter`) and each
   logo card drew a blurred copy of the logo (`.nx-art__logo-bg`): both off on wide screens; the focus glow
   no longer animates (only the transform does); off-screen grid items use `content-visibility: auto`.
5. A full scan of 21k titles for demo items on every grid render is memoised.

| Scenario (6× CPU) | Before: median / p95 step | Before: long tasks | Before: dropped frames | After: median / p95 step | After: long tasks | After: dropped frames |
| --- | --- | --- | --- | --- | --- | --- |
| Live list, 60 × Down | 59 / 94 ms | 6 (335 ms) | 155 | 34–38 / 42–66 ms | 0 | 15–43 |
| Cinema grid, 30 × Down | 29 / 113 ms, **stuck after 11 moves** | 12 (970 ms) | 164 (288 images) | 40–45 / 129–137 ms, 30 moves | 3–7 (346–677 ms) | 97–138 (130 images) |
| Series grid, 20 × Down | 26 / 97 ms | 1 (79 ms) | 31 | 34–36 / 152–180 ms | 1–2 (152–166 ms) | 43–58 |
| Home rail, 20 × Right | 26 / 38 ms | 0 | 2 | 25–28 / 34–38 ms | 0 | 2–3 |

The remaining Cinema/Series long tasks are the page reveals (48 new cards) as Down approaches the end of
what is rendered. Numbers are from desktop Chromium with CPU throttling; GPU cost (blur, image decode on a
TV SoC) is not emulated, so the TV box must still be checked by hand.

### Validating round 3 on a real TV

1. Cold start with a large list (kill the app, reopen) several times: Home must open, never the
   "Não foi possível carregar suas listas" screen. If it appears, `adb logcat | grep nexus/idb` gives the cause.
2. Grids (Cinema, Séries, TV): Left/Right never change row; Left from the first column lands on the active filter.
3. Home: Up/Down never land on a × button; the focused card is never under the header.
4. Player: opening shows only the loader with the title; a stall during playback shows the chip, controls work.
5. Series: open one on a slow provider — "A carregar episódios" first, then the list; Back → tab → Down restores focus.

### Quick access to the top navigation (round 3)

One mechanism, the Android **Back** key (`handleSystemBack` → `remoteBack`):

1. An open panel / sheet / dialog closes first (unchanged).
2. Otherwise, on a top-level screen (Início, TV, Cinema, Séries, Definições) with focus inside the screen
   and the screen scrolled or focus below its first line, Back moves focus to that screen's tab in the top
   navigation. Nothing scrolls; the position is kept.
3. Down from the tab returns to the same control. Left/Right change tabs; each screen restores its last
   position when the viewer comes back to it.
4. Back again (focus already in the top navigation), Back at the top of a screen, or Back on a sub-screen
   keeps its usual meaning (history back / leave the app).

Arrows are not involved, so it never conflicts with them.

### Live TV channel preview ("Pré-visualização de canais")

Code: `apps/mobile/src/screens/live/preview.ts` (controller), `LivePreview.tsx` (stage + phone preview),
`LiveHero.tsx` (TV preview hero), Android `PreviewPlayer.kt` / `PreviewLogic.kt`. Setting: Definições → Leitor →
Pré-visualização de canais (on by default; off = no video, the hero still shows the channel and its guide).

- **TV (wide, remote), Module 2:** the screen fits under the app header and does not scroll; a toolbar (search,
  country, TV guide, reminders, filters) over the categories and the list, and the preview hero on the right
  from top to bottom. The list scrolls on its own (`remoteNavigation.ts` reveals a row inside its own scroller,
  keeping half a row of what follows in view). The hero is an `aside` zone: Right from a row lands on **Watch
  now**, Left from the hero returns to that row, Up / Down move between its actions and its schedule (Up next /
  Later → programme details: reminder, catch-up), Up from it reaches the header. Focus resting on a row selects
  it at once (hero) and after 1 s starts the preview (moving on cancels it and stops any running one); **OK**
  opens the full-screen player at once; hold OK / Menu opens the row options.
- **Phone:** the first tap on a card previews it at the top of the screen (pinned with the category chips; the
  toolbar scrolls away above it); a second tap on the same card, or a tap on the video, opens full screen.
  Long-press still opens the card menu.
- The video is one native Media3 player placed over the WebView at the rect the page reports
  (`previewRect`, CSS px × devicePixelRatio, once per animation frame). It is hidden while any `<dialog>` is open
  and released before the full-screen player starts (single-connection providers), when leaving Live TV and
  when the app is paused. Locked channels are never previewed. In a browser only the logo and guide are shown.

## Regression: Up from the category column walked back through the list (LG TV)

Live TV / Cinema / Series at 1920×1080, list scrolled far down → Left → Up on the first category needed one
Up per row of the list (and the header) to reach the top tabs. Cause: in `remoteNavigation.ts`, Up past the
first sidebar item fell back to geometry (`nearestInDirection` over `<main>`). The column and the header are
sticky, so the rows scrolled up beside / under them are geometrically "above" and were picked one by one; the
same happened from the header's search / sort controls. Not caused by `RailItem` (the markup keeps
`data-nav-zone="sidebar"`, and the pre-`cd4b894` build reproduces the same walk). Fix: Up from the first
sidebar item focuses the top navigation's active tab directly; Up from a control outside a collection never
lands on rows of a collection that follows it in the document. Tests: `src/test/tv-rail-up.test.tsx`.

## Remote walk (Module 0 adjustments)

Reproducible smoke test of the whole shell with arrow keys only: `npm run build && node scripts/qa/remote-walk.cjs`
(Playwright + python3, like the perf scripts). On a 960×540 `pointer: none` Chromium it adds the mock provider,
seeds two favourite channels and a film in progress, then walks Home, Live, Movies, Series, Guide, Sports,
Settings and its sub-screens, Sources, a movie and a series detail sheet and the TV search: Down to the end of
each screen with sideways bursts (rails, grids, channel rows, the filter column), Up back into the app header,
Left/Right across the header and Down into the screen again. After every key press focus must be on a control
(never `<body>`), inside the viewport and visibly ringed; Down that cannot move while the screen still scrolls,
or Up that cannot reach the header, is reported as a trap. Exit code 1 on any finding.

`live-remote` (Module 2) adds Live TV's own paths with the same checks: focus on the first row when the screen
opens, 30 rows down and back (the list scrolls, the screen does not), Right into the preview hero and across its
actions and schedule, Left back to the same row, Up through the toolbar to the header's tab, Left into the
categories and back, the options sheet (Menu key) and the country sheet, each returning focus where it was.

Findings and fixes of the first run:

- **Player settings in a browser: Down from Back did nothing (trap).** The options sit in a `<fieldset disabled>`
  (only the Android player honours them); its buttons matched `button:not([disabled])` and were picked as
  targets, but cannot take focus. Candidates now use `:disabled`, so the controller skips them and Down scrolls
  the read-only options into view instead.
- Guide: a long programme focused near the right edge is wider than the space left; it is revealed from its
  start (the ring continues past the edge). Counted as visible by the walk (start edge inside, a large part shown).
- Every other screen: focus always visible and inside the viewport, Up always reaches the header's active tab,
  Down from the header returns to the last control used.

Module 1 (Home redesign) walk:

- **Rails: the card at the right edge stayed cut off.** `reveal()` scrolled a rail by the bare minimum, and the
  rail's `scroll-snap-type: x mandatory` snapped it straight back to the previous item, so every card reached at the
  right edge showed only part of itself (and of its ring). The rail now scrolls to the next snap position that shows
  the whole card (and the previous one going left).
- **Guide: a long programme starting in the right half** is now brought in from its start (before, only ~160 px of a
  2-hour programme and its ring were on screen until its start reached the last 120 px).
- Home hero: Up from any card of the first rail lands on Play (the hero is a `data-nav-entry` block; geometry alone
  picked the nearest indicator under the right-hand cards); Right from Details lands on the current indicator.

Module 3 (Movies) — `movies-remote` walk and remote behaviour:

- **Catalogue (rails).** Opening Movies focuses the hero's Play (Home's hero, `data-nav-entry`). Up: the toolbar
  (search · categories · sort · filters, `data-nav-scroll-top`), Up again: the header's "Movies" tab; Down returns.
  Down from the hero enters the first rail; every rail is a `data-nav-section` (title + posters revealed together)
  whose posters move sideways keeping the focused card whole. Rails mount four at a time as focus reaches the last
  ones (IntersectionObserver for touch scrolling). Movies rails scroll sideways instantly: with the remote's
  auto-repeat a smooth scroll lagged behind and the focused card went off screen while Right was held.
- **Grid.** "See all" (a rail's header or its last tile), a category, a sort or a filter shows the poster grid
  (`data-nav-zone="grid"`, PAGE_SIZE 48, the next page revealed REVEAL_AHEAD cards before the end) with the category
  column (`data-nav-zone="sidebar"`) on its left: Left from the first column lands on the active category, Right
  returns to the poster left. A focused poster's ring is no longer clipped by the grid's `content-visibility`.
- **Sheets** (categories, sort, filters, add to list, manage list): focus inside (the first choice; with no lists,
  the name field, which opens the keyboard only on OK); Back / Escape return focus to the button that opened them.
- **Details page** (full page, `?item=`): Play / Resume focused on open; Right across the actions; Down: synopsis +
  cast (one focus stop, only when there is a cast and no notice with its own buttons) → photos (OK opens a
  full-screen viewer: Left / Right, Back returns to the photo) → "You might also like"; Up back. Trailer: a
  full-screen layer with YouTube's privacy-enhanced player, focus stays on its close button (keys never go into the
  embedded page), Back / Escape close it and return to the Trailer button. Back from the player lands on Resume;
  Back (or Escape) from the page returns to the catalogue on the card that opened it, at the same scroll position.

Module 4 (Series) — `series-remote` walk and remote behaviour:

- **Catalogue.** The Movies catalogue, for series (same hero, toolbar, rails, grid with the category column, sheets,
  view memory; the Series grid no longer clips the focused poster's ring: `content-visibility` is off there too).
  Continue watching holds one card per series (its episode in progress, "T2 E5 · Faltam 12 min"); OK resumes it in
  the player. The hero's Play continues the next episode; a series whose episodes are not known yet loads them
  first (one `get_series_info`) and plays the first once the catalogue holds them (its page when there are none).
- **Details page** (full page, `?item=`, replaces the old sheet): Continue / Play focused on open (or the first
  action until the episodes are known, then Continue takes focus if the viewer has not moved); Right across the
  actions. Down: the **season pills** (`data-nav-zone="rail"` and `data-nav-entry`: entered on the season shown,
  whichever pill is nearest; moving onto a pill shows that season) → the **episodes** (`data-nav-zone="grid"`, one
  per row, `data-nav-remember`; Down / Up move row by row and reveal the next 24 rows 6 before the end; Right: the
  episode's watched tick, Left back) → the director and cast block → photos → "You might also like". Up from the
  first episode returns to the season shown. "Mark season as watched" ends the title line of the episodes (reached
  Up from an episode's tick or Down from the right-hand actions) and is in every episode's options.
- **Episode options**: hold OK, the Menu key or a long-press on an episode opens a sheet (Play / Resume, Watch from
  the start, Mark as watched, Mark earlier episodes as watched, Mark season as watched); focus starts on Play, Back
  returns to the episode.
- **Player continuity**: OK on an episode (or Continue) opens `/player/episode/:id`; Back lands on the page with
  focus on that episode (on its season), or on the episode watched last when the player went on to the next ones by
  itself; after Continue, on Continue. Back (or Escape) from the page returns to the card that opened it.
- **Home** rails now scroll sideways instantly, as Movies and Series do: the smooth scroll lagged behind the
  remote's auto-repeat and the focused card went off screen for a moment (step check: 9 of 15 quick Right presses
  before, 0 after). Home's series cards and the hero's Details open the series page; Back returns to them.
- **Header edge (details pages, Movies and Series).** The smallest scroll used to leave the "Episodes" title row,
  the actions or a row of photos half hidden under the app header (text cut through the middle). Both pages are now
  `data-nav-snap`: on the seasons and the first episodes the "Episodes" title and the seasons are whole below the
  header; deeper, they scroll away whole (episode rows likewise); coming back up, the block above the focused one
  is shown whole (back on the first episode: the title and the seasons again). Phones (touch) are unchanged.

## TV guide grid (Module 5)

`screens/guide/EpgGrid.tsx` is the one place besides the controller that claims keys (React `onKeyDown` on
`.guide-grid__scroll`, `preventDefault()` on what it handles; the document listener skips those):

- Left / Right: the previous / next cell of the row (programmes, holes in the guide, the single "no information" cell
  of a channel without guide). Past the right edge the window moves by time, by half hours, instantly. Left from the
  earliest programme in view goes to the row's channel; Left on the channel goes back in time (an hour a press, to
  the start of the guide: two hours ago, or the first catch-up day); Right enters the programmes at the window's time.
- Up / Down: the cell of the next channel at the same moment (the moment focus stands for is kept, so moving through
  channels never drifts to each programme's start). Up from the first row is not claimed: the controller moves to
  the toolbar above, then to the header's "Guide" tab. Down from the toolbar is claimed by the toolbar and lands on
  the selected cell (`focusSelected`). Page / Channel up and down move a screenful of channels.
- OK on the programme on air (or a cell without listings) plays the channel; on another programme it opens the
  details; holding OK, Menu or a long press opens the details (a channel: its options). A tap opens the details.
- Scrolling: the offsets are computed from the model (`guideModel.ts`: time → x, row → y) and set directly; the
  rows and the programmes drawn are the ones overlapping the window plus a margin (virtualised both ways), so a key
  step never reads layout and renders only the new window. The selected cell carries `data-nav-primary`: the
  controller's route focus and Down from the header land on it.
- Back from the player returns to the same channel and programme (`guideMemory`, memory only).


## Search and profile panel (Module 7)

`screens/search/SearchScreen.tsx` (route `/search`, opened by the app header's search button, which is the header's
current entry there) and `layout/ProfilePanel.tsx` (opened by the header avatar).

- **Search, TV:** the app header stays on top; on the left the search field and the on-screen keyboard
  (`SearchKeyboard.tsx`: A–Z, 0–9, Space, Delete, Clear), pinned while the results on the right scroll with the screen
  (their sections are `data-nav-section`, revealed whole). A fresh visit focuses the key "A"; the keyboard claims its
  arrows itself (`preventDefault`, like the guide grid) and keeps the column across rows. OK types; the remote's number
  keys and a hardware keyboard type wherever focus is on the screen. Up from the keyboard's top row: the search field
  (locked read-only by the controller; OK opens the system keyboard, with voice input where the TV offers it); Up from
  the field: the header's search button. Right past the last column (or Down past the last row) enters the results on
  the result focused last, else the first card. Left from a rail's first card (or a grid's first column) returns to the
  key used last; Up from the first line of results reaches the header's search button. The chips (Tudo / Canais /
  Filmes / Séries / Pessoas / Programas, only kinds with results) switch between the rails and a grid of one kind.
- **Back:** a part of a screen marked `data-nav-back` may take Back for its own step first: `remoteBack` dispatches a
  cancelable `nexus:back` event on the focused control. The search uses it so that Back (and Escape) from the results
  returns to the keyboard; Back from the keyboard leaves the search (history back) and focus returns to the header's
  search button. A person's titles (`/search?person=`) are a history entry: Back returns to the results on the
  person's card. Back from a title or a channel opened from the results lands on the same card, the query kept (memory
  only, per profile: `searchSession.ts`).
- **Profile panel:** a modal `<dialog>` anchored under the avatar: focus starts on the first item, Up / Down move
  through the items (the controller's dialog zone), Back / Escape close it and focus returns to the avatar. Leaving a
  child profile shows a PIN step inside the panel (`switchProfile`, attempt limiter unchanged).
- **Walks:** `search` (generic), `search-remote` and `profiles-remote` in `scripts/qa/remote-walk.cjs`.

## Settings, parental controls and sources (Module 9)

Every settings, parental and sources screen is built from the shared primitives in `screens/settings/SettingsKit.tsx`
(page scaffold, section + card group, rows: navigation / value / toggle / choice / destructive, form field with inline
validation, action bar, confirmation sheet, notices, states) and `screens/settings/PinPad.tsx`.

- **Rows are one remote target each** (a toggle row is the switch itself); focus is the Ivory ring on a lifted Carbon
  surface with half the design system's focus step (wide rows). Rows inside a virtual list (Manage channels, Guide
  mapping) draw an inset ring and never scale (their rows clip).
- **Hub, TV:** two columns of groups (Fontes e canais · Sistema | Reprodução e idioma · Perfis e privacidade). The gap
  between the columns is wider than the gap between two groups of a column, so Up / Down never cross to the other
  column (the controller's score is vertical gap + 2 × sideways gap); Right / Left cross on the same line. Two-column
  pages (source page, add source, player settings) keep the same rule.
- **Choice rows** open a sheet of options focused on the current one; choosing closes it and focus returns to the row.
  Destructive rows ask in a sheet whose focus starts on Cancel.
- **PIN on TV:** an on-screen numeric pad (1–9, Limpar, 0, Apagar) instead of a text field (no system keyboard); arrows
  move key by key (the controller's grid geometry), the remote's number keys type, Delete / Backspace erase. A new PIN
  and its confirmation share one pad. When every entry is full the form's submit button takes focus; after a wrong PIN
  focus goes back to the pad's first key. Phones keep the masked numeric fields. Only the entry changed: the checks are
  `state/parentalPin.ts`'s, unchanged.
- **Forms:** text fields stay read-only while reached with the remote and open the TV keyboard on OK (unchanged
  controller rule); a field's message shows once it was edited and left, or for every field after a submit attempt
  (focus then goes to the first field to fix).
- **Back:** a settings screen remembers the control focused last; Back from a page it opened lands on it again (over
  the shell's first focus only, never away from a control in use, the header or an open sheet).
- **Walks:** `settings-remote`, `sources-remote` and `parental-remote` in `scripts/qa/remote-walk.cjs`.

## Splash, welcome, licence and global states (Module 10)

`screens/Splash.tsx`, `layout/LibraryStates.tsx` (welcome, `StatePanel`, load error, crash fallback, offline notice) and
`layout/License.tsx` (Home card, paywall, licence check, Settings → Sobre).

- **Splash:** outside the shell, so the shell's controller is not running there. The monogram sits on the centre of the
  screen (index.html paints the same monogram in the same place before the code runs, where the Android launch icon
  was). On a failed start the load error is a standalone `StatePanel`: with a remote its primary action ("Tentar
  novamente") takes focus, and arrows move along the actions in order (Left / Up previous, Right / Down next, stopping at
  the ends; never a page scroll). Back on the splash keeps its meaning (the shell leaves the app).
- **Welcome:** the ways to add a list are settings rows (one remote target each): on a TV with the shell the phone
  (QR code) first, marked "Recomendado", then Xtream / M3U link / M3U file typed with the remote; on phones the three
  kinds. Each opens the form on that kind (`/sources/new?type=…`, plus `manual=1` on a TV). Up from the first choice
  reaches the header; Back from the form lands on the choice that opened it (`useFocusMemory`, keyed by pathname, so it
  works around the route-key mismatch of the shell's own restore).
- **Paywall:** Comprar is the primary control; Right goes to Restaurar compra, then to the Definições / Sobre rows beside
  them; Up reaches the header. Definições and Sobre open while locked and Back returns to the row used. When the licence
  check or the paywall gives way to the screen on the same route (trial confirmed, purchase), `LicenseGate` places the
  screen's primary focus like a route change does.
- **Home card:** text first, then Comprar / Restaurar compra under it on the left and the close button on the same line
  (Down from the hero lands on Comprar — the controller picks the nearest control below — and Left / Right only move
  along a line). Closing the card hands focus to the next control instead of losing it.
- **Crash fallback:** each route's `errorElement`. Inside the shell (a pathless route around every screen) the header
  stays usable and the shell's controller drives the panel; over the whole screen (the splash, the shell itself, the
  player) it is a standalone panel like the splash's.
- **Offline notice:** never focusable (a live region), so it never takes part in remote navigation.
- **Walks:** `splash-remote`, `welcome-remote` and `license-remote` in `scripts/qa/remote-walk.cjs`.
