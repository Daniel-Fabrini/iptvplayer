# NEXUS — Technical Architecture

Status labels used throughout: **Implemented** (in this repo and tested) · **Prototype** (working demo, not production) · **Planned** (designed, not built).

## 1. Overview

```mermaid
flowchart LR
  subgraph Clients
    AND[Android mobile<br/>Kotlin · Compose · Media3]
    ATV[Android TV / Google TV / Fire TV<br/>Kotlin · Compose for TV · Media3]
    IOS[iPhone / iPad<br/>Swift · SwiftUI · AVPlayer]
    TVOS[Apple TV<br/>Swift · SwiftUI · AVPlayer]
    WEB[Web Player<br/>React · TS · hls.js / mpegts.js]
  end

  subgraph Shared["Shared (monorepo)"]
    TOK[packages/design-tokens<br/>tokens.json → CSS / TS / Kotlin / Swift]
    CORE[packages/core<br/>M3U · Xtream · XMLTV · stream detection]
    UI[packages/ui<br/>React component library]
  end

  subgraph Backend["NEXUS Cloud (NestJS)"]
    API[REST API /v1]
    PG[(PostgreSQL)]
    RD[(Redis)]
    Q[BullMQ workers]
  end

  SRC[(User-provided, authorized<br/>IPTV / VOD sources)]
  STORES[App Store · Google Play ·<br/>Amazon Appstore · Stripe]
  LLM[Claude API]

  Clients -- accounts · license · devices · sync · AI --> API
  Clients -- media + playlists, direct --> SRC
  API --- PG
  API --- RD
  Q --- PG
  Q --- RD
  API -- receipt validation / webhooks --> STORES
  API -- NL search / recs --> LLM
  TOK -.-> Clients
  CORE -.-> WEB
  UI -.-> WEB
```

## 2. Principles

1. **Player only.** NEXUS ships no channels, movies or playlists. Users add their own authorized sources (M3U, Xtream Codes-compatible). The demo uses only public test streams.
2. **Media never touches NEXUS servers.** The backend handles accounts, licenses, devices, sync and AI. It never proxies, re-streams, transcodes or caches media.
3. **Source credentials stay on the device.** They live in the Android Keystore / Apple Keychain / encrypted browser storage. Syncing sources is opt-in, and if enabled they are end-to-end encrypted with a key derived on-device. The server stores ciphertext only. *(Planned)*
4. **Native playback per platform**, behind a shared `PlayerEngine` contract (§5).
5. **One design system.** `packages/design-tokens/tokens.json` is the single source for colors, typography, spacing, radii and motion. It generates platform outputs.
6. **Server-authoritative licensing** with an offline grace period (see `licensing-and-payments.md`).
7. **Modular monolith first.** Split services only when load or team boundaries require it.

## 3. Client applications

| Platform | Language / UI | Playback | Status |
|---|---|---|---|
| Android mobile | Kotlin, Jetpack Compose | Media3 ExoPlayer | Planned |
| Android TV / Google TV | Kotlin, Compose for TV (D-pad focus, Leanback-style rows) | Media3 ExoPlayer | Planned |
| Fire TV | Same codebase as Android TV, Amazon flavor (Appstore IAP, no GMS) | Media3 ExoPlayer | Planned |
| iPhone / iPad | Swift, SwiftUI | AVPlayer / AVKit (+ secondary engine, see below) | Planned |
| Apple TV | Swift, SwiftUI (focus engine, top-shelf) | AVPlayer / AVKit | Planned |
| Web Player | React + TypeScript + Vite | hls.js, mpegts.js, native `<video>` | Prototype (`apps/mobile`) |

### 3.1 Android family (Media3)

- **Formats:** HLS, DASH, SmoothStreaming, progressive (MP4/MKV/WebM), MPEG-TS over HTTP, and RTSP via `media3-exoplayer-rtsp`.
- **Tracks:** `TrackSelectionParameters` for audio language, subtitles (WebVTT, TTML, SSA via extension, CEA-608/708) and video quality caps.
- **Recovery:** `LoadErrorHandlingPolicy` plus app-level retry (§5.3). `MediaSession` handles background audio, PiP and remote controls.
- **Codecs:** depend on the device's hardware decoders. The **FFmpeg decoder extension** (audio: AC-3/E-AC-3/DTS/TrueHD) must be built from source and is LGPL/GPL depending on the build flags. Ship only an LGPL configuration, link dynamically, publish notices, and get legal sign-off. *(Open decision)*
- **Modules:** `:app-mobile`, `:app-tv`, `:core-player`, `:core-data`, `:core-designsystem` (generated tokens), `:feature-*`.

