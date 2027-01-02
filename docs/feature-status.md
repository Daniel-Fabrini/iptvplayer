# Feature status: implemented vs. mockup

_Updated for Sprint 2A (Live TV and sources)._

The brief requires a clear line between what works and what is only shown. This table is the reference, and the app marks the same things in its UI:
- `DEMO DATA` badges on screens backed by demonstration data.
- `MOCKUP` badges on features that only show a UI.

**Legend:**
- ✅ **Implemented:** working code with automated tests.
- 🟡 **Prototype:** works in the demo, not production-hardened.
- 🎨 **Mockup:** UI only, no behaviour.
- 📐 **Designed:** architecture or spec only.
- ⬜ **Not started.**

## Web app / prototype (`apps/mobile`)

| Area | Feature | Status | Notes |
|---|---|---|---|
| Navigation | Splash → Home, bottom tabs, deep links, back | ✅ | Hash routing; covered by `src/test/app.test.tsx` |
| Splash | Brand reveal, preload, error + retry | ✅ | Try `?fail=1` to see the error state |
| Home | Featured title, Live now, Favourite channels, Movies and Series rails | ✅ | From the user's sources; once a real source exists no demo hero/rail/channel is shown. Adult and PIN-locked items hidden. `src/test/home.test.tsx` |
| Home | Continue watching | ✅ | Movies and episodes with progress and time left; finished (>95 %) excluded; each item removable |
| Home | NEXUS AI search bar | 🎨 | Opens an explanatory sheet (Phase 9) |
| Home | Premium trial banner, account button | 🎨 | Opens an explanatory sheet (Phase 3) |
| Live TV | Channel list, categories, search (name, number, current programme) | ✅ | Virtualised: tested with 3,000 channels from the mock provider |
| Live TV | EPG now/next with progress | ✅ | Indexed guide (`EpgIndex`, binary search) from XMLTV or the demo guide |
| Live TV | Canonical categories + provider groups | ✅ | Multilingual keyword mapping (`organize.ts`); adult hidden unless enabled |
| Live TV | Country and source filters | ✅ | Country from `tvg-country`, group/name prefixes, `tvg-id` TLD, or set per source |
| Live TV | Unavailable-stream marker | ✅ | Channel health store: failures in the last 12 h |
| Live TV | Favourites, Recently watched | ✅ | Local; cloud sync is Phase 8 |
| Live TV | Loading / empty / error states | ✅ | |
| Cinema (movies) | Real posters (initials placeholder when missing), title shown once, metadata only when known | ✅ | `src/test/vod.test.tsx`, `poster-card.test.tsx` |
| Cinema (movies) | Sort (recently added / A–Z / year / rating when the provider gives star ratings), genre and favourites filters, debounced search | ✅ | Sort remembered per device |
| Cinema (movies) | Large catalogues | ✅ | Incremental grid: 48 cards per step (IntersectionObserver + "Show more"); tested with 5,000 movies. Not a true virtualised grid: the DOM grows as the viewer scrolls far |
| Cinema (movies) | Detail: synopsis, Play / Resume mm:ss, Restart, Favourite, Mark as watched / unwatched | ✅ | Restart clears the resume point, then plays |
| Series | Own tab (`/series`), season picker, episodes (number, title, duration, description when provided, progress, watched tick) | ✅ | Old `/cinema?tab=series` links forward to `/series` |
| Series | Episodes loaded on demand (Xtream `get_series_info`), loading / error / retry | ✅ | Fakes and fixtures only |
| Series | Mark episode / whole season watched; Continue resumes or plays the next unwatched episode | ✅ | Rows keyed by series + episode; test covers two series and a late-finishing load |
| Library | Favourites, recents, progress, watched; schema v2 migrated in place (same key) | ✅ | `src/state/library.test.ts` |
| Cinema / Series / Home | D-pad focus ring, focus returns to the card after the detail closes, scroll and filters kept when coming back | 🟡 | Tested in jsdom and desktop Chromium; not on an Android TV remote |
| App | English, European Portuguese, Brazilian Portuguese and Spanish; follows the device language (any other language → English) until one is chosen in Settings | ✅ | Provider titles are never translated. Spanish added in 0.4.4; not reviewed by a native speaker |
| Remote control | Text fields never trap the remote (Up/Down leave them; Left/Right at the caret ends); TV top navigation → Down enters the screen; focus (ivory ring) distinct from the current screen (gold) | 🟡 | jsdom tests (`remoteNavigation.test.ts`) and desktop Chromium at 960×540; not on a physical TV remote |
| Series | Known limits | ⚠️ | Episode descriptions show only if the episode carries one: the Xtream parser does not map `info.plot` yet. Progress/watched are keyed by episode id (player contract), so two sources with identical episode ids would share them |
| Player | HLS playback (hls.js), Safari native HLS, progressive files | ✅ | |
| Player | Audio track selection | ✅ | Try *Obsidian Coast* (6 audio languages) |
| Player | Subtitle selection | ✅ | Same title (4 subtitle languages) |
| Player | Quality selection (Auto / ABR or fixed) | ✅ | |
| Player | Aspect ratio: Fit, Fill, Stretch, 16:9, 4:3 | ✅ | Remembered per device |
| Player | Playback recovery: backoff retries, media recovery, error UI | ✅ | Try the *Signal Test (offline)* channel |
| Player | Buffer management | ✅ | `BUFFER_CONFIG` in `WebPlayerEngine.ts`; buffer shown in the HUD |
| Player | Live: channel zapping, go-to-live, EPG overlay | ✅ | Arrow keys / buttons |
| Player | Keyboard shortcuts, fullscreen, landscape | 🟡 | |
| Player | MPEG-TS and FLV streams on web | ✅ | mpegts.js (lazy-loaded). Real TS decoding validated; continuous live TS from a real provider **not yet validated**. Needs MSE: not on iPhone Safari |
| Player | Network-loss notice and immediate resume | ✅ | Validated with a real live stream |
| Player | DASH on web | ⬜ | Clear "planned" message; dash.js in Sprint 2B |
| Player | Numeric channel entry, last channel, channel list | ✅ | Keys 0–9 / Backspace / Enter; buttons on touch |
| Sources | Xtream Codes: login, account status/expiry, categories, live channels | ✅ | `XtreamClient`; HLS output preferred when allowed |
| Sources | M3U link, M3U file, M3U paste | ✅ | |
| Sources | XMLTV guide: playlist `url-tvg`, Xtream `xmltv.php` or custom URL; `.gz`; id + name matching | ✅ | Parsed on a Web Worker; window −2 h…+36 h kept on device |
| Sources | Status, last sync, channel count, countries, account | ✅ | |
| Sources | Authorisation: *not verified* / *declared by you* / *rights verified* | ✅ | A declaration is never shown as verified; only the bundled demo is "verified" (documented test streams) |
| Sources | Encrypted at rest (credentials and channel lists) | ✅ | AES-GCM, non-extractable WebCrypto key in IndexedDB |
| Sources | Transactional sync: a failed, cancelled or empty update never deletes stored channels, VOD or guide | ✅ | Tested with fake providers: HTTP 401/403/404/500, timeout, garbage body, empty playlist, Xtream `auth=0`, expired account, special characters in credentials, redirects. Error codes `network`/`auth`/`server`/`not-found`/`invalid-playlist`/`empty`/`expired`/`unknown`, translated in the app |
| Sources | Automatic updates: Off / 6 h / 12 h / daily (default daily), update on start, update all now, progress "Updating 2 of 3", cancel, limited retry with backoff, ≥ 15 min between attempts | 🟡 | **Only while the app is open** (on start, on return to the foreground, and a check every 5 min). **No background updates**: Android WorkManager is not implemented, so a closed app never updates. Settings → Automatic updates |
| Sources | Source page (`/sources/:id`): status, counts, last/next update, account expiry, rename, country, connection details, Update now / Update guide / Remove | ✅ | Replaces the old bottom sheet |
| Sources | Guide per source: playlist `url-tvg` or Xtream `xmltv.php`, external XMLTV URL, no guide; time correction −12 h…+12 h in 30-min steps | ✅ | Time correction applies immediately; the guide source on the next guide update |
| Sources | Guide parsing off the main thread | ✅ | Web Worker; falls back to a chunked parse that yields to the UI when no Worker is available |
| Sources | Automatic guide matching (tvg-id, normalised name, aliases) + manual mapping screen (`/sources/:id/epg`) | ✅ | Manual choices always win and survive updates. Matching quality on real provider guides **not yet measured** |
| Sources | "Test my list" diagnostics (`/sources/:id/diagnostics`) with copy/share/download of a redacted report | ✅ | Max 4 requests at a time, ≤ 20 sampled streams, a few bytes each. In a web browser, many providers block requests (CORS): the result is then "inconclusive", never blamed on the player |
| Sources | Channel and group management (`/sources/:id/manage`): hide, reorder, favourite groups, renumber, hide duplicates | ✅ | Per source, applied in one place (`SourcesRepository`). Tested rendering 20,000 channels (only a window of rows in the DOM) |
| Sources | Backup export/import API (sources, prefs) | ✅ API | `SourceManager.exportForBackup` / `importFromBackup`, `exportPrefs` / `importPrefs`. The Backup screen is owned separately. Restored sources without secrets show "Needs connection details" and never sync until re-entered |
| Core | Catch-up URLs (Xtream timeshift, `default`/`append`/`shift`/`flussonic`) | ✅ core | `packages/core/src/catchup.ts`; `shift` uses Kodi's `utc`/`lutc` convention. **Not validated against any real provider's archive**; player UI is owned by Live TV |
| Sources | Direct provider access from the browser | 🟡 | Only when the provider allows CORS; otherwise import the file or use the native apps |

