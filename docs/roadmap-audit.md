# Roadmap audit (Phases 2–7 of the product feature list)

Date: 2026-12-04 · Branch `feature/country-flags-design-polish`.
Note: phase numbers follow the product feature list (organisation, EPG, playback, cloud, remote,
metadata), not `docs/roadmap.md` (which numbers platform phases). Status legend:
**OK** implemented & working · **Partial** · **No** not implemented · **Problems** implemented with problems.

Status below is the state **before** this branch's Phase 2 work; see "After this branch" at the end.

## Phase 2 — List organisation

| Item | Status | Evidence |
|---|---|---|
| Duplicate detection (quality variants) | Problems | `packages/core/src/catalog.ts` `findDuplicates`/`collapseDuplicates` (tvg-id or normalised name + country; rank via `claimedQuality`: UHD/4K=4, FHD=3, HD=2, SD=1) and `prefs.ts` `findSourceDuplicates` (per source, name+group or URL). `normalizeChannelName` (`epg.ts`) strips quality tags and country prefixes but **not** `²/³` markers; grouping by tvg-id alone can merge different channels that share a generic id; no way to pick a different preferred variant, no way to split a wrong grouping, no "N versions" UI. Toggle "Ocultar canais duplicados" in Live TV filters (`screens/LiveTv.tsx`, localStorage `nexus.prefs.hideDuplicates`) hides alternates. |
| Custom user groups | No | Only provider groups can be hidden/reordered/favourited (`state/channelPrefs.ts`, `screens/ManageChannels.tsx`). |
| Automatic group rules | No | Only fixed auto-categorisation (`organize.ts` `canonicalCategory`, `detectCountry`). |
| Cleanup tools (invalid names, empty groups, hide/restore) | Partial | Hide/restore channels and groups per source exist (`ManageChannels.tsx`, `channelPrefs.setChannelHidden/setGroupHidden`, "reset layout"). No summary of invalid names/URLs, no empty-group detection, no bulk hide. |

## Phase 3 — EPG

| Item | Status | Evidence |
|---|---|---|
| Programme reminders | No | No reminder/notification code in `apps/mobile/src` or `apps/android`. |
| Past/now/next navigation | OK | `screens/live/GuideGrid.tsx` (scroll back to `earliest` = max catch-up days, capped at 7 d), `EpgIndex.nowNext/range` (`core/epg.ts`), programme details sheet in `LiveTv.tsx`. Per-channel guide sheet shows only now→+window (no past). |
| Catch-up availability & errors | OK (Partial on errors) | `core/catchup.ts` (`catchupInfo`, `isCatchupAvailable`, xtream/default/append/shift/flussonic/xc templates, tests in `core/test/catchup.test.ts`); UI messages `live.archiveExpired` / `live.noArchive`; player `kind=catchup` route (`player/PlayerScreen.tsx`), `test/catchup.test.tsx`. Provider-side failures fall back to the generic player error (no catch-up-specific diagnosis). |

## Phase 4 — Playback

| Item | Status | Evidence |
|---|---|---|
| Per-series audio/subtitle memory | Implemented (this branch) | See "After this branch (Phase 4)". |
| Zapping time measurement/optimisation | Implemented (measurement); optimisation reviewed | See "After this branch (Phase 4)". |
| Pre-buffering | Evaluated, not implemented (by design) | See "Phase 4.3 evaluation". |
| Picture-in-Picture (Android) | Implemented, hardened | See "After this branch (Phase 4)". Not verified on device here. |
| Auto Frame Rate | Implemented (Android, when supported) | See "After this branch (Phase 4)". Not verified on device here. |

## Phases 5–7

| Item | Status | Evidence |
|---|---|---|
| Phase 5 cloud sync | No | Local only; `state/library.ts` comment points to future `/v1/sync/*` (`docs/api/openapi.yaml`). Local backup file exists (`state/backup.ts`, parts: language, sources, player, library, view, parental, channel prefs). |
| Phase 6 QR pairing / phone remote | No (before) → QR onboarding implemented, remote prepared | See "After this branch (Phase 6)". |
| Phase 7 TMDB metadata/trailers | No | Provider artwork/synopsis only (`MediaItem`). |
| Phase 7 recommendations | Partial | `core/recommend.ts` (+ tests) implemented but not used by any screen. |

## After this branch (Phase 2)

