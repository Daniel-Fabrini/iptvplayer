# NEXUS — Development Roadmap

Phases are numbered, not dated. Each phase ends when its exit criteria pass. Labels: **Implemented** · **Prototype** · **Planned**.

**Roles (RACI-lite):**
- **ChatGPT:** product design direction, branding, UX/UI specifications, design reviews.
- **Claude:** technical implementation and development.
- **Project owner:** final approval of scope, design and releases.

## Sprint 1 — First deliverables (this delivery)

| Deliverable | Status |
|---|---|
| Technical architecture (`docs/architecture.md`) | Implemented |
| Licensing & payments design (`docs/licensing-and-payments.md`) | Implemented (design, needs legal review) |
| API draft (`docs/api/openapi.yaml`) | Draft |
| Monorepo structure, CI | Implemented |
| Design tokens: `tokens.json` → CSS / TS / Kotlin / Swift | Implemented |
| React component library (`packages/ui`) | Implemented |
| Domain core (`packages/core`): M3U, Xtream, XMLTV, stream detection | Implemented |
| 5-screen mobile prototype (React/TS): Splash, Home, Live TV, Cinema, Player | Prototype |
| Build & test instructions | Implemented |

**Exit:** the prototype runs from a clean clone; tests pass in CI; design review by ChatGPT; owner sign-off.

## Phase 1 — Foundations

- **Goals:**
  - Backend skeleton: NestJS modular monolith, PostgreSQL, Redis, docker-compose, migrations.
  - `auth`, `accounts` and `devices` modules per the OpenAPI draft.
  - OpenTelemetry; secret management; CI for the backend.
- **Exit:** register, login, refresh and device endpoints pass integration tests; the OpenAPI spec is generated from code and diffed in CI; secret scanning is green.
- **Depends on:** Sprint 1 API review.

## Phase 2 — Android mobile MVP (Media3)

- **Goals:**
  - Kotlin + Compose app using generated `NexusTokens.kt`.
  - Sources: M3U and Xtream.
  - Live TV with EPG; Cinema (Movies/Series); professional player (tracks, aspect, quality, recovery).
  - Local DB (Room).
  - Port the domain core with shared JSON fixtures.
- **Exit:**
  - Parity with the prototype screens.
  - Playback QoE budget: startup < 2 s on reference Wi-Fi, rebuffer ratio < 1% on test streams.
  - Unit and UI tests green; crash-free sessions ≥ 99.5% in internal testing.
- **Depends on:** Sprint 1 tokens and design specs.

## Phase 3 — Licensing & stores

- **Goals:**
  - `licensing`, `entitlements` and `store-receipts` modules.
  - Trial state machine, signed entitlement token, restore, device limit.
  - Google Play Billing first, then the Stripe/MoR web flow.
- **Exit:**
  - End-to-end purchase, refund and restore in Play sandbox and Stripe test mode.
  - Trial abuse checks in place.
  - Legal and store-policy review completed.
- **Depends on:** Phase 1 and Phase 2.

## Phase 4 — Android TV / Google TV / Fire TV

- **Goals:**
  - Compose for TV, D-pad focus system, 10-foot layouts.
  - Fire TV flavor with Amazon Appstore IAP + RVS.
- **Exit:** passes Android TV and Fire TV app-quality checklists; full D-pad navigation; IAP verified on both stores.
- **Depends on:** Phases 2 and 3.

## Phase 5 — iPhone / iPad

- **Goals:**
  - SwiftUI app using `NexusTokens.swift`, AVPlayer engine, and the secondary-engine decision (VLCKit/KSPlayer/none).
  - StoreKit 2: lifetime and free-trial non-consumables.
  - Sign in with Apple.
- **Exit:** App Review pre-check against the guidelines (3.1.1, 3.1.3(b), 5.2); TestFlight beta; restore verified.
- **Depends on:** Phases 1 and 3, and the Apple engine decision.

## Phase 6 — Apple TV

- **Goals:** tvOS target sharing the Swift packages; focus engine; top shelf.
- **Exit:** tvOS HIG review; universal purchase verified.
- **Depends on:** Phase 5.

## Phase 7 — Web Player (production)

- **Goals:**
  - Promote `apps/mobile` patterns into `apps/web`: responsive desktop layouts and keyboard shortcuts.
  - IndexedDB storage; web checkout.
  - Clear CORS/mixed-content guidance.
- **Exit:** Lighthouse performance ≥ 90 and accessibility ≥ 95; works in the latest Chrome, Safari, Firefox and Edge.
- **Depends on:** Phases 1 and 3.

## Phase 8 — NEXUS Cloud sync (GA)

- **Goals:**
  - Sync favorites, progress and preferences across all clients (LWW per field).
  - Optional E2E-encrypted source sync.
  - GDPR export/delete.
- **Exit:** convergence tests across 3 simulated devices, offline/online chaos tests, load test at the target concurrent users.
- **Depends on:** Phase 1 and at least two shipping clients.

## Phase 9 — NEXUS AI (beta)

- **Goals:**
  - `ai` module: NL search through structured outputs.
  - Hybrid recommendations; consent UX; keyword fallback.
- **Exit:**
  - An eval set (≥ 200 real-style queries across languages) with a target accuracy agreed with the product owner.
  - p95 latency and cost-per-query budgets met.
  - Privacy review done.
- **Depends on:** Phase 8 (signals), Phase 3 (gating).

## Phase 10 — NEXUS DVR (Android first)

- **Goals:**
  - On-device immediate, scheduled and EPG-based recording on Android mobile and Android TV.
  - Recording library, storage management, metadata sync.
  - Rights gate (authorized sources only, no DRM content).
- **Exit:** capability probing per stream; recordings survive app kill and reboot; storage quotas enforced; clear "not supported" UX on other platforms.
- **Depends on:** Phases 2, 4 and 8.

## Launch readiness (runs alongside Phases 3–7)

- **Store policy:** review per store (IPTV positioning, trials, steering rules per region); privacy nutrition labels / Data safety forms.
- **Legal:** EULA, privacy policy, LGPL/GPL notices for playback libraries, VAT/MoR setup, DPA with processors.
- **Localization:** EN and PT at launch, then ES/FR/DE/IT; RTL readiness; localized store listings and price tiers.
- **Accessibility:** WCAG 2.2 AA on web; TalkBack/VoiceOver labels; Dynamic Type; focus visibility on TV; captions on by default when the OS setting says so.
- **Performance budgets:**
  - Cold start < 1.5 s on mobile (mid-range reference device).
  - Channel zap < 1.5 s on HLS.
  - EPG of 1,000 channels × 48 h loads in < 3 s.
  - Memory ceilings per TV device class.
- **Operations:** on-call, support tooling (admin module), status page, incident runbooks.