### 3.2 Apple family (AVFoundation)

- **AVPlayer handles:** HLS (TS or fMP4 segments), MP4/MOV, FairPlay. It does **not** play raw MPEG-TS over HTTP (non-HLS), MKV, FLV, or many audio codecs inside TS (for example AC-3 in raw TS). Many IPTV sources deliver exactly these formats.
- **Secondary engine *(Open decision)*:** add one behind the `PlayerEngine` protocol and select it automatically when stream detection or a probe says AVPlayer can't play the stream.
  - **VLCKit** (libVLC, LGPL 2.1+): App Store distribution of LGPL code requires allowing relinking, so dynamic framework, notices and object files. Needs legal review.
  - **KSPlayer** (FFmpeg-based, GPL/LGPL depending on build; check the commercial licence).
  - **Custom FFmpeg remux-to-HLS on device:** high effort.
- **Tracks:** `AVMediaSelectionGroup` (audible, legible) for audio and subtitles; `preferredPeakBitRate` for quality caps.
- **Aspect:** `AVPlayerLayer.videoGravity` (`resizeAspect` / `resizeAspectFill` / `resize`).
- **tvOS:** shares the player and data packages via Swift Package Manager (`NexusPlayer`, `NexusData`, `NexusDesign`). Has its own UI target.

### 3.3 Web

- React + TypeScript + Vite.
- **Playback:** hls.js (MSE) for HLS; mpegts.js for MPEG-TS/FLV live; native `<video>` for Safari HLS and progressive files.
- **Browser constraints (documented to users):**
  - Sources must send CORS headers.
  - An HTTPS page can't load `http://` streams (mixed content).
  - Codec support follows the browser (HEVC and AC-3 are often unavailable).
  - Custom User-Agent/Referer headers can't be set.
- The backend will **not** offer a stream proxy to work around these limits (Principle 2).

## 4. Shared layers (monorepo)

| Package | Purpose | Status |
|---|---|---|
| `packages/design-tokens` | `tokens.json` → `tokens.css`, `tokens.ts`, `NexusTokens.kt`, `NexusTokens.swift` via a build script; outputs committed for native teams | Implemented |
| `packages/core` | TS domain core: M3U parser, Xtream Codes URL/types, XMLTV EPG parser, stream-kind detection, now/next | Implemented |
| `packages/ui` | React component library (buttons, cards, rows, sheets, states, monogram placeholder) | Implemented |
| `apps/mobile` | React/TS mobile prototype (Splash, Home, Live TV, Cinema, Player) | Prototype |

`apps/mobile` validates UX and navigation. It is also the seed of the Web Player. **Native apps are the shipping targets for mobile and TV.** Domain logic from `packages/core` will be ported to Kotlin and Swift, with shared JSON test fixtures (to be added under `packages/core/fixtures` when the first native port starts) so the three implementations behave the same. *(Planned)*

## 5. PlayerEngine abstraction

### 5.1 Contract (language-neutral)

The TypeScript form of this contract is implemented in `packages/core/src/player.ts` (`PlayerEngine`, `PlayerSnapshot`, `AspectMode`). The web implementation is `apps/mobile/src/player/WebPlayerEngine.ts` *(Prototype, tested)*. Native engines mirror the same names.

```
interface PlayerEngine {
  load(source: MediaSource, opts: { startPosition?, autoplay?, buffer?: BufferConfig })
  play(); pause(); seek(positionMs); stop(); release()
  state: idle | loading | buffering | playing | paused | ended | error
  isLive: Boolean; position; duration; bufferedAhead
  videoTracks / audioTracks / subtitleTracks : [Track]
  selectAudio(id); selectSubtitle(id | off); selectQuality(id | auto)
  setAspect(fit | fill | stretch | 16:9 | 4:3)
  events: stateChanged, tracksChanged, error(PlayerError), stall, bitrateChanged
}
```

### 5.2 Mapping

