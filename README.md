# PIPO IPTV

A premium, multiplatform IPTV and media player: Android, Android TV, Google TV, Fire TV, iPhone, iPad, Apple TV and Web. Luxury-dark identity: Obsidian Black, Champagne Gold, Manrope and Inter.

> Formerly developed as "NEXUS". Internal identifiers (applicationId `app.nexus.player`, Kotlin packages, bridge and storage keys) intentionally keep the old name.

PIPO IPTV is a **player**. It ships no channels, films or series. Users add sources they are authorised to use.

> **Status: Sprint 2A.** Live TV works with the user's own sources: Xtream Codes, M3U (link, file or paste) and XMLTV guides, organised by country and category, stored encrypted on the device. The web player plays HLS, MPEG-TS/FLV and progressive streams. Cinema, PIPO AI, DVR, accounts and native apps are still demo, mockup or design only. [`docs/feature-status.md`](docs/feature-status.md) lists exactly what is implemented and what is not.

## Quick start

Requires Node.js 20+ (22 recommended, see `.nvmrc`).

```sh
npm install
npm run dev          # prototype at http://localhost:5173 (also reachable from a phone on the same network)
```

Open it on a phone, or in desktop Chrome with device emulation. On desktop it renders inside a device-sized frame.

**Demo switches** (URL query, before the `#`):

| URL | Effect |
|---|---|
| `http://localhost:5173/?fail=1` | Data source fails: shows error and retry states |
| `http://localhost:5173/?slow=1` | 2.5 s latency: shows loading skeletons |
| `http://localhost:5173/?fast=1` | No simulated latency |
| `…/#/components` | Component library and token gallery |

**Try your own sources:** Live TV → the server icon → **+**. A provider's server must allow browser access (CORS); if it doesn't, download the playlist and use **M3U file**.

**Local mock provider** (fictional line-up that points at public test streams, for development and e2e tests):

```sh
npm run mock-provider -- --channels 3000   # SIMULATED provider. Xtream: server http://localhost:8787, user mock, password mock
```

**Things to try:**
- In Cinema, play *Obsidian Coast*, then open ⚙ to switch audio (6 languages), subtitles, quality and aspect ratio. Leave and return to see *Continue watching*.
- In Live TV, star channels, filter by category, search, and use ⏮ ⏭ in the player to zap.
- Play *Signal Test (offline)* to watch the reconnect-with-backoff path end in a clear error.
- Desktop keys in the player: `Space` play/pause, `←` `→` seek 10 s, `↑` `↓` change channel, `0`–`9` tune by number, `Backspace` last channel, `Enter` channel list, `F` fullscreen, `Esc` back.

## Build and test

```sh
npm test             # all unit and integration tests (Vitest): tokens, core, prototype
npm run typecheck    # TypeScript strict across all workspaces
npm run tokens       # regenerate design tokens (CSS / TS / Kotlin / Swift) from tokens.json
npm run build        # tokens + production build of the prototype → apps/mobile/dist
npm run preview      # serve the production build at http://localhost:4173
```

The production build is static and uses relative paths and hash routing, so `apps/mobile/dist` can be hosted anywhere (GitHub Pages, S3, any web server).

CI (`.github/workflows/ci.yml`) runs on every push and PR. It checks token drift, typechecks, runs the tests, builds, lints the OpenAPI draft, and uploads the built prototype as an artifact.

**What the tests cover:**
- **Design tokens:** generated files are in sync; brand palette matches the brief; WCAG contrast for every text/background pair.
- **Core:** M3U parsing edge cases; Xtream client (login, expiry, defensive parsing); XMLTV time zones, gzip, channel matching, indexed now/next (5,000-channel performance check); country and category detection; stream detection; recovery policy.
- **Sources:** add/sync/remove for every source type against a fake provider; error classification; authorisation gate; no plaintext credentials at rest; tamper detection.
- **Player engine:** hls.js and mpegts.js integration with fakes: tracks, quality, fatal-error retry/backoff, media recovery, 404 no-retry, stale-load protection, teardown.
- **Prototype:**
  - Splash → Home.
  - Splash error and retry.
  - Tab navigation.
  - Live TV favourites, persistence and empty/error states.
  - Cinema detail → Player.
  - Aspect-ratio setting.
  - Series seasons.
  - Not-found handling.
  - Library store.

## Repository structure

```
.
├── apps/
│   └── mobile/                 Sprint 1 prototype (React + TS + Vite) — seed of the Web Player
│       └── src/
│           ├── screens/        Splash, Home, LiveTv, Cinema, ComponentGallery
│           ├── player/         PlayerScreen + WebPlayerEngine (hls.js), tests
│           ├── data/           ContentRepository, DemoRepository, SourcesRepository, demo catalogue
│           ├── sources/        SourceManager (add/sync/remove), guide worker
│           ├── storage/        IndexedDB wrapper, AES-GCM secret box
│           ├── state/          Local library: favourites, recents, progress
│           └── test/           Integration tests (React Testing Library)
├── packages/
│   ├── design-tokens/          tokens.json → dist/{tokens.css, tokens.ts, NexusTokens.kt, NexusTokens.swift}
│   ├── core/                   Platform-neutral domain logic: M3U, Xtream, XMLTV/EPG, stream detection,
│   │                           PlayerEngine contract, RecoveryPolicy
│   └── ui/                     React component library (@nexus/ui) + styles
├── docs/
│   ├── architecture.md         Technical architecture (clients, backend, security, AI, DVR)
│   ├── design-system.md        Token and component implementation, platform adaptation
│   ├── feature-status.md       Implemented vs. mockup matrix
│   ├── licensing-and-payments.md  Trial, €6.99 lifetime licence, per-store flows
│   ├── roadmap.md              Phased development roadmap
│   └── api/                    NEXUS Cloud API: OpenAPI 3.1 draft + conventions
├── legacy/web-player-v0/       Earlier standalone web player (superseded, reference only)
└── .github/workflows/ci.yml
```

Planned additions (see the roadmap): `apps/android` (Kotlin, Compose, Media3), `apps/apple` (Swift, SwiftUI, AVPlayer; iOS, iPadOS, tvOS), `services/api` (NestJS, PostgreSQL, Redis).

## Documentation

- [Technical architecture](docs/architecture.md)
- [Design system implementation](docs/design-system.md)
- [Feature status (implemented vs. mockup)](docs/feature-status.md)
- [Licensing and payments](docs/licensing-and-payments.md)
- [API draft](docs/api/README.md)
- [Roadmap](docs/roadmap.md)

## Development rules

- GitHub is the single source of truth. Use small, incremental commits and PRs, and keep CI green.
- **Never commit secrets.** `.gitignore` blocks `.env*`, keystores, signing material and store credentials. Use the CI secret store or a secret manager.
- **No unauthorised content sources.** Demo streams are public test assets, credited in-app. Demo titles are fictional.
- Branding comes from the design owner. Engineering placeholders (monogram vector, icons, provisional colours) are labelled as such.
- Critical logic gets tests: parsing, playback recovery, licensing, sync.

## Roles

- **ChatGPT:** product design direction, branding, UX/UI specifications, design reviews.
- **Claude:** technical implementation and development.
- **Project owner:** final approval.


## Android

The Android app lives in `apps/android` (Kotlin, Media3). Build and install: [docs/android.md](docs/android.md). Latest report: [docs/FINAL_OVERNIGHT_REPORT.md](docs/FINAL_OVERNIGHT_REPORT.md).
