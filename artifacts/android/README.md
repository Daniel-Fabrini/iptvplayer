# Android build artifacts

| File | What it is |
|---|---|
| `nexus-debug.apk` | Debug build, package `app.nexus.player.debug`, signed with the CI runner's debug key |
| `nexus-release-unsigned.apk` | Release build (minified), package `app.nexus.player`, **unsigned** |
| `badging-*.txt` | `aapt2 dump badging` output (package id, versions, SDK levels) |
| `signature-*.txt` | `apksigner verify` output |
| `SHA256SUMS` | Checksums (re-verified after download) |
| `build-log-assembleDebug.txt` | Local build attempt in the development container: fails because no Android SDK is installed there (its licence was not accepted on the owner's behalf) |

Provenance: GitHub Actions run 47051421943, job "Android APK", commit `409078b` (visible "Add your playlist" entry).
Not yet installed on any device or emulator. Install: see `docs/android.md`.