| Capability | Media3 | AVPlayer | Web |
|---|---|---|---|
| HLS | `HlsMediaSource` | native | hls.js / Safari native |
| MPEG-TS live | `ProgressiveMediaSource` + TS extractor | ✗ → secondary engine | mpegts.js |
| Audio/subtitle tracks | `TrackSelectionParameters` | `AVMediaSelectionGroup` | `hls.audioTracks` / `subtitleTracks`, `video.textTracks` |
| Quality | `setMaxVideoSize` / overrides | `preferredPeakBitRate` | `hls.currentLevel` |
| Aspect | `AspectRatioFrameLayout` resize modes | `videoGravity` | CSS `object-fit` / transform |
| Buffer | `DefaultLoadControl` | `preferredForwardBufferDuration` | `maxBufferLength`, `liveSyncDuration` |

### 5.3 Error taxonomy and recovery

| Error class | Examples | Policy |
|---|---|---|
| `network` | timeout, 5xx, DNS | Retry with exponential backoff and ±20% jitter (1s, 2s, 4s, 8s; cap 15s; max 4 attempts), each with a fresh pipeline. VOD resumes at the last position; live rejoins the live edge. The budget resets after 8s of healthy playback. |
| `http_auth` | 401/403 | No retry. Tell the user to check source credentials or subscription. |
| `not_found` | 404/410 | No retry. Show the error and offer a manual "Try again". |
| `media_decode` | codec error, corrupt segment | Recover the media pipeline once (`hls.recoverMediaError`, ExoPlayer re-prepare), then try the alternate engine, then fail. |
| `unsupported` | codec or container unsupported | Switch to the alternate engine if one exists; otherwise show a clear message. |
| `drm` | protected content | Fail. DRM is never circumvented. |

The recovery policy is a pure, tested state machine: `packages/core/src/recovery.ts` (`RecoveryPolicy`, `classifyHttpStatus`) *(Implemented)*, consumed by `WebPlayerEngine` *(Prototype)*. Native players port the same policy and test cases.

## 6. Offline and data layer

- **Local stores:**
  - Android: Room (SQLite) plus DataStore for preferences.
  - Apple: SwiftData, or GRDB if we need control over large EPG tables.
  - Web: IndexedDB (`apps/mobile/src/storage`): stores `sources`, `channels` (sealed), `epg`, `keys`, `meta`. Small preferences (library, channel health, aspect) stay in localStorage.
- **Catalog cache:** parsed playlists and EPG are stored locally with ETag/Last-Modified revalidation. EPG is pruned to a rolling window (for example −6 h to +48 h).
- **Sync engine *(Planned)*:**
  - Syncs favorites, progress and preferences.
  - Each record holds `(entity, key, field, value, updated_at, device_id, version)`.
  - Conflicts resolve **last-writer-wins per field**, using server-assigned timestamps.
  - Progress keeps the max position unless the item is marked finished.
  - Deletes are tombstones.
  - Pulls use `since` cursors; pushes send batched upserts with `If-Match` versions.
