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

The "after" column is filled in at the end of this round (see below).
