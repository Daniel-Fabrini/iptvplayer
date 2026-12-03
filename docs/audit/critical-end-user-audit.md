# NEXUS — critical end-user audit

Date: 2026-12-03  
Branch: `feature/country-flags-design-polish`  
Scope: product honesty, first-run experience, Live TV, Cinema, sources, playback, Android readiness.

This is a user-acceptance audit, not a claim that the product is production-ready. Automated CI and browser playback do not replace testing on physical phones, Android TV devices, or with an authorised provider.

## Fixes applied in this review

| Area | Finding | Change |
|---|---|---|
| Home | The Demo Data badge was shown even when the user was viewing only their own content. | Badge is now conditional on demo items/channels actually being present. |
| Home / licensing | The banner said “3 days of Premium remaining” and showed a lifetime price even though account and payment providers are not connected. | Replaced it with an explicitly labelled Premium preview. The detail sheet now says no trial is running and no payment can be made. |
| Home | A user with only M3U live channels (or no VOD source) could see a permanent hero skeleton. | Added an intentional empty-cinema state with routes to Sources and Live TV. |
| Home | A loaded empty channel catalogue produced an empty Live now rail. | Added an explanatory empty state. |
| Home | A malformed/zero progress duration could produce an invalid progress value. | Clamp progress to a safe 0–1 range and guard the denominator. |
| Cinema | An empty M3U-only library was described as a failed search, without explaining that M3U is Live TV and VOD comes from Xtream. | Added a dedicated empty-state explanation and a Manage sources action. |
| Sources | A failed manual sync could leave the user without actionable feedback. | Surface the actual error and contextual CORS/network advice. |

Regression tests were added for the Home and Cinema empty states, misleading trial copy, and failed manual sync feedback.

## Remaining work — prioritised

### P0 — Must pass before calling the Android app ready

1. **Physical-device validation**
   - Install the latest debug APK on a real Android phone.
   - Validate portrait/landscape, Android back, keyboard/remote navigation, app background/resume, process death, audio focus, Bluetooth/headphones, and screen lock.
   - Test Android TV with a D-pad: every control must be focusable, focus must be visible, and back/exit behaviour must be predictable.
   - Test player lifecycle during rapid channel changes and app backgrounding.
   - Record device model, Android version, stream type, startup time, playback interruptions, and screenshots/logcat for failures.
   - Current evidence: APK builds in CI; it has not been run on a physical device or emulator in this environment.

2. **Authorised-provider acceptance**
   - Validate one authorised Xtream account and one authorised M3U URL end to end.
   - Verify credentials are redacted from UI, logs, crash reports, and diagnostics.
   - Verify real channel logos, EPG mapping, countries, groups, VOD, series, episodes, reconnects and provider expiry/error states.
   - No real authorised provider account was available for this audit. Fixtures and public test streams are not substitutes.

3. **Playback reliability**
   - Test long-running live playback (at least 60 minutes), channel zapping, HLS variants, MPEG-TS, audio/subtitle switching, network loss/recovery, and provider 404/5xx responses.
   - Test audio formats and codecs on supported Android hardware; do not infer codec support from APK contents.
   - Add user-visible recovery guidance for unsupported codecs, geo-blocking, expired credentials and provider concurrency limits.

### P1 — High-value product improvements

4. **Live TV organisation**
   - Surface the existing detected-language data as a language filter.
   - Surface duplicate detection as an opt-in collapse/expand control; never silently discard alternate streams.
   - Keep country flags, country counts, source filter, category, provider groups, favourites and recents consistent when filters are combined.
   - Add a clear “reset all filters” action and persist only deliberate preferences.
   - Show a per-source sync timestamp and a visible refresh action.

5. **Source management**
   - Add configurable manual/automatic refresh only after background execution behaviour is implemented and tested on Android.
   - Make sync progress meaningful for large playlists and guides, including cancellation where safe.
   - Explain CORS clearly in browser builds and direct users to file import or native Android import.
   - Add source export/backup with explicit secret-handling warnings; never export credentials silently.
   - Test corrupt storage, interrupted sync, duplicate source import, removal while syncing, and migration from older source records.

6. **Cinema and viewing history**
   - Test VOD catalogues with large poster sets and missing artwork.
   - Improve episode loading retry and empty-season states.
   - Ensure continue-watching is removed for finished titles and does not show invalid progress.
   - Add a reliable watch-history event model before surfacing personalised recommendations. Current local library stores favourites, recent channels and progress, not enough engagement history to make honest personalised claims.

### P2 — Release scope / not implemented

