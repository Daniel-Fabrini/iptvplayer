# NEXUS for Android — build, install and architecture

## Architecture (hybrid, by design)

| Layer | Implementation |
|---|---|
| File import | `<input type="file">` opens the Android document picker (`WebChromeClient.onShowFileChooser`). |
| UI | The approved NEXUS interface (React build of `apps/mobile`), bundled **inside the APK** under `assets/www` and served by `WebViewAssetLoader` from `https://appassets.androidplatform.net`. No remote code, no `file://` access, navigation to other origins is refused. |
| Playback | **Native** `PlayerActivity` on **Media3 ExoPlayer 1.8**: HLS, DASH, MPEG-TS and progressive files; adaptive bitrate; audio and subtitle track selection; aspect Fit / Fill / Stretch; debounced and numeric zapping through the list the viewer chose (up to 401 neighbouring channels); mini-guide; bounded reconnection with honest error attribution; picture-in-picture; open in another app. See **Player** below. |
| Source networking | **Native** HTTP (`NativeHttp`): the page fetches `/__nexus/fetch?url=…` on its own origin and the shell streams the provider response (no CORS limits, no base64 copy, follows https↔http redirects). URLs are never logged. |
| Storage | IndexedDB inside the WebView, with secrets encrypted by a non-extractable WebCrypto AES-GCM key (same code as the web build). App backups and device-transfer are disabled (`data_extraction_rules.xml`). Moving the key to the Android Keystore is a roadmap item. |
| TV | Leanback launcher category, banner, touchscreen optional, D-pad works in the WebView; remote keys in the player (CH±, digits, MENU / INFO / GUIDE, long OK, media keys). Not tested on a TV device. |

This is **not** "a website packaged as an app": the UI is local, playback and networking are native. A full Jetpack Compose UI is a roadmap item (`docs/roadmap.md`).

## Build

Requirements: JDK 17+, Node 20+, Android SDK (platform 35, build-tools 35) with its licence accepted (`sdkmanager --licenses`).

```bash
npm ci
npm run build                      # builds the web UI into apps/mobile/dist
cd apps/android
echo "sdk.dir=$ANDROID_HOME" > local.properties
./gradlew testDebugUnitTest assembleDebug assembleRelease
```

Outputs:
- `app/build/outputs/apk/debug/app-debug.apk` — package `app.nexus.player.debug`, signed with the local debug key.
- `app/build/outputs/apk/release/app-release-unsigned.apk` — package `app.nexus.player`, **unsigned**.

CI (`.github/workflows/ci.yml`, job `android`) runs the same commands on GitHub's runner image, verifies the package id with `aapt2` and the signature with `apksigner`, and uploads the APKs as the `nexus-android` artifact.

### Release signing

Create `apps/android/keystore.properties` (git-ignored, never commit it):

```properties
storeFile=/absolute/path/to/nexus-release.jks
storePassword=…
keyAlias=nexus
keyPassword=…
```

Then `./gradlew assembleRelease` produces a signed `app-release.apk`. Without that file the build stays
unsigned on purpose (no production key is generated or stored in this repository or in CI).

To sign the unsigned CI artifact by hand instead (Android build-tools 35):

```bash
keytool -genkeypair -v -keystore nexus-release.jks -alias nexus -keyalg RSA -keysize 4096 -validity 10000   # once; keep it safe and backed up
zipalign -p -f 4 nexus-release-unsigned.apk nexus-release-aligned.apk
apksigner sign --ks nexus-release.jks --ks-key-alias nexus --out nexus-release.apk nexus-release-aligned.apk
apksigner verify --print-certs nexus-release.apk
```

Every future update must be signed with the same key, or Android refuses to install it over the old one.

## Install

```bash
adb install -r nexus-debug.apk
```
Or copy the APK to the device and open it (allow "Install unknown apps" for the file manager). Android 7.0 (API 24) or newer.

## Secure storage

`SecureStore.kt` keeps the parental PIN hash and locked channels encrypted (AES-256-GCM, key generated in and
never leaving the Android Keystore). The page reaches it through `NexusAndroid.secureGet/secureSet`; in a browser
the same settings use `localStorage`. Clearing the app's storage resets parental controls.

## Saving backup files

