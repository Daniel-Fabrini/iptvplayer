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
| Per-series audio/subtitle memory | Partial | Global preferred audio/subtitle languages (`state/playerPrefs.ts`, `PlayerSettings.tsx`, Android `PlayerPrefs.kt`); nothing stored per series. |
| Zapping time measurement/optimisation | Partial | Debounce `ZAP_DEBOUNCE_MS=400` (`PlayerScreen.tsx`); no time-to-first-frame measurement. |
| Pre-buffering | No | No preload of adjacent channels. |
| Picture-in-Picture (Android) | OK | `PlayerActivity.kt` (`PictureInPictureParams`, `onPictureInPictureModeChanged`, hides overlays), manifest `supportsPictureInPicture`. Not verified on device here. |
| Auto Frame Rate | No | No `setFrameRate`/display-mode switching in `apps/android`. |

## Phases 5–7

| Item | Status | Evidence |
|---|---|---|
| Phase 5 cloud sync | No | Local only; `state/library.ts` comment points to future `/v1/sync/*` (`docs/api/openapi.yaml`). Local backup file exists (`state/backup.ts`, parts: language, sources, player, library, view, parental, channel prefs). |
| Phase 6 QR pairing / phone remote | No | No pairing/QR code. D-pad navigation exists (`layout/remoteNavigation.ts`). |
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
