# Sprint 2A — Validation before merging PR #1

Run on 2026-12-03 against branch `ccr-eac797a2-kawiwj`. This report separates three kinds of evidence:

| Evidence | Meaning |
|---|---|
| **Real** | Real network, real third-party servers, real decoding in a browser |
| **Simulated** | NEXUS mock provider (`scripts/mock-provider.mjs`): fictional data, simulated account |
| **Not validated** | Not possible in this environment; owner action needed (see §6) |

The mock provider was **not** used to declare any feature validated against real sources.

## 1. Environment

- Chromium 158.0.8127.36 (Playwright build, headless, Linux x86-64). H.264/AAC MSE: yes. HEVC: no.
- Production build (`npm run build`), with the Content-Security-Policy active, served by `vite preview`.
- Internet access through the sandbox proxy.
- **Not available here:** Safari (needs macOS/iOS), Firefox, real phones and TVs.

## 2. Sources

| Test | Evidence | Result |
|---|---|---|
| M3U **file** import through the UI (`docs/validation/nexus-public-test-streams.m3u`, 7 entries) | Real file, real browser | ✅ 7/7 channels imported |
| M3U **paste** import | Automated test (jsdom) | ✅ |
| M3U **URL** import from a real provider | — | ⚠️ **Not validated.** No authorised real provider URL was available (§6). The URL path is covered by automated tests and by the simulated provider. |
| Xtream Codes with an **authorised demo account** | — | ⚠️ **Not validated.** No authorised account was available. Unofficial "free" accounts were deliberately not used. |
| Xtream Codes, full flow (login, account, 3,000 channels, guide) | **Simulated** | ✅ 3,001 channels and 94,532 programmes in about 1.5 s. The UI shows the provider notice "SIMULATED ACCOUNT…" |
| XMLTV from a **real remote URL** (XMLTV project test data on raw.githubusercontent.com, CORS) | Real | ✅ Fetched, parsed and stored with status OK. 0 programmes kept, because the official test data is dated 2001–2003, outside the −2 h…+36 h window. |
| XMLTV parser conformance with the XMLTV project's 17 public test files | Real data (`scripts/validation/xmltv-conformance.mjs`) | ✅ 17/17 after two fixes (§5) |

## 3. Player — real playback (decoded frames, time advancing)

| Stream (public test assets) | Format / engine | First frame | Resolution | Result |
|---|---|---|---|---|
| Unified Streaming live | HLS live (CMAF) / hls.js | 1.0–2.0 s | 1280×720 | ✅ |
| Unified Streaming live SCTE-35 | HLS live / hls.js | 1.0–2.0 s | 1280×720 | ✅ |
| Apple bipbop advanced | HLS fMP4, multi-audio, subtitles / hls.js | 1.5–4.3 s | 1920×1080 | ✅ (subtitles rendered) |
| Mux test stream | HLS with MPEG-TS segments / hls.js | 1.0–1.3 s | 1920×1080 | ✅ |
| Mux `.ts` file (one MPEG-TS segment from a real CDN) | MPEG-TS direct / mpegts.js | 0.5 s | 1280×720 | ✅ (demux and decode of real TS data) |
| Akamai test live (`cph-p2p-msl…/test/master.m3u8`) | HLS | — | — | ❌ **Broken upstream.** Its variant playlist returns 404. NEXUS correctly showed "not found (404)" without retrying. Removed from the test list. |

| Behaviour | Evidence | Result |
|---|---|---|
| Channel switch by number (1 → 2), live → live | Real | ✅ Playing about 2.0 s after the number is confirmed (1.5 s entry delay excluded) |
| Last channel (Backspace) | Real | ✅ 0.5–1.6 s |
| **Network drop** during live playback, restored after a few seconds | Real (browser offline) | ✅ Shows "No network connection…" and resumes automatically |
| 404 stream | Real (Mux CDN) | ✅ Clear message, no retries |
| Unreachable host | Real DNS failure | ✅ 4 retries with backoff (1/2/4/8 s), then a clear error after about 16 s |
| "Unavailable" marker after failures | Real | ✅ Both failed channels marked |
| Continuous **live** MPEG-TS from a real provider | — | ⚠️ **Not validated.** No public, authorised live TS stream exists. The live TS path is covered by unit tests and by real TS file decoding. |

### Format support (web)