7. **Sports** — provider abstraction and fictional demo data exist; no licensed live-data provider or complete sports UI exists.
8. **Licensing and accounts** — state-machine logic exists, but no backend, store billing, receipt verification, restore, or real trial activation exists.
9. **NEXUS AI** — currently a mockup; local recommendations are a separate heuristic and must not be presented as generative AI.
10. **Cloud sync and DVR** — architecture only; not implemented.
11. **Web compatibility** — DASH is not implemented in the web player; Safari and Firefox remain unvalidated.
12. **Android secrets** — WebCrypto key storage inside the WebView is not equivalent to an Android Keystore-wrapped key; migration remains open.

## Final technical audit (second pass, same day)

Method: the web UI was run in Chromium (Playwright) at 360×640, 412×915, 732×412 and 960×540, with
Chromium's spatial navigation enabled to approximate Android TV WebView D-pad behaviour; axe-core 4.10 on
six screens; `scripts/validation/real-playback.cjs` against public test streams; Kotlin unit tests for the
native player logic; and the CI Android build (debug + unsigned release). **No emulator, phone or Android TV
was used**: native playback, D-pad on a real remote and lifecycle on real hardware remain unvalidated.

| # | Problem found (reproduced) | Fix |
|---|---|---|
| 1 | Android player played the **wrong channel** when a neighbour in the list had an unsupported URL (index shifted after filtering). | `PlayRequest.parse` recomputes the index from the requested item; a non-http(s) requested item is refused. Unit test. |
| 2 | `rtmp://`/other schemes handed to the native player failed silently. | Bridge `play()` returns false; the screen explains that only http(s) streams are supported. Test. |
| 3 | Expired credentials (401/403) and removed channels (404/410) were retried as network errors. | Classified: clear "subscription may have expired / connection limit" or "channel no longer offered" message, no retry. Unit test. |
| 4 | Rotation / process death / returning from background restarted at the first channel. | Position and channel saved in `onSaveInstanceState`/`onStop`, restored with clamping. Unit test. |
| 5 | No audio focus / becoming-noisy handling; Wi-Fi could sleep during playback. | Media3 audio attributes with focus, pause on headphone unplug, network wake lock (+ `WAKE_LOCK` permission). |
| 6 | Channel zapping on the remote only via the on-screen button. | CH±/PAGE± and D-pad up/down (when the controller is hidden) zap; pending retries are cancelled on transition. |
| 7 | D-pad: focus got lost in channel lists and the Cinema grid (no poster below the sticky header at 960×540); returning from the tab bar jumped to the top. | Deterministic row/column remote navigation for virtual lists and poster grids, focus memory for the tab bar. Tests. |
| 8 | Android Back with a sheet open left the screen instead of closing the sheet. | Back asks the page first (`__nexusBack`), then history, then exits. Test. |
| 9 | Kodi-style `url|User-Agent=…&Referer=…` M3U entries were treated as part of the URL (stream fails). Single-quoted attributes were ignored. | Parsed into request hints; both quote styles. Tests. |
| 10 | Large provider lists: no language filter, duplicate channels everywhere. | Language filter (shown when >1 language) and a persisted "Hide duplicate channels" switch. Test. |
| 11 | Mixed http/https content blocked inside the WebView (posters/logos). | `MIXED_CONTENT_COMPATIBILITY_MODE`. |
| 12 | Series episodes failing to load showed nothing actionable. | Alert with "Try again". Test. |
| 13 | axe: progress bars without names, invalid `aria-rowcount` on virtual lists. | Named progress bars, `aria-setsize/posinset`. Test. |
| 14 | `npm audit`: 3 dev-dependency vulnerabilities (2 critical, Vitest chain). | Vitest 4.1.12 → 0 vulnerabilities (production deps were already clean). |

Evidence: 210 unit tests, typecheck and web build green; 8 Kotlin tests; 15/15 real-playback checks
(HLS live/fMP4/multi-audio/SCTE-35, MPEG-TS via mpegts.js, zapping, reconnect, 404, unreachable host,
CSP, no credentials in console); axe clean on six screens; no horizontal overflow at the four viewports.
These are browser/CI results; codec support on devices is **not** claimed beyond what Media3 and the
browser played in those tests.

## Release gate

Do not mark NEXUS production-ready until:
- Latest CI typecheck, unit tests, web build and Android debug/release build pass.
- The debug APK is installed and exercised on at least one physical Android phone.
- Android TV/D-pad validation is completed before claiming TV readiness.
- An authorised provider passes the source and playback acceptance flow.
- The open P0 findings above have evidence and are either fixed or explicitly accepted as release limitations.

## Current honest status

The app is a working prototype with real M3U/Xtream source code paths, browser playback engines, a native Android Media3 player and an automated build pipeline. It is not yet a production-validated IPTV client. The owner must provide access to an authorised provider and physical test hardware for the remaining acceptance checks.
