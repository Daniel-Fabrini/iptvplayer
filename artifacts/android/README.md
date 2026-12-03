# Android build artifacts

| File | What it is |
|---|---|
| `nexus-debug.apk` | Debug build 0.3.1-debug (2), package `app.nexus.player.debug`, signed with the CI debug key (stable across runs from 0.3.1) |
| `nexus-release-unsigned.apk` | Release build 0.3.1 (2), minified, package `app.nexus.player`, **unsigned** |
| `lint-results-debug.txt` | Android lint: 0 errors, 15 warnings (dependency versions, targetSdk 35, cleartext config, overdraw) |
| `badging-*.txt` | `aapt2 dump badging` output (package id, versions, SDK levels) |
| `signature-*.txt` | `apksigner verify` output |
| `SHA256SUMS` | Checksums (re-verified after download) |
| `build-log-assembleDebug.txt` | Local build attempt in the development container: fails because no Android SDK is installed there (its licence was not accepted on the owner's behalf) |

Provenance: GitHub Actions run 47111463288 (push), job "Android APK (debug + unsigned release)", commit `35cfd74`. Kotlin unit tests (9) and Android lint passed in that run.
Not yet installed on any device or emulator. Install: see `docs/android.md`.