**Not validated against real providers (this mission):** Xtream (login, live, VOD, `auth=0`, expiry, timeshift) and M3U were tested only with fakes and fixtures; no real provider account was used. Diagnostics' stream probes, guide matching rates and catch-up URL formats have not been checked against a real service.

**Validation against real sources:** see [`validation/sprint-2a-validation.md`](validation/sprint-2a-validation.md). Xtream and M3U-URL import against a real authorised provider, Safari and Firefox are **not yet validated**.

## Platform-wide features from the brief

| Feature | Status | Where |
|---|---|---|
| M3U parsing | ✅ | `packages/core/src/m3u.ts` |
| Xtream Codes client | ✅ | `packages/core/src/xtream.ts` |
| XMLTV EPG parsing, channel matching, indexed now/next | ✅ | `packages/core/src/epg.ts` |
| Country / category organisation | ✅ | `packages/core/src/organize.ts`, `channels.ts` |
| Source contract (`SourceRecord`) | ✅ | `packages/core/src/sources.ts`; web implementation in `apps/mobile/src/sources` |
| Design tokens: CSS, TS, Kotlin, Swift | ✅ | `packages/design-tokens` |
| Android / Android TV / Google TV / Fire TV apps | 📐 | `docs/architecture.md` §3, roadmap Phases 2 and 4 |
| iPhone / iPad / Apple TV apps | 📐 | Roadmap Phases 5 and 6 |
| Production Web Player | 🟡 | This prototype is the seed (Phase 7) |
| Backend: accounts, licences, devices, sync | 📐 | `docs/api/openapi.yaml` (draft), Phase 1 |
| Trial, €6.99 lifetime licence, restore purchases | 📐 | `docs/licensing-and-payments.md` (needs legal review) |
| NEXUS Cloud sync | 📐 | Phase 8 |
| NEXUS AI | 📐 / 🎨 | `docs/architecture.md` (NEXUS AI), Phase 9 |
| NEXUS DVR | 📐 | `docs/architecture.md` (NEXUS DVR), Phase 10; no universal-recording promise |

