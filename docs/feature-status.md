# Feature status: implemented vs. mockup

The brief requires a clear line between what works and what is only shown. This table is the reference, and the app marks the same things in its UI:
- `DEMO DATA` badges on screens backed by demonstration data.
- `MOCKUP` badges on features that only show a UI.

**Legend:**
- ✅ **Implemented:** working code with automated tests.
- 🟡 **Prototype:** works in the demo, not production-hardened.
- 🎨 **Mockup:** UI only, no behaviour.
- 📐 **Designed:** architecture or spec only.
- ⬜ **Not started.**

## Sprint 1 prototype (`apps/mobile`)

| Area | Feature | Status | Notes |
|---|---|---|---|
| Navigation | Splash → Home, bottom tabs, deep links, back | ✅ | Hash routing; covered by `src/test/app.test.tsx` |
| Splash | Brand reveal, preload, error + retry | ✅ | Try `?fail=1` to see the error state |
| Home | Featured hero, Live now, Trending, Series rails | 🟡 | Demo catalogue |
| Home | Continue watching | ✅ | Real progress, saved locally every 5 s |
| Home | My List (favourite media) | ✅ | Local |
| Home | NEXUS AI search bar | 🎨 | Opens an explanatory sheet (Phase 9) |
| Home | Premium trial banner, account button | 🎨 | Opens an explanatory sheet (Phase 3) |
| Live TV | Channel list, categories, search (name, number, current programme) | ✅ | |
| Live TV | EPG now/next with progress | 🟡 | Generated demo guide; XMLTV parser is in `@nexus/core` |
| Live TV | Favourites, Recently watched | ✅ | Local; cloud sync is Phase 8 |
| Live TV | Loading / empty / error states | ✅ | |
| Cinema | Movies / Series, genres, My List filter, search | ✅ | Demo catalogue |
| Cinema | Detail sheet, seasons and episodes, resume | ✅ | |
| Player | HLS playback (hls.js), Safari native HLS, progressive files | ✅ | |
| Player | Audio track selection | ✅ | Try *Obsidian Coast* (6 audio languages) |
| Player | Subtitle selection | ✅ | Same title (4 subtitle languages) |
| Player | Quality selection (Auto / ABR or fixed) | ✅ | |
| Player | Aspect ratio: Fit, Fill, Stretch, 16:9, 4:3 | ✅ | Remembered per device |
| Player | Playback recovery: backoff retries, media recovery, error UI | ✅ | Try the *Signal Test (offline)* channel |
| Player | Buffer management | ✅ | `BUFFER_CONFIG` in `WebPlayerEngine.ts`; buffer shown in the HUD |
| Player | Live: channel zapping, go-to-live, EPG overlay | ✅ | Arrow keys / buttons |
| Player | Keyboard shortcuts, fullscreen, landscape | 🟡 | |
| Player | MPEG-TS, DASH, FLV on web | ⬜ | Clear "planned" error today; mpegts.js / dash.js planned |
| Sources | Add M3U / Xtream sources in the UI | ⬜ | Parsers implemented and tested in `@nexus/core`; UI planned for Phase 2 |

## Platform-wide features from the brief

| Feature | Status | Where |
|---|---|---|
| M3U parsing | ✅ | `packages/core/src/m3u.ts` |
| Xtream Codes URLs and types | ✅ | `packages/core/src/xtream.ts` (no network client yet) |
| XMLTV EPG parsing, now/next | ✅ | `packages/core/src/epg.ts` |
| Design tokens: CSS, TS, Kotlin, Swift | ✅ | `packages/design-tokens` |
| Android / Android TV / Google TV / Fire TV apps | 📐 | `docs/architecture.md` §3, roadmap Phases 2 and 4 |
| iPhone / iPad / Apple TV apps | 📐 | Roadmap Phases 5 and 6 |
| Production Web Player | 🟡 | This prototype is the seed (Phase 7) |
| Backend: accounts, licences, devices, sync | 📐 | `docs/api/openapi.yaml` (draft), Phase 1 |
| Trial, €6.99 lifetime licence, restore purchases | 📐 | `docs/licensing-and-payments.md` (needs legal review) |
| NEXUS Cloud sync | 📐 | Phase 8 |
| NEXUS AI | 📐 / 🎨 | `docs/architecture.md` (NEXUS AI), Phase 9 |
| NEXUS DVR | 📐 | `docs/architecture.md` (NEXUS DVR), Phase 10; no universal-recording promise |

## Demo content policy

- Every channel, film, series and programme name is **fictional**.
- Playback uses **public test streams** published for player testing:
  - Blender Foundation open films (CC BY).
  - Apple, Mux, Shaka Player and Unified Streaming demo assets.
- Each stream's credit is shown in the player and in the detail sheet.
- No third-party artwork is bundled.
- NEXUS ships no content. Users add sources they are authorised to use.
