# NEXUS 0.4 — Reliability audit against end-user complaints about IPTV players

Product rule for this round (owner): **reliability and transparency first, then convenience, then differentiators.**
A feature counts as done only when its logic exists and is exercised by tests; a button or a class is not evidence.
"Validated on a device" is never claimed: no phone, Android TV or Fire TV was available to this work.

Legend: **TESTED** = implemented and covered by automated tests · **NOT VALIDATED** = implemented, no automated or device evidence ·
**PARTIAL** · **MISSING** · **BLOCKED** = depends on something external that is not available.

## Baseline (branch state at 0.3.1, commit 35cfd74, before this round)

| # | Complaint theme | Baseline | Evidence (files) |
|---|---|---|---|
| 1 | Unstable playback (buffering, freezes, black screen, crashes) | PARTIAL | Web: `player/WebPlayerEngine.ts` has recovery with backoff (tests in `WebPlayerEngine.test.ts`). Native `PlayerActivity.kt`: retry button only, no automatic reconnect, no network-callback resume, errors not classified. Public-stream check `scripts/validation/real-playback.cjs` (15/15, desktop Chromium only). |
| 2 | Payments / licences / unexpected charges | TESTED (absent by design) | `packages/core/src/licensing.ts` is not wired to any UI; `app.test.tsx` asserts no Premium UI. No ads, no purchases. |
| 3 | No support / abandoned app | MISSING | No in-app help, privacy or transparency page. |
| 4 | Player failure vs provider failure confusion | PARTIAL | Source errors shown in `Sources.tsx`; channel health in `state/health.ts`. No guided diagnosis, errors not attributed. |
| 5 | EPG not loading / not updating / wrong times | PARTIAL | `packages/core/src/epg.ts`, `sources/guide.worker.ts`; 6 h guide in Live TV. Guide refreshes only on manual sync; no external XMLTV editing after creation, no manual mapping, no time correction. |
| 6 | Xtream login fails where M3U works | PARTIAL | `packages/core/src/xtream.ts` with fake-fetch tests; error causes not distinguished (auth vs server vs network). |
| 7 | Lost playlists, favourites, settings | PARTIAL | Sources in IndexedDB, secrets sealed (`storage/secretBox.ts`, Android `SecureStore.kt`); a failed sync keeps channels. No backup/restore. |
| 8 | Large lists freeze the UI | PARTIAL | `layout/VirtualList.tsx` in Live TV; no 20k-channel benchmark; guide grid renders all rows. |
| 9 | Missing Chromecast, AirPlay, PiP, resume, recording, multiview | PARTIAL | PiP (native, not device-validated), VOD resume (web progress only; native playback did not report progress). Chromecast, AirPlay, recording, multiview: MISSING. |
| 10 | Confusing interfaces, hard-to-find features | PARTIAL | Device feedback on 0.3.1: player looked unfinished, mixed English UI, no settings hub. |


## After this round (0.4.0)

Classification uses the five levels requested by the owner: **IMPLEMENTADO E TESTADO** (automated tests), **IMPLEMENTADO, MAS NÃO VALIDADO**
(logic exists, no automated or device evidence), **PARCIAL**, **NÃO IMPLEMENTADO**, **BLOQUEADO POR DEPENDÊNCIA EXTERNA**.
Automated tests ran in CI (Vitest/jsdom for the app, JVM unit tests + Android lint for the shell). **Nothing was run on a physical phone,
Android TV or Fire TV**, so "device behaviour" items are at most *implementado, mas não validado* in that respect.

