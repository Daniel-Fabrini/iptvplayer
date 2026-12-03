# Android build artifacts

| File | What it is |
|---|---|
| `nexus-debug.apk` | Debug build, package `app.nexus.player.debug`, signed with the CI runner's debug key |
| `nexus-release-unsigned.apk` | Release build (minified), package `app.nexus.player`, **unsigned** |
| `badging-*.txt` | `aapt2 dump badging` output (package id, versions, SDK levels) |
| `signature-*.txt` | `apksigner verify` output |
| `SHA256SUMS` | Checksums (re-verified after download) |
| `build-log-assembleDebug.txt` | Local build attempt in the development container: fails because no Android SDK is installed there (its licence was not accepted on the owner's behalf) |

Provenance: GitHub Actions run 47059867262 (push), job "Android APK (debug + unsigned release)", commit `2f8a252` (final technical audit). Kotlin unit tests (8) passed in that run.
Not yet installed on any device or emulator. Install: see `docs/android.md`.
