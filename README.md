# NEXUS

A premium, multiplatform IPTV and media player: Android, Android TV, Google TV, Fire TV, iPhone, iPad, Apple TV and Web. Luxury-dark identity: Obsidian Black, Champagne Gold, Manrope and Inter.

NEXUS is a **player**. It ships no channels, films or series. Users add sources they are authorised to use.

> **Status: Sprint 1.** This repository contains the architecture, the design-token system, a shared domain core, a React component library and a working **five-screen mobile prototype** (Splash, Home, Live TV, Cinema, Player). Native apps and the backend are designed but not yet built. [`docs/feature-status.md`](docs/feature-status.md) lists exactly what is implemented and what is a mockup.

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

**Things to try:**
- In Cinema, play *Obsidian Coast*, then open ⚙ to switch audio (6 languages), subtitles, quality and aspect ratio. Leave and return to see *Continue watching*.
- In Live TV, star channels, filter by category, search, and use ⏮ ⏭ in the player to zap.
- Play *Signal Test (offline)* to watch the reconnect-with-backoff path end in a clear error.
- Desktop keys in the player: `Space` play/pause, `←` `→` seek 10 s, `↑` `↓` change channel, `F` fullscreen, `Esc` back.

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
- **Core:** M3U parsing edge cases; Xtream URL building and encoding; XMLTV time zones and now/next; stream detection; recovery policy (backoff, jitter, give-up rules).
- **Player engine:** hls.js integration with a fake hls.js: tracks, quality, fatal-error retry/backoff, media recovery, 404 no-retry, teardown.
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
│           ├── data/           ContentRepository interface, DemoRepository, demo catalogue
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