| Item | Status | Where |
|---|---|---|
| Variant detection (SD/HD/FHD/UHD/4K, H265/HEVC, 1080p/720p, `²/³`, country prefixes) | Implemented | `packages/core/src/variants.ts`, tests `packages/core/test/variants.test.ts` |
| Preferred variant / "not the same channel" | Implemented | `apps/mobile/src/state/organize.ts`, Live TV "N versions" sheet |
| "Hide duplicates" uses variant grouping | Implemented | `screens/LiveTv.tsx` |
| Custom groups | Implemented | `state/organize.ts`, `screens/CustomGroups.tsx`, Live TV chips + channel menu |
| Automatic rules (+ templates, perf test 20k) | Implemented | `packages/core/src/groupRules.ts`, `screens/GroupRules.tsx` |
| Cleanup tool | Implemented | `packages/core/src/cleanup.ts`, `screens/Cleanup.tsx` |
| Backup | Implemented | backup part `organize` in `state/organize.ts` |

## After this branch (Phase 3)

| Item | Status | Where |
|---|---|---|
| Programme reminders (model, dedupe, schedule, reconcile, expiry) | Implemented | `packages/core/src/reminders.ts`, tests `packages/core/test/reminders.test.ts` |
| Reminders in the app (create from programme details / channel guide, lead time, Reminders screen, backup) | Implemented | `state/reminders.ts`, `screens/live/ProgrammeDetails.tsx`, `screens/Reminders.tsx`, `layout/ReminderAgent.tsx` |
| Android notifications (AlarmManager exact/inexact, boot/update reschedule, POST_NOTIFICATIONS on first reminder, tap opens channel) | Implemented, **not verified on a device** | `apps/android/.../ReminderScheduler.kt`, `ReminderLogic.kt` (+ `ReminderLogicTest`), `MainActivity.kt`, `NexusBridge.kt` |
| Browser reminders | Implemented (only while the app is open; stated in the UI) | `layout/ReminderAgent.tsx` |
| Past/now/next navigation | Implemented | Clear states; per-channel guide now has earlier/later programmes; reasons when replay is impossible (`catchupAvailability` in `core/catchup.ts`) |
| Catch-up availability & errors | Implemented | "Catch-up N d" badge in Live TV rows; archive-specific failure messages (web `PlayerScreen.catchupErrorKey`, native `catchupFailure` + `PlayRequest.catchup`) |

## After this branch (Phase 4)

| Item | Status | Where |
|---|---|---|
| 4.1 Per-series audio/subtitle memory | Implemented | Pure matching in `packages/core/src/trackMemory.ts` (`pickTrack`, `pickSubtitle`, `choiceOf`; tests `packages/core/test/trackMemory.test.ts`) and Kotlin mirror `apps/android/.../TrackMemory.kt` (`TrackMemoryTest`). Web: `state/playbackMemory.ts` (`seriesTracks`, localStorage `nexus.player.seriesTracks.v1`, backup part `seriesTracks`), applied in `player/PlayerScreen.tsx` once the episode's tracks are known; recorded when the viewer picks a track in the player sheet. Native: `PlayRequest.series` carries `{id, audio?, subtitle?}`; `PlayerActivity.onSeriesTracks` applies it once per item with `TrackSelectionOverride` (subtitles off = text disabled) only when a matching track exists, otherwise the global prefs stay; the viewer's own changes (detected via `onTrackSelectionParametersChanged`, ignoring parameters the activity set itself) are queued as `PlayerEvents.track` → `window.__nexusTrackChoice`. Match order: exact language tag, base language, then label; label-only when the track has no language. |
| 4.2 Zap measurement | Implemented | Native: `PlayerActivity.playItem` stamps `SystemClock.elapsedRealtime()` for live items; `onRenderedFirstFrame` reports the difference as `PlayerEvents.zap` → `window.__nexusZap`. Web: stream `load()` → first `playing` event (`PlayerScreen`). Stored in `state/playbackMemory.ts` (`zapTimes`, last 20, never backed up); Settings → Player → "Channel switching times" lists them with medians for channel changes and first channel. |
| 4.2 Zap optimisation | Reviewed | Already optimal structurally: the native player reuses one ExoPlayer for every channel (`playItem` → `setMediaItem` + `prepare`; the player is only rebuilt for a decoder fallback or a new request), the web engine is reused (`WebPlayerEngine.load`). Live LoadControl default is `BufferMs.LIVE_DEFAULT` (playback start after 1.5 s buffered); not lowered without device measurements (risk of immediate rebuffering on slow providers). Start timeout 30 s / connect 15 s / read 20 s with classified errors (unchanged). Visual transition: zap card (number, name, "Switching channel…"/now playing) + loading status during the switch (unchanged). |
| 4.3 Pre-buffering | Evaluated, not implemented | See below. |
| 4.4 PiP | Hardened | `PlayerActivity`: PiP only when `FEATURE_PICTURE_IN_PICTURE` is present (many Android TV / Fire TV devices lack it: no params, no auto-enter, no button); auto-enter on Android 12+, `onUserLeaveHint` on 8–11 while playing. New "Guide" action (`nx_pip_guide`, live only, Android 12+ with PiP): enters PiP and brings `MainActivity` to the front at `#/live` (`ReminderLogic.LIVE_GUIDE_ROUTE`, validated route); tapping the PiP window returns to the full player (system behaviour). Hidden on Android 8–11 because the whole task is pinned there. |
| 4.5 Auto Frame Rate | Implemented | Pure selection `apps/android/.../FrameRateLogic.kt` (`pickMode`, `multiple`, `supportsSwitching`; `FrameRateLogicTest`). Android 12+: `Surface.setFrameRate(fps, FIXED_SOURCE, ONLY_IF_SEAMLESS / ALWAYS)`; Android 11: two-argument call (seamless only) or display-mode switch for "Always"; Android 7–10: "Always" only, via `preferredDisplayModeId` with a mode at the same resolution whose refresh rate is an integer multiple of the video frame rate. Media3's own frame-rate hint is turned off while the setting is on. Restored when leaving the player (`onStop`/`onDestroy`). Setting (default off) in Settings → Player, shown only when `NexusAndroid.autoFrameRateSupported()` (more than one refresh rate at the current resolution); "Only when seamless" shown only when `autoFrameRateSeamless()` (Android 11+). |