- **Sources on the web (Sprint 2A).** `SourceManager` (`apps/mobile/src/sources`) implements the `SourceRecord` contract from `@nexus/core`:
  - **Add:** validates input; seals the secret (Xtream password, playlist URL, guide URL) with AES-GCM-256 under a non-extractable WebCrypto key.
  - **Sync:** requires the authorisation attestation. It fetches the playlist or Xtream API directly from the device, normalises channels (stable keys, country, category), and stores the channel list sealed, because stream URLs embed credentials. It then fetches the guide (custom URL › playlist `url-tvg` › Xtream `xmltv.php`), gunzips it, matches channels by id and then by normalised name on a Web Worker, and keeps a −2 h…+36 h window. Matching (core `matchEpgChannels`) keeps channel numbers significant ("SKY 10" ≠ "SKY 1"; HD/FHD/SD/4K and superscripts like "²" are ignored). When channels of a numbered family ("Cine SKY 10…14", "ESPN"/"ESPN 2") resolve to the same guide id — typically because the provider gave them all one `epg_channel_id` — a numbered channel keeps that id only if the id encodes its number or a guide display-name equals its name; otherwise it uses its own per-number guide channel if one exists, else gets no guide ("Sem guia") rather than a sibling's programmes. The un-numbered channel ("Cine SKY") keeps the mapping.
  - **Errors:** `SourceError` (core `net.ts`) carries a stable `code` (`network`, `auth`, `server`, `not-found`, `invalid-playlist`, `empty`, `expired`, `invalid-input`, `cancelled`, `unknown`), a `reason` and `params`. Records keep `errorInfo` / `epgErrorInfo`; the app translates code + reason (`apps/mobile/src/sources/text.ts`) and falls back to core's English message. URLs never appear in messages.
  - **Transactional writes:** a sync downloads and validates everything first (playlist non-empty and with stream URLs, guide parsed with programmes), then writes VOD → guide + guide channel list → channels → record. A failure, cancellation (`AbortSignal`) or empty result never replaces or deletes stored data; a failed guide keeps the previous guide and channel links. A source removed while syncing is never written back.
  - **Refresh scheduler** (`apps/mobile/src/state/refresh.ts`): interval from the last successful sync (Off/6 h/12 h/daily), ≥ 15 min between attempts per source, one source at a time, transient errors retried with backoff (automatic runs: 3 attempts, 20 s base; "Update all": 2 attempts; a single source: no silent retry). It runs only while the app is open: on start, on `visibilitychange` → visible, and every 5 min. There is **no background scheduling** (no WorkManager / BGTaskScheduler yet).
  - **Channel customisation** (`state/channelPrefs.ts`, localStorage `nexus.channelPrefs.v1`): per source, keyed by stable channel keys and group labels. Applied in one place, `SourcesRepository.channels()` → core `applyChannelPrefs()` (hidden removed, groups/channels ordered, duplicates collapsed, user numbers, manual guide mapping, then unique numbers). Manual guide ids are passed to the guide parser so their programmes are kept.
  - **Diagnostics** (`state/diagnostics.ts` over core `diagnostics.ts`): read-only; ≤ 4 concurrent requests, per-request timeouts, cancellable; stream probes read ≤ 2 KB with a `Range` header and abort. Verdicts are categorised (connectivity, auth, provider, playlist, player, inconclusive); HTTP errors are always the provider's, and "no answer at all" is never blamed on a format. Reports are redacted (`redactText`).
  - **Catch-up** (core `catchup.ts`): `catchupUrls(channel, programme, now)` builds candidate archive URLs from `Channel.catchup` (Xtream `tv_archive`, M3U `catchup*` attributes or header defaults). Formats follow public conventions (Kodi IPTV Simple, Xtream); none has been checked against a real provider.
  - **Aggregation:** `SourcesRepository` aggregates enabled sources (including the removable built-in demo source) and merges their guides into one `EpgIndex`.
- **Content identity:** an item key is a hash of the normalized source ID plus the stream ID (Xtream) or tvg-id/URL (M3U), so sync never needs raw URLs.

## 7. Backend (NEXUS Cloud)

NestJS modular monolith (Node LTS, TypeScript), PostgreSQL, Redis. OpenAPI draft: `docs/api/openapi.yaml`. *(Planned)*

| Module | Responsibility |
|---|---|
| `auth` | Registration, login, refresh rotation, logout, password reset, Sign in with Apple / Google |
| `accounts` | Profile, GDPR export/delete |
| `devices` | Register, list, rename, revoke; active-device limit |
| `licensing` | Trial lifecycle, license state machine, signed entitlement token |
| `entitlements` | Resolve the effective entitlement across purchases from every store |
| `store-receipts` | `apple` (App Store Server API, Notifications V2), `google` (Play Developer API, RTDN), `amazon` (RVS), `web` (Stripe or MoR webhooks) |
| `sync` | Favorites, progress, preferences; encrypted source blobs (opt-in) |
| `epg-metadata` | Optional, user-triggered artwork/metadata enrichment (TMDB-like provider, per its terms); never fetches media |
| `ai` | NL search and recommendations (§10) |
| `notifications` | Trial-ending reminders (push/email, opt-in) |
| `admin` | Support tooling: license lookup, manual grant/revoke, audit view |

### 7.1 PostgreSQL schema sketch

```sql
users(id uuid pk, email citext unique, password_hash text null, email_verified_at, locale, created_at, deleted_at)
identities(id, user_id fk, provider text, provider_sub text, unique(provider, provider_sub))
devices(id uuid pk, user_id fk, platform text, model text, name text, app_version, attestation_status,
        last_seen_at, revoked_at, created_at)
refresh_tokens(id, user_id, device_id, token_hash, family_id, expires_at, rotated_at, revoked_at)
trials(id, user_id unique, started_at, ends_at, device_id, integrity_verdict jsonb)
purchases(id, user_id, store text, product_id, store_txn_id unique, original_txn_id, state text,
          purchased_at, revoked_at, raw jsonb, verified_at)
licenses(id, user_id unique, state text, source_purchase_id fk null, granted_at, revoked_at)
entitlements_view  -- derived: effective tier, trial_ends_at, license_state
sync_items(user_id, entity text, item_key text, field text, value jsonb, version bigint,
           updated_at, device_id, deleted bool, primary key(user_id, entity, item_key, field))
encrypted_sources(id, user_id, ciphertext bytea, key_version, updated_at)
audit_log(id bigserial, actor text, user_id, action text, details jsonb, at timestamptz)
```

