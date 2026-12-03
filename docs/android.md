# NEXUS for Android — build, install and architecture

## Architecture (hybrid, by design)

| Layer | Implementation |
|---|---|
| File import | `<input type="file">` opens the Android document picker (`WebChromeClient.onShowFileChooser`). |
| UI | The approved NEXUS interface (React build of `apps/mobile`), bundled **inside the APK** under `assets/www` and served by `WebViewAssetLoader` from `https://appassets.androidplatform.net`. No remote code, no `file://` access, navigation to other origins is refused. |
| Playback | **Native** `PlayerActivity` on **Media3 ExoPlayer 1.8**: HLS, DASH, MPEG-TS and progressive files; adaptive bitrate; manual quality limited to the renditions the stream offers; audio and subtitle track selection (Media3 controller); aspect Fit / Fill / Stretch; previous / next channel (playlist of up to 401 neighbouring channels, also CH+/CH− keys); reconnection with exponential backoff; offline detection with automatic resume; picture-in-picture; keeps the screen on. |
| Source networking | **Native** HTTP (`NativeHttp`): the page fetches `/__nexus/fetch?url=…` on its own origin and the shell streams the provider response (no CORS limits, no base64 copy, follows https↔http redirects). URLs are never logged. |
| Storage | IndexedDB inside the WebView, with secrets encrypted by a non-extractable WebCrypto AES-GCM key (same code as the web build). App backups and device-transfer are disabled (`data_extraction_rules.xml`). Moving the key to the Android Keystore is a roadmap item. |
| TV | Leanback launcher category, banner, touchscreen optional, D-pad works in the WebView; CH+/CH− in the player. Not tested on a TV device. |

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

## Debug signing in CI

CI signs debug builds with one debug keystore kept in the GitHub Actions cache (`NEXUS_DEBUG_KEYSTORE`), so a
newer debug APK installs over an older one. Debug APKs built before version 0.3.1 used a different key: uninstall
those once (this deletes the app's local data, including sources) before installing 0.3.1.

## Known limitations

- Not yet run on an emulator or a physical device by the NEXUS team (see `docs/FINAL_OVERNIGHT_REPORT.md`).
- Cleartext HTTP is permitted because many providers only serve HTTP; the Sources screen warns about it.
- Catch-up / timeshift, DVR, Chromecast and Keystore-backed secrets are not implemented.