### Phase 4.2 — measuring zap time (before/after methodology)

No numbers are given here: they can only come from a real device and provider. To measure:

1. Install the debug APK on the device; use one provider and one list of live channels.
2. Settings → Player → "Channel switching times" → Clear measurements.
3. Open a live channel (recorded as "First channel"), then change channel 20 times with CH+/CH− waiting until the picture appears each time (recorded as "Channel change"). Only the last 20 are kept.
4. Read the medians. The clock starts when the player loads the stream — after the 400 ms zap debounce (`ZAP_DELAY_MS` / `ZAP_DEBOUNCE_MS`), which is excluded — and stops at the first rendered frame (native `onRenderedFirstFrame`) or the first `playing` event (web).
5. For a before/after comparison of any future change (e.g. a smaller `bufferForPlaybackMs`), repeat steps 2–4 on the same device, network and channel list for both builds and compare medians.

### Phase 4.3 evaluation — pre-buffering adjacent channels

Not implemented, on purpose:

- **Provider connection limits.** Most IPTV accounts allow 1–2 simultaneous connections (Xtream `max_connections`, shown in Diagnostics). Pre-buffering the next/previous channel opens a second (or third) stream: on a 1-connection account it would make the *current* channel fail with 401/403/458-style "too many connections", and providers may flag or ban accounts that repeatedly exceed the limit.
- **Bandwidth.** A second live stream doubles download (HD ≈ 4–8 Mbit/s each) for a channel the viewer may never select.
- **Unknown direction.** The viewer may go up, down, jump by number or pick from the guide; prefetching both neighbours triples the cost.
- **Cheap alternatives considered.** A DNS/TCP pre-connection to the next channel's host is mostly redundant: channels from one provider share the host, and the HTTP stack already keeps the connection to it alive. Pre-requesting an HLS playlist of the neighbour is a real request that some panels count as a connection. Neither was implemented.
- **What would make it viable:** an opt-in setting for accounts with ≥ 3 connections, prefetching only the playlist/first segment of the most likely next channel, with the account's `max_connections` checked first. Revisit with device zap measurements (4.2) showing that start time, not the provider's own response, dominates.

## After this branch (Phase 6 — QR onboarding)

| Item | Status | Where |
|---|---|---|
| "Configurar através do telemóvel": TV shows QR, phone page served by the TV over the LAN, encrypted submission, TV confirmation, import as a new source | Implemented (not verified on real devices) | `docs/qr-onboarding.md`; Android `Pairing*.kt`; web `src/pairing/*`, `screens/PairPhone.tsx`, `pair.html` |
| Application-layer AEAD (HKDF-SHA256 + AES-256-GCM, fragment-only secret, 4-digit confirmation code, replay/burn/expiry) | Implemented | `PairingCrypto.kt`, `PairingSession.kt`, `src/pairing/crypto.ts` |
| Phone remote (`/r/<deviceId>`, paired devices, revoke) | Designed + envelope validator only (no UI) | `docs/qr-onboarding.md` §Future remote, `src/pairing/remote.ts` |
| App Links / Universal Links | Not applicable (http LAN IP) | `docs/qr-onboarding.md` |