## Demo and simulated data — how to recognise it

| Data | Where | How it is labelled |
|---|---|---|
| NEXUS Demo source | Built in, removable | Source "NEXUS Demo (fictional)"; `DEMO DATA` badge in Live TV; `DEMO` tag on each demo channel when real sources are also shown; "Demo stream: …" credit in the player (only for demo items) |
| Fictional channels and programmes | Demo source | Described as fictional in the source details |
| Mock provider | `scripts/mock-provider.mjs`, local only | "Mock" in every channel name, "[Mock]" programme titles, account notice "SIMULATED ACCOUNT… Not a real provider or subscription" |
| Demo accounts | Mock provider only (`mock` / `mock`) | Never presented as a real subscription; no real provider account is used or bundled |

## Demo content policy

- Every channel, film, series and programme name is **fictional**.
- Playback uses **public test streams** published for player testing:
  - Blender Foundation open films (CC BY).
  - Apple, Mux, Shaka Player and Unified Streaming demo assets.
- Each stream's credit is shown in the player and in the detail sheet.
- No third-party artwork is bundled.
- NEXUS ships no content. Users add sources they are authorised to use.

## Autonomous mission (2026-12-03)

| Feature | Status |
|---|---|
| Android APK (Kotlin shell, bundled UI, native Media3 player, native HTTP) | ✅ built and verified in CI · ⚠️ not run on a device or emulator |
| Android player: HLS / DASH / MPEG-TS, ABR, quality, tracks, aspect, prev/next, reconnect, offline, PiP | 🧪 implemented; logic unit-tested; playback not device-tested |
| Per-series audio/subtitle memory (web + Android player, backup part) | 🧪 implemented; matching unit-tested (TS + Kotlin); native track switching not device-tested |
| Channel switching times (selection → first frame) in Settings → Player | 🧪 implemented; recording unit-tested; native timings not device-tested |
| PiP only on devices with the PiP feature; "Guide" action (Android 12+) opens Live TV while the channel plays in PiP | 🧪 implemented; not device-tested |
| Auto frame rate (Android; setting shown only when the display has several refresh rates; default off) | 🧪 implemented; mode selection unit-tested; not device-tested |
| Pre-buffering adjacent channels | ⛔ not implemented by design (provider connection limits) — see docs/roadmap-audit.md |
| Cinema from Xtream VOD/series (encrypted, on-demand episodes) | ✅ tested against fixtures and fakes only · ⚠️ no authorised real account yet: real posters, large real catalogues and episode metadata unvalidated |
| Language detection, duplicate detection | ✅ core + tests · ⏳ UI pending |
| Local suggestions (not AI) | ✅ core + tests · ⏳ UI pending |
| Licensing state machine (3-day trial, €6.99 lifetime) | ✅ core + tests · ❌ no payment provider configured |
| Sports | ✅ provider abstraction + labelled demo data · ⏳ UI pending · ❌ no licensed data API |
| DVR, account sync | 📐 architecture only |