| # | Theme | 0.4.0 | Evidence |
|---|---|---|---|
| 1 | Unstable playback | IMPLEMENTADO E TESTADO (logic) · NÃO VALIDADO em dispositivo | Native `PlayerLogic.kt` + `PlayRequest.kt`: error classification (provider/auth/not-found vs network vs decoder), bounded exponential backoff, live-edge rejoin, decoder recovery, wait-for-network via `ConnectivityManager.NetworkCallback` in `PlayerActivity.kt`; VOD resume position kept across reconnects, background and process death. JVM tests `PlayerLogicTest.kt`, `PlayRequestTest.kt`, `MediaErrorCodesTest.kt`. Web engine: `WebPlayerEngine.test.ts`. Format honesty: unsupported formats are refused with an explanation (`native-player.test.tsx`). |
| 2 | Payments / unexpected charges | IMPLEMENTADO E TESTADO (absent by design) | No ads, purchases or subscriptions; stated on the About page (`screens/About.tsx`, `settings.test.tsx`). |
| 3 | No support / abandoned app | IMPLEMENTADO E TESTADO | Settings → About: version, privacy (what is stored, on-device only, no telemetry), no ads/charges, limitations, how to report a problem with a redacted diagnostic report. |
| 4 | Player vs provider confusion | IMPLEMENTADO E TESTADO | "Test my list" (`screens/Diagnostics.tsx`, `state/diagnostics.ts`, `packages/core/src/diagnostics.ts`) separates connectivity, server, authentication, playlist, guide, stream format and inconclusive results; the shared report redacts credentials (`diagnostics-screen.test.tsx`). Native player labels errors as provider / network / player. |
| 5 | EPG | IMPLEMENTADO E TESTADO | Automatic guide refresh (`state/refresh.ts`, `refresh.test.ts`); external XMLTV per source; manual channel↔guide mapping (`EpgMapping.tsx`, `epg-mapping.test.tsx`); offsets and DST (`epg-extra.test.ts`); virtualised D-pad grid (`GuideGrid.tsx`); programme search and details. Real provider guides: NÃO VALIDADO. |
| 6 | Xtream login vs M3U | PARCIAL | Diagnostics distinguish auth / expired / server / network for Xtream (fake-fetch tests). Not checked against a real Xtream panel: BLOQUEADO POR DEPENDÊNCIA EXTERNA (no provider account). |
| 7 | Lost playlists / settings | IMPLEMENTADO E TESTADO | Transactional sync keeps the previous channels and guide when an update fails (`transactional.test.ts`, `SourceManager.test.ts`); channel customisation survives refreshes (`channelPrefs`); backup/restore of sources, channel layout, guide mappings, favourites, progress, player and update settings, locks and child profiles, optional AES-GCM password, PIN never exported (`backup.test.ts`, `backupSources.test.ts`, `backup-ui.test.tsx`). |
| 8 | Large lists | IMPLEMENTADO E TESTADO (jsdom) · NÃO VALIDADO em dispositivo | 20 000-channel tests in `manage-channels.test.tsx` and `packages/core/test/prefs.test.ts`; virtualised channel list and guide grid. Frame-time on a low-end TV box not measured. |
| 9 | Chromecast, AirPlay, PiP, resume, recording, multiview | PARCIAL | PiP: implemented natively, NÃO VALIDADO em dispositivo. Resume / continue watching / watched: IMPLEMENTADO E TESTADO (`vod.test.tsx`, native progress hand-back). Catch-up: IMPLEMENTADO E TESTADO only for channels whose provider declares an archive (`catchup.test.ts`, `catchup.test.tsx`); URL formats NÃO VALIDADOS against real providers. Chromecast, AirPlay, recording, multiview: NÃO IMPLEMENTADO — deliberately deferred (see below). |
| 10 | Confusing interface | IMPLEMENTADO E TESTADO (structure) | Settings hub, full pt-PT / pt-BR / en translation incl. the native player (`i18n.test.ts` key parity), redesigned guide and player overlay. Usability with real users: not measured. |

### Deferred on purpose (P2)

Following the owner's rule (reliability before differentiators), these are **not** in 0.4.0 and no button for them exists:

- **Multiview** — needs several simultaneous decoders; most Android TV boxes support one or two hardware decoders, and failure modes would undermine the single-stream reliability work.
- **Chromecast** — requires the Google Cast SDK (Play Services) and a registered receiver application ID; it cannot be tested without a Cast device. 
- **AirPlay** — not available to Android apps.
- **Recording** — needs storage permissions, background download service and legal review of provider terms; out of scope until playback is validated on devices.
- **Background updates while the app is closed (WorkManager)** — the source and guide data live in the WebView's IndexedDB, which a background worker cannot open safely. Updates run on app start/resume and every few minutes while the app is open; this is stated in Settings → Automatic updates.