| Format | Chromium / Edge (desktop, Android) | Firefox | Safari macOS | Safari iOS/iPadOS |
|---|---|---|---|---|
| HLS (TS or fMP4 segments) | ✅ validated (hls.js) | expected ✅ (hls.js, MSE), **not validated** | expected ✅, **not validated** | expected ✅ (native HLS), **not validated** |
| MPEG-TS / FLV direct | ✅ validated with a real TS file (mpegts.js) | expected ✅, **not validated** | expected ✅ (MSE), **not validated** | ❌ no MSE on iPhone: the app explains it and suggests HLS output |
| Progressive MP4 | ✅ (Sprint 1) | expected ✅ | expected ✅ | expected ✅ |
| DASH (`.mpd`) | ❌ not supported yet: clear message (planned for 2B, dash.js) | ❌ | ❌ | ❌ |
| HEVC / H.265 video | ❌ not in this Chromium build. Depends on browser and OS hardware | ❌ | ✅ usually | ✅ usually |
| AC-3 / E-AC-3 audio | ❌ usually unsupported in browsers. Native apps will cover it | ❌ | ✅ usually | ✅ usually |
| RTMP, RTSP, UDP multicast | ❌ not playable in browsers | ❌ | ❌ | ❌ |
| DRM (Widevine/FairPlay) | ❌ out of scope (NEXUS plays the user's sources, not protected catalogues) | | | |
| Catch-up / timeshift (`catchup` attributes) | ❌ attribute stored, not played yet | | | |

"Expected" is a claim based on the engines' documented support. It is **not** a test result.

## 4. Security and authorisation (re-review)

- **Three authorisation states, kept apart in data and UI:**
  - *Not verified:* sync is blocked.
  - *Declared by you:* shown as "rights not verified by NEXUS". The user can withdraw it.
  - *Rights verified:* only for the bundled demo, whose basis is recorded as evidence. A user cannot set this level. No screen says "confirmed" for a declaration.
- **At rest, encrypted (AES-GCM-256, non-extractable key):**
  - Credentials and private URLs.
  - Channel lists: their stream URLs embed credentials.
  - The guide (since this review): it reveals the line-up.
  - Each blob is bound to its source and purpose (additional authenticated data), so blobs can't be swapped between sources.
- **At rest, not encrypted (by design, no credentials):**
  - Source name, server host, counts and status.
  - Favourites, recents and health, keyed by channel identity (source id + tvg-id, or channel name).
  - These reveal what a user watches, but not how to access it.
- **Checked in the real browser:**
  - No plaintext credentials in IndexedDB.
  - No credentials in console output: mpegts.js logging is now disabled, because it logs request URLs.
  - CSP active (scripts only from the app) with no violations.
  - `no-referrer`.
- **http:// sources** are flagged, at entry and in the source details: credentials travel in clear. The Xtream protocol always puts credentials in URLs, so only https protects them on the network.
- **Residual risks:**
  - Script injection (XSS) could still ask the key to decrypt. CSP is the main defence.
  - Clearing site data loses the key, and so the sources: the user must re-add them.
  - Stream URLs are in memory while playing, as any player needs.

## 5. Problems found by this validation (all fixed, with regression tests)

| # | Problem | Found by | Fix |
|---|---|---|---|
| V1 | XMLTV `stop` is optional; such programmes were dropped | Real XMLTV test data | Infer the end from the next programme start on the channel |
| V2 | XMLTV zone names (`BST`, `CET`…) gave invalid dates | Real XMLTV test data | Zone-name table |
| V3 | Channel numbers collided across sources: typing "2" tuned the demo's channel 2 | Real zapping test | User sources first; collisions renumbered after the highest |
| V4 | Network loss showed only a spinner while hls.js retried silently | Real offline test | `offline` state, message, immediate resume when back online |
| V5 | Long titles pushed LIVE and ⚙ off-screen in the player | Real-playback screenshots | Grid column `minmax(0, 1fr)` |
| V6 | A user's channel was labelled "Demo stream" when its URL matched a demo test stream | Real-playback screenshots | Credit only for the bundled demo catalogue |
| V7 | CSP blocked inlined `data:` fonts | CSP violation report | `font-src 'self' data:` |
| V8 | "· buffer 3s" with a dangling separator | Screenshot | Joined labels |
| — | Akamai public test stream broken upstream | Real playback | External issue; NEXUS reported 404 correctly |

## 6. Needs the owner before features can be called validated with real sources

1. **An authorised Xtream Codes demo account** (server, username, password) from a provider you have an agreement with. Credentials are entered in the app only and stored encrypted, never in the repository or the chat.
2. **An authorised M3U URL** (and its XMLTV URL, if separate), ideally https and with CORS enabled.
3. **Devices:**
   - Safari on a Mac and on an iPhone/iPad.
   - Firefox.
   - An Android phone with Chrome.
   - An Android TV/Google TV browser, if relevant.

   The same steps apply: run `scripts/validation/real-playback.cjs` on desktop, or follow §2–3 by hand on mobile.

## 7. How to reproduce

```sh
npm run build && npm run preview &                 # http://localhost:4173, with CSP
node scripts/validation/real-playback.cjs out/     # real streams; writes out/results.json + screenshots
node --experimental-strip-types scripts/validation/xmltv-conformance.mjs
npm run mock-provider                              # SIMULATED provider for the Xtream UI flow
```

The raw results of the run above are in `real-playback-results.json`.
