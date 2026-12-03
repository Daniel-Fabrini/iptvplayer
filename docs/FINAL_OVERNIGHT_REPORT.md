# NEXUS — Final overnight report

Date: 2026-12-03 · Branch `ccr-eac797a2-kawiwj` · PR #1 (draft, **not merged**) · Audit: `docs/AUTONOMOUS_DEVELOPMENT_REPORT.md`

## 1. Summary

| Result | Evidence |
|---|---|
| **Android APK built** — debug (signed with the CI debug key) and release (unsigned) | GitHub Actions job `android`, artifact `nexus-android`; files in `artifacts/android/` |
| Package ids verified: `app.nexus.player.debug` / `app.nexus.player`, minSdk 24, targetSdk 35 | `artifacts/android/badging-*.txt` (aapt2) |
| Debug signature verified (APK Signature Scheme v2, "Android Debug" cert); release confirmed unsigned | `artifacts/android/signature-*.txt` (apksigner) |
| APK contains the bundled UI, native player and Media3 HLS / DASH / MPEG-TS support | `unzip -l` + dex class check (section 5) |
| 186 JS tests + 5 Kotlin JVM tests pass; strict typecheck clean; CI green | section 4 |
| **APK not run on any emulator or device** | no Android SDK / KVM in the container (section 7) |

## 2. Commits in this mission

| Commit | Content |
|---|---|
| `7fe953d` | Android app (Kotlin shell + Media3 player), JS↔native bridge, core: Xtream VOD/series, language + duplicates, local recommendations, licensing state machine, sports abstraction, perf script, CI Android job |
| `625785c` | Cinema with real Xtream movies/series (encrypted `vod` store, on-demand episodes, provider posters), Android docs, audit |
| next commit | APK artifacts (from CI run 47011080749 on `625785c`) + verification files, final report, feature status |

No force-push, no history rewrite, nothing merged into `main`.

## 3. What was built

### Android (critical item)
Hybrid by design, described honestly in `docs/android.md`:
- **UI**: the approved React interface bundled inside the APK (`assets/www`, 83 files), served by `WebViewAssetLoader`. No remote code; navigation to any other origin is refused; no file access.
- **Playback: native Media3 ExoPlayer** (`PlayerActivity`): HLS, DASH, MPEG-TS, progressive; ABR; manual quality limited to the stream's own renditions; audio/subtitle tracks; Fit / Fill / Stretch; previous / next channel and CH± keys; reconnection with backoff (1 → 8 s, 4 attempts); offline detection with automatic resume; behind-live-window recovery; PiP; screen kept on.
- **Networking: native HTTP** for playlists, guides and the Xtream API (no CORS), 150 MB cap, URLs never logged.
- Backups and device transfer of app data disabled. Release build minified; release signing read from an uncommitted `keystore.properties`.
- Luxury Dark only: the six token colours and the N monogram (adaptive icon + TV banner).
- **Not** a Jetpack Compose UI. That remains a roadmap item.

### Cinema
Xtream sources now import movies and series (`get_vod_*`, `get_series*`) during sync (failure is non-fatal). Details:
- The catalogue is stored **encrypted**.
- Series episodes are fetched on first open and cached.
- Provider posters are shown over the generated artwork, which serves as the fallback.
- The Demo badge appears only when demo items are shown.

### Live TV (core, not yet surfaced in the UI)
- `normalizeLanguage` / `channelLanguage` (explicit tvg-language, or inferred from the country and marked as inferred).
- `findDuplicates` / `collapseDuplicates` (same tvg-id, or same normalised name within a country), keeping fallbacks.
- `claimedQuality`: quality claimed by the name is treated as a label, never as a measurement.

### NEXUS suggestions (local, not AI)
`recommend()` is an on-device heuristic: affinity × recency × time of day, plus "on now" matching. Every result carries its reason. Zapping is ignored, finished titles are excluded, and there are no suggestions without history. It must not be presented as generative AI.

### Licensing
`deriveLicenseStatus()` covers: signed out, free, trial active (3 days), trial expired, licensed (€6.99 lifetime), revoked, device limit (5), and verification required (7-day offline grace, or a different device).
- `startTrial()` allows the trial once per account.
- The only payment provider shipped is `UNCONFIGURED_PAYMENTS`, which rejects purchase and restore. **No payment integration exists.**

### Sports
- `SportsProvider` interface.
- `whereToWatch()` links listed broadcasters to channels in the user's *own* sources only.
- `DemoSportsProvider` supplies fictional teams, with `demo: true` on every record and a "Demo data" attribution.
- No scraping, restreaming or DRM bypass.

### DVR / account and sync
Architecture only, unchanged (`docs/architecture.md`, `docs/api/`). Not implemented.

## 4. Tests