### 7.2 Redis

- Rate limiting (sliding window, per IP and per account).
- Refresh-token reuse detection and denylist.
- Short-lived caches (entitlement lookups, JWKS).
- Idempotency keys.
- **BullMQ** queues: store webhook processing, periodic receipt re-validation, trial-ending notifications, GDPR export jobs.

## 8. Security

- **Tokens:** short-lived access JWT (ES256, 15 min) plus an opaque refresh token. Refresh tokens are **device-bound**, rotate on every use, and revoke the whole family when reuse is detected.
- **Passwords:** argon2id. Optional passkeys later.
- **Trial abuse prevention:** Play Integrity API, Apple App Attest / DeviceCheck, Amazon device checks, and one trial per account plus attested device.
- **Transport:** TLS 1.2+ everywhere, HSTS on the web.
- **Secrets:** environment or a cloud secret manager only, **never in git**. CI runs secret scanning (gitleaks).
- **Standards:** OWASP ASVS Level 2 target; dependency scanning (Dependabot / `npm audit`); SAST in CI.
- **Privacy (GDPR):** data minimization (no viewing data unless sync is on), consent for AI, export and delete endpoints, EU data residency option, DPA with sub-processors.
- **Client:** source credentials in Keystore / Keychain. No tokens in logs.

## 9. Observability

- **OpenTelemetry** traces, metrics and logs (backend) to an OTLP collector.
- Structured JSON logs with request IDs and no PII.
- Crash and error reporting through a Sentry-like service (Crashlytics is an alternative on Android).
- **Playback QoE metrics** (opt-in, anonymous): startup time, rebuffer ratio, error class. Never the URL.

## 10. NEXUS AI *(Planned)*

**Goal:** natural-language search ("French thrillers from the 90s", "football on now"), recommendations and discovery, over the user's **own** catalog metadata.

- **Placement:** backend `ai` module. Clients never hold an LLM API key.
- **Model:** Claude via the official `@anthropic-ai/sdk` (TypeScript).
  - Default model `claude-opus-5-5`. The model per route is tuned with an eval before launch.
  - Opus 5.5 defaults to `medium` effort, so set `output_config.effort` explicitly per route (for example `low` for query parsing).
- **Data boundary:**
  - The LLM never sees source credentials or stream URLs.
  - With user consent, the client sends a compact catalog digest (IDs, titles, genres, years, channel names, current/next EPG titles), or the backend queries a per-user metadata index built from that digest.
- **Pattern:**
  1. **Parse:** turn the query into a structured filter with structured outputs (`output_config: { format: ... }` / `client.messages.parse()`).
     - Alternative: tool use with `strict: true` tools (`search_catalog`, `get_epg_now`, `get_watch_history`) and `tool_choice: auto`. Forced `tool_choice` `any`/`tool` returns 400 on Opus 5.5.
  2. **Execute:** run the filter deterministically against the catalog index, on device or on the backend.
  3. **Rank and explain:** rank with deterministic heuristics; the LLM optionally re-ranks the top N and writes short "because you watched…" reasons.