## 0.4.0 additions (integration round)

| Area | Feature | Status | Notes |
|---|---|---|---|
| Live TV | Catch-up from the guide | ✅ tested | Programme details offer "Watch from the archive" only when the channel declares an archive and the programme is inside it; otherwise the sheet explains why. The guide keeps up to 7 days of past programmes for such channels. Route `/player/catchup/:key?start=&stop=` refuses channels without catch-up. Not validated against a real provider |
| Backup | Sources, channel layout, update interval | ✅ tested | Parts `sources`, `channelPrefs`, `refresh` (`state/backupSources.ts`); connection details only in password-protected backups |
| Profiles | Viewer profiles with restrictions | ✅ tested | Child profiles need a PIN to leave; restrictions apply in Live TV, guide, search, zapping and the player. Favourites, history / continue watching, watched marks, lists, reminders, Sports follows and per-series track memory are kept per profile (`state/profileScope.ts`: main keeps the original keys, other profiles `<key>.p.<id>`); only the active profile's reminders are scheduled |
| P2 | Multiview, Chromecast, AirPlay, recording | ❌ deferred | See `docs/audit/reliability-audit-0.4.md` |

## Phase 3 (EPG) additions — branch `feature/country-flags-design-polish`

| Area | Feature | Status | Notes |
|---|---|---|---|
| Core | Programme reminders model | ✅ tested | `packages/core/src/reminders.ts`: id = channel key + start (dedupe), lead 0/5/10/15/30 min, alarm schedule (bounded, 2-min grace), reconcile with a fresh guide (moved → follows it, removed → never fires, back → restored), expiry. Tests `packages/core/test/reminders.test.ts` |
| Live TV | "Remind me" + Reminders screen | ✅ tested | From programme details (guide grid and per-channel guide); `/settings/reminders` (Settings and Live TV bell) to change lead time / cancel (confirmed) / open the channel. Store `state/reminders.ts` (localStorage, backup part `reminders`). Tests `state/reminders.test.ts`, `test/reminders-ui.test.tsx` |
| Android | Reminder notifications | 🟡 CI-built, not tested on a device | `ReminderScheduler.kt` (AlarmManager exact when allowed, else inexact; reschedule on boot / app update / exact-alarm permission change), channel "Lembretes" in 4 locales, tap opens `#/player/live/<key>`, stable notification ids, bounded posted set. Permission (Android 13+) asked only when the first reminder is created. Pure logic `ReminderLogic.kt` with JVM tests |
| Browser | Reminders | ✅ tested | Only while the app is open (in-app banner; system notification only if the browser already allows it). The UI says so |
| Live TV | Guide states & navigation | ✅ tested | On now / Ended / Up next / At HH:MM; per-channel guide with earlier/later programmes; past programmes show "Watch from the archive" only inside the declared window, else "Not available to replay" with the reason (no catch-up on channel / older than the archive). Sheets never navigate away |
| Live TV | Catch-up indicator | ✅ tested | "Catch-up N d" in channel rows (and the guide grid) only when the provider declares catch-up |
| Player | Catch-up failure messages | ✅ tested (web) · 🟡 native | 403/401 → provider refused the archive, 404 → no longer in the archive, timeout → archive didn't respond, 5xx → archive server failed (web `catchupErrorKey`, native `catchupFailure`) |

## QR onboarding ("Configurar através do telemóvel")

| Area | Feature | Status | Notes |
|---|---|---|---|
| Sources | Set up a source from a phone by scanning a QR code on the TV | ✅ | Android TV shell only (hidden in a browser). LAN-only, no cloud. Encrypted with HKDF + AES-GCM; TV confirmation required; adds a new source. Unit/integration tested (TS + JVM); **not yet tested on real devices**. See `docs/qr-onboarding.md` |
| Remote | Phone as remote control | 📐 | Envelope and route designed; no UI |
