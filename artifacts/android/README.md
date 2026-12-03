# Android build artifacts — NEXUS 0.4.2

| File | What it is |
|---|---|
| `nexus-debug.apk` | Debug build `0.4.2-debug` (versionCode 5), package `app.nexus.player.debug`, signed with the CI debug key (certificate SHA-256 `363266056a87091af05c8c44fc0496b431c3082a2198e1a172411d559e513645`, the same as 0.3.1, 0.4.0 and 0.4.1, so it installs over the earlier debug builds) |
| `nexus-release-unsigned.apk` | Release build `0.4.2` (versionCode 5), R8-minified, package `app.nexus.player`, **unsigned** (no release key exists; none is committed). It must be signed before it can be installed |
| `badging-*.txt` | `aapt2 dump badging` (package id, versions, SDK levels: min 24, target 35) |
| `signature-*.txt` | `apksigner verify` output (debug: v2 signature verified; release: unsigned, as expected) |
| `lint-results-debug.txt` | Android lint: 0 errors, 40 warnings (dependency versions, targetSdk, cleartext config needed for IPTV over HTTP, unused resources) |
| `build-log-ci.txt` | Gradle task summary from the CI job |
| `SHA256SUMS` | Checksums, re-verified after download (`sha256sum -c SHA256SUMS`) |

Provenance: GitHub Actions run 47137372143 (event `push`), job "Android APK (debug + unsigned release)", commit `81c5c3f`
on `feature/country-flags-design-polish`. In that run: Kotlin unit tests (37) and Android lint passed; the web job ran
typecheck, 494 Vitest tests (60 files) and the production build.

Checks done after download: package ids and versions (badging), debug signature certificate, release unsigned,
R8 kept the `@JavascriptInterface` methods of the bridge (`play`, `version`, `setLocale`, `secureGet/Set/Remove`,
`saveDocument` present in `classes.dex`), web UI bundled under `assets/www` with version 0.4.2.

Note: the `pull_request` run of the same commit builds GitHub's PR merge ref, which has its own Actions cache scope and
therefore a different debug key. Use the `push` run's artifact (as here) for installable updates.

**Not installed on any physical phone, Android TV or Fire TV, nor on an emulator.** Install: see `docs/android.md`.
