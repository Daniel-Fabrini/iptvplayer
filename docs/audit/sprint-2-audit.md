# Sprint 2 — Pre-development audit

Audited state: `main` @ `d1e25a7` (Sprint 1, 7 commits on top of the v0 player). Baseline: **62/62 tests pass, strict typecheck clean, CI green**.

## 1. Commits reviewed

| Commit | Content | Verdict |
|---|---|---|
| `da3b46a` | npm workspaces monorepo, v0 player moved to `legacy/` | Keep |
| `27f6205` | Design tokens → CSS/TS/Kotlin/Swift, palette + contrast tests | Keep, untouched |
| `e00de0f` | `@nexus/core`: M3U, Xtream URL builders, XMLTV, stream detection, PlayerEngine contract, RecoveryPolicy | Keep; extend (gaps below) |
| `6806b3a` | `@nexus/ui` component library | Keep; add only missing primitives in the same visual language |
| `e8fec24` | 5-screen prototype on demo data | Keep design; replace demo-only data paths with real sources |
| `b7c3d1b` | Docs | Update as features land |
| `d1e25a7` | CI | Keep; add PR trigger to `main` (already `pull_request`) |

## 2. Really implemented vs. demonstration

| Area | Real (tested) | Demonstration only |
|---|---|---|
| M3U parsing | ✅ `parseM3U` | — |
| Xtream Codes | URL builders + response types | ❌ no API client, no login, no category/stream import |
| XMLTV | ✅ programme parser, now/next | ❌ no `<channel>` parsing, no gzip, no channel matching, main-thread only |
| Sources | — | ❌ none: channels come from `DemoRepository` |
| Live TV UI | search, categories, favourites, recents, now/next rows | data is fictional; country organisation missing |
| Player | hls.js engine: tracks, quality, aspect, recovery, buffer | MPEG-TS/FLV/DASH unsupported on web |
| Cinema | UI, detail sheet, seasons, progress | catalogue is fictional |
| AI / licensing / account | — | 🎨 mockup sheets only |
| Backend / sync / native apps | — | 📐 docs only |

## 3. Problems found (to fix in Sprint 2)

| # | Severity | Finding | Fix (sprint) |
|---|---|---|---|
| A1 | High | No source management: Live TV cannot show a user's own playlist. | Sources system (2A) |
| A2 | High | `nowNext()` filters and sorts the full programme list **per channel per render** — O(channels × programmes). With a real guide (5k channels × 200k programmes) Live TV would freeze. | Indexed EPG (`EpgIndex`) (2A) |
| A3 | High | Live TV renders every channel row. Real playlists have 5k–50k entries. | Virtualised list (2A) |
| A4 | High | Storage is `localStorage` (≈5 MB, synchronous). Too small for real playlists/guides. | IndexedDB store (2A) |
| A5 | Medium | XMLTV parse runs on the main thread; no `.gz` support; no channel-id ↔ display-name matching. | Worker + gzip + matcher (2A) |
| A6 | Medium | Xtream integration is URL builders only. | `XtreamClient` (2A) |
| A7 | Medium | Many provider streams are MPEG-TS; web engine rejects `.ts`. | mpegts.js engine (2A — directly blocks Live TV) |
| A8 | Medium | Unavailable streams are not remembered; the list can't warn before zapping. | Channel health store (2A) |
| A9 | Low | Quality labels collide when two variants share a height (e.g. two 720p bitrates). | Disambiguate labels (2B) |
| A10 | Low | `PlayerScreen.tsx` is 270 lines mixing controls, settings and data resolution. | Split into components (2B) |
| A11 | Info | No reference images were attached to the Sprint 2 brief in this session. The Sprint 1 prototype (screenshots in the Sprint 1 report) is treated as the approved design until the images are provided. | Owner to attach images |

## 4. Constraints that shape Sprint 2A

- **Browser CORS.** A web app can only fetch a playlist, guide or Xtream API from servers that allow cross-origin requests. Most IPTV providers don't. The Web Player therefore supports: direct URL (when CORS allows), **file import**, and **paste**. The native apps (Phase 2+) have no CORS restriction. Per architecture principle 2 the backend will not proxy provider traffic.
- **Credentials at rest.** The web build encrypts source secrets (playlist URLs that embed credentials, Xtream passwords) with AES-GCM using a **non-extractable** WebCrypto key held in IndexedDB. This protects against storage dumps and casual inspection. It is not protection against code running in the same origin (XSS); CSP and dependency hygiene cover that. Native apps use the Android Keystore / Apple Keychain.
- **Privacy.** Sources are stored per user on the device. Cloud sync (2D) will carry only encrypted source blobs, never plaintext credentials or stream URLs to the API (see `docs/api/README.md`).
- **Authorised content.** Each source records an explicit authorisation attestation. A source cannot be synced until the user confirms they are authorised to use it.

## 5. Sprint 2A plan (scope of this branch)

1. Core: XMLTV channels + gzip detection, `EpgIndex`, country and category detection, `XtreamClient`, channel normalisation.
2. App: encrypted IndexedDB source store, `SourceManager` (add / sync / remove / enable), aggregated Live TV channels, EPG worker.
3. UI (existing visual language): Sources screens, add-source flow (M3U URL, M3U file/paste, Xtream), country filter, virtualised channel list, unavailable-stream indicator, numeric channel entry + previous channel in the player.
4. Player: mpegts.js engine for MPEG-TS live streams; health reporting.
5. Dev tooling: a local mock Xtream/M3U/XMLTV server (`scripts/mock-provider.mjs`) that serves public test streams, so the full flow can be tested end to end without any third-party provider.