| Suite | Result |
|---|---|
| Vitest (core, ui, mobile) | **186 passed** (was 161): new catalogue, recommendation, licensing, sports, Xtream VOD, native bridge and SourceManager VOD tests |
| Kotlin JVM unit tests (`PlayRequestTest`: parsing, URL-scheme filtering, container detection, retry policy, credential redaction) | 5 passed, run locally on JDK 21 and in CI via `testDebugUnitTest` |
| Typecheck | clean |
| CI run for `7fe953d` | both jobs success |

The 15-step browser e2e from Sprint 2A (`scripts/validation/real-playback.cjs`) was not re-run against the Android build, because no device was available.

## 5. APK evidence

```
nexus-debug.apk            app.nexus.player.debug  0.3.0-debug  v2-signed (CN=Android Debug)
nexus-release-unsigned.apk app.nexus.player        0.3.0        unsigned
dex contains: app/nexus/player/{MainActivity,NexusBridge,PlayerActivity},
              androidx/media3/exoplayer/hls/HlsMediaSource, .../dash/DashMediaSource, androidx/media3/extractor/ts/TsExtractor
```
SHA-256 values are in `artifacts/android/SHA256SUMS`. Install instructions are in `docs/android.md`.

## 6. Performance

From `scripts/perf/catalog-perf.ts` (Node 22, 4 vCPU container); results in `docs/validation/perf-results.json`.

| Channels | Guide (programmes / MB) | parse M3U | normalise | dedupe | parse XMLTV | build EPG index | now/next for all channels | recommend |
|---|---|---|---|---|---|---|---|---|
| 100 | 4.8k / 0.8 | 0.8 ms | 1.8 ms | 0.7 ms | 32 ms | 2 ms | 0.4 ms | 6 ms |
| 1 000 | 48k / 8.3 | 4 ms | 2 ms | 1 ms | 279 ms | 8 ms | 1.5 ms | 2 ms |
| 3 000 | 144k / 25 | 7 ms | 9 ms | 4 ms | 661 ms | 16 ms | 3 ms | 7 ms |
| 10 000 | 480k / 84 | 36 ms | 20 ms | 13 ms | 2.5 s | 57 ms | 15 ms | 29 ms |

XMLTV parsing runs on a Web Worker, so it doesn't block the UI. The data is synthetic; real device timings, especially on Android TV hardware, are not measured.

## 7. Security review (this mission's changes)

| Item | Finding |
|---|---|
| JS bridge exposure | Only the bundled origin can load: navigation elsewhere is refused, and the CSP has no third-party frames (`default-src 'self'`). Play requests accept http(s) URLs only (tested: `file:` and `javascript:` are rejected). |
| Credentials | Xtream VOD catalogues and episode URLs are sealed with AES-GCM (test asserts no password or title in the stored blob). Native code never logs URLs; `redactHost()` is available for diagnostics. |
| Backups | `allowBackup=false` plus data-extraction rules exclude all domains. |
| Cleartext | Permitted for provider compatibility; already warned in the UI. **Open (medium):** credentials sent to HTTP providers are visible on the network, a property of the provider. |
| Secrets at rest on Android | WebCrypto non-extractable key inside the WebView. **Open (medium):** move to an Android Keystore-wrapped key. |
| Signing | No keystore or password committed; release is unsigned unless `keystore.properties` exists locally. |
| Payments | None active; `UNCONFIGURED_PAYMENTS` cannot produce receipts. |

No critical issue is open.

## 8. Working, incomplete, owner-dependent

**Working (tested):** everything from Sprint 2A, plus:
- Android build pipeline and APK.
- Native player code paths (compiled; logic unit-tested).
- Xtream VOD/series import (tested against fixtures).
- Core modules for language, duplicates, recommendations, licensing and sports.

**Incomplete:**
- No device or emulator run of the APK.
- Language filter, duplicate collapsing and recommendations are not yet shown in the UI.
- No sports screen.
- No licensing UI or backend.
- DVR, account sync and Keystore secrets not implemented.
- No Compose UI.
- No auto-sync scheduler.
- Web DASH still "planned"; DASH works only in the Android player.

**Needs the owner:**
- An authorised Xtream account and M3U URL for real-provider validation.
- A physical Android phone or TV, or an emulator host.
- Accepting the Android SDK licence for local builds.
- Sports-data API licence.
- Store / payment sandbox accounts.
- Release signing key.
- Safari and Firefox testing.

## 9. Next phase (proposed)

1. Install the debug APK on a phone and an Android TV, then run the 15-step e2e and record the results.
2. Add the Live TV UI: language filter, duplicate toggle, auto-sync interval with last successful sync.
3. Home: "Suggestions from your viewing" row using `recommend()`, with reasons shown.
4. Keystore-wrapped secret key on Android.
5. Licensing backend plus Play Billing sandbox, validated with real sandbox transactions before any "ready" claim.
6. Compose rewrite of the player chrome, then the screens, keeping the design tokens.