`NexusAndroid.saveDocument(name, mime, text)` opens the system "Save to…" picker (`ActivityResultContracts.CreateDocument`)
so the user chooses where the backup goes; NEXUS needs no storage permission. Only `application/json`, names matching
`^[A-Za-z0-9._-]{1,80}\.json$` and files up to 50 MB are accepted. The result is reported back to the page through
`window.__nexusSaveResult(ok)`. Restoring uses a normal file input. Backups never contain the parental PIN; connection
details are only included when the user sets a backup password (AES-256-GCM, PBKDF2-SHA256 310 000 iterations).

## Debug signing in CI

CI signs debug builds with one debug keystore kept in the GitHub Actions cache (`NEXUS_DEBUG_KEYSTORE`), so a
newer debug APK installs over an older one. Debug APKs built before version 0.3.1 used a different key: uninstall
those once (this deletes the app's local data, including sources) before installing 0.3.1.

## Player

The web app hands playback to `PlayerActivity` through `NexusAndroid.play(json)`. The request is validated
(`PlayRequest.kt`, at most 4 MB / 1001 items / 12 guide entries per item), kept in memory and in the app's
cache directory, and the activity receives only a random token (`PlayRequestStore`): no stream URL travels
in an Intent extra. The web app sends only the channels the viewer may see in the list they were browsing
(locked, hidden and profile-blocked channels are removed before the request is built); the native side never
adds channels.

**What it does**

- Top bar: Back, channel logo, number and name (never under Back), list name; LIVE badge; buffering and
  "Reconnecting… attempt n/N" overlays in NEXUS colours.
- Errors are attributed to the **provider** (HTTP 401/403/404/410/5xx, empty or invalid manifest, live stream
  ended), the **network** (DNS, timeout, offline, slow start) or **this device** (decoder, unsupported format),
  each with its own message. Recoverable causes are retried with progressive backoff (1 s → 16 s, 5 attempts);
  the definitive message has Retry. Decoder errors re-prepare once, then switch between hardware and software
  decoders. Pure logic: `PlayerLogic.kt` (`classifyPlaybackError`, `RecoveryPlanner`), unit-tested.
- Connectivity: a lifecycle-bound `NetworkCallback` waits for the network and resumes; live resumes at the live
  edge (`seekToDefaultPosition`), VOD at its previous position. Streams that do not start within 30 s count as
  a slow start.
- Seek bar hidden on live unless the stream has a real DVR window (≥ 2 min, seekable): then timeshift and
  "Back to live" are shown.
- Mini-guide (button, MENU / INFO / GUIDE, long OK): now / next with progress and later programmes from the
  web app's guide; zaps without leaving; "No guide for this channel" when empty.
- Zapping: CH± / PAGE±, D-pad up/down while the controls are hidden, on-screen buttons and the channel panel,
  debounced 400 ms (never two prepares at once). Numeric entry 1–99999 with the timeout from Settings → Player;
  OK commits, DEL/Back removes a digit; "Channel N isn't in this list".
- Settings → Player (`state/playerPrefs.ts`, localStorage key `nexus.player.prefs.v1`): buffer profile and aspect
  per Live / VOD, User-Agent, extra headers (validated, ≤ 10), decoder preference (`MediaCodecSelector`),
  audio / subtitle language, subtitles on/off, numeric timeout, autoplay next episode, external player.
- Picture-in-picture: automatic on Android 12+, on leaving the app on 8–11; all overlays hidden in PiP and
  restored after. Audio focus and "becoming noisy" pause; the player is released in `onStop` unless in PiP.
- VOD progress returns to the web library (`window.__nexusProgress`) when the app resumes; series play the next
  episode after a 5 s countdown that can be cancelled.
- Open in another app: `ACTION_VIEW` chooser after a warning that the address may contain credentials;
  "Don't ask again" only when ticked; a clear message when no app can play it.
- Native strings follow the app language (`setLocale`, English, pt-PT, pt-BR, Spanish). Media3 `EventLogger` is not used;
  URLs and header values are never logged.

**Not validated on a device** (compiled and type-checked, logic unit-tested on the JVM only): picture-in-picture
(both paths), audio focus / becoming-noisy, decoder fallback on real hardware, DVR window detection, TV remote
keys and focus order, the external-player chooser and `<queries>` visibility, locale switching inside the player,
and the progress hand-back timing.

## Known limitations

- Not yet run on an emulator or a physical device by the NEXUS team (see `docs/FINAL_OVERNIGHT_REPORT.md`).
- Cleartext HTTP is permitted because many providers only serve HTTP; the Sources screen warns about it.
- Catch-up / timeshift, DVR, Chromecast and Keystore-backed secrets are not implemented.
