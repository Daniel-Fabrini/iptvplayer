# Android build artifacts — NEXUS 0.4.4

| File | What it is |
|---|---|
| `nexus-debug.apk` | Debug build `0.4.4-debug` (versionCode 7), package `app.nexus.player.debug`, signed with the CI debug key (certificate SHA-256 `363266056a87091af05c8c44fc0496b431c3082a2198e1a172411d559e513645`, the same as 0.3.1 and 0.4.x, so it installs over the earlier debug builds) |
| `nexus-release-unsigned.apk` | Release build `0.4.4` (versionCode 7), R8-minified, package `app.nexus.player`, **unsigned** (no release key exists; none is committed). It must be signed before it can be installed |
| `badging-*.txt` | `aapt2 dump badging` (package id, versions, SDK levels: min 24, target 35) |
| `signature-*.txt` | `apksigner verify` output (debug: v2 signature verified; release: unsigned, as expected) |
| `lint-results-debug.txt` | Android lint: 0 errors, 40 warnings (dependency versions, targetSdk, cleartext config needed for IPTV over HTTP, unused resources) |
| `build-log-ci.txt` | Gradle task summary from the CI job |
| `SHA256SUMS` | Checksums, re-verified after download (`sha256sum -c SHA256SUMS`) |

Provenance: GitHub Actions run 47172316132 (event `push`), job "Android APK (debug + unsigned release)", commit `17dc08a`
on `feature/country-flags-design-polish`. In that run: Kotlin unit tests (38 passed, 0 failed) and Android lint passed; the web
job ran typecheck, 513 Vitest tests (63 files) and the production build.

Checks done after download: checksums, package ids and versions (badging), debug signature certificate (unchanged), release
unsigned, R8 kept the `@JavascriptInterface` methods of the bridge (`play`, `version`, `setLocale`, `secureGet/Set/Remove`,
`saveDocument` present in `classes.dex`), Spanish native strings in `resources.arsc`, web UI bundled under `assets/www`
(Spanish catalogue and the 0.4.4 TV layout present).

What 0.4.4 changes on Android: one player instance at a time (a player in picture-in-picture is closed when another
stream starts), VOD progress kept when the PiP window is closed, the play request (stream URLs) removed from the cache
when the player finishes, a malformed channel no longer rejects the whole list, Spanish native strings.

Note: the `pull_request` run of the same commit builds GitHub's PR merge ref, which has its own Actions cache scope and
therefore a different debug key. Use the `push` run's artifact (as here) for installable updates.

**Not installed on any physical phone, Android TV or Fire TV, nor on an emulator.** Install: see `docs/android.md`.