- **Recommendations:** hybrid. Local signals (history, favorites, completion, time of day) and simple heuristics come first; the LLM is used for explanations and re-ranking only.
- **Robustness:**
  - Check `stop_reason` before reading content and handle `"refusal"`.
  - Enable server-side fallbacks (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`).
  - Typed SDK errors, retries on 429/5xx, timeouts.
- **Cost and latency:** cache the stable system prompt (prompt caching), keep digests compact, rate-limit per license, and fall back to plain keyword search when the AI is unavailable.
- **Privacy:** opt-in. User data is not used for model training. Digests aren't stored beyond the request unless the user enables the index.

```ts
// Illustrative only: not implemented. Verify against current SDK docs before coding.
const res = await anthropic.messages.parse({
  model: 'claude-opus-5-5',
  max_tokens: 1024,
  output_config: { effort: 'low', format: zodOutputFormat(SearchFilter) },
  system: [{ type: 'text', text: SEARCH_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
  messages: [{ role: 'user', content: `${digestSummary}\n\nQuery: ${query}` }],
});
if (res.stop_reason === 'refusal') return keywordSearch(query);
return catalogIndex.query(res.parsed_output);
```

## 11. NEXUS DVR *(Planned: architecture only)*

Recording is enabled **only** for sources the user marks as authorized for recording, only where the stream is not DRM-protected, and only where the platform allows it. DRM is never circumvented. **We do not promise universal recording compatibility.** Each source/stream is probed and recording is offered only when capture is technically possible.

- **v1 is on-device recording only.** A cloud/network DVR is **out of scope**. It could only be considered later with licensed partner sources that grant recording rights.
- **Recording types:**
  - **Immediate:** record the current channel from now until stop, a duration, or the end of the EPG programme.
  - **Scheduled:** manual channel plus a time window.
  - **EPG-based:** from a programme entry, with pre/post padding and optional series rules matched on title/series ID.
- **Pipeline (Android):**
  1. A scheduler (WorkManager, plus `AlarmManager.setExactAndAllowWhileIdle` with the exact-alarm permission) starts a **foreground service** of type `dataSync`/`mediaProcessing`.
  2. Capture writes to app-specific storage:
     - **HLS:** download media segments and rewrite to a local playlist (Media3 `HlsDownloader`/`CacheWriter` for live windows).
     - **MPEG-TS:** byte-stream capture to a `.ts` file.
  3. Integrity check, then the item is indexed in the local library.
- **Storage management:** per-app quota (user-set), free-space guard, auto-delete policies (keep last N episodes, oldest first), progress shown in the library.
- **Sync:** recording **metadata only** (title, channel, time, duration, watched state) syncs through NEXUS Cloud. Media files never leave the device.

| Capability | Android mobile | Android TV / Google TV / Fire TV | iPhone / iPad | Apple TV | Web |
|---|---|---|---|---|---|
| Immediate recording | Planned | Planned (storage-limited) | Foreground-only, limited | ✗ | ✗ |
| Scheduled / EPG recording | Planned | Planned (device must stay powered; storage-limited) | ✗ (background limits make it unreliable) | ✗ | ✗ |
| HLS capture | Yes | Yes | `AVAssetDownloadURLSession` for downloadable/VOD-like HLS only | ✗ | ✗ |
| Raw TS capture | Yes | Yes | Only with secondary engine, foreground | ✗ | ✗ |
| Library playback | Yes | Yes | Yes (if recorded) | Synced metadata only | Synced metadata only |

*tvOS has no persistent large local storage, and browsers have no reliable background execution or file storage, so neither records.*

## 12. CI/CD and environments

- **GitHub Actions *(Implemented for JS packages)*:** install, typecheck, unit tests, build for `packages/*` and `apps/mobile`, and a design-token drift check.
- **Planned:**
  - Android: Gradle build, unit tests, instrumented tests on an emulator, `assembleRelease`.
  - Apple: `xcodebuild test` on macOS runners.
  - **fastlane** for signing and store upload.
  - Backend: Docker image, migrations (Prisma or TypeORM: open decision), integration tests against Postgres/Redis service containers.
- **Environments:**
  - `local` (docker-compose: postgres, redis, api)
  - `dev` (auto-deploy from main)
  - `staging` (store sandbox credentials)
  - `production`
  - Config through environment variables; secrets from a secret manager.
- **Branching:** short-lived feature branches, PRs with review, squash merge, semantic versioning per app.

## 13. Open decisions

1. Secondary playback engine on Apple (VLCKit vs KSPlayer vs none) and its LGPL/GPL compliance.
2. FFmpeg audio extension on Android: build configuration and licensing.
3. Web payments: Stripe + Stripe Tax vs a Merchant of Record (Paddle / Lemon Squeezy) for global VAT/OSS.
4. Active-device limit per license (proposal: 5).
5. AI model and effort per route (search parsing, re-ranking, explanations), decided by an eval.
6. ORM/migrations tool (Prisma vs TypeORM vs Drizzle) and hosting provider/region.
7. Whether source sync (E2E-encrypted) ships in v1.
8. Metadata/artwork provider for user catalogs and its license terms.
9. Family Sharing for the Apple lifetime purchase.
