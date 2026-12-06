# NEXUS — Google Play Billing, trial and release channel

What ships in the Android app (apps/android) and how to configure Google Play for it.
Code: `LicenseLogic.kt` (pure rules, JVM tests in `LicenseLogicTest.kt`), `BillingManager.kt`
(Play Billing Library 7.1.1, `LicenseStore` for the first launch), `NexusBridge.licenseInfo/billingBuy/billingRestore`,
web side `apps/mobile/src/state/license.ts` + `layout/License.tsx` (vitest: `state/license.test.ts`, `test/license-ui.test.tsx`).

## 1. Release channel

`BuildConfig.NEXUS_CHANNEL` comes from the Gradle property `nexusChannel` (default in
`apps/android/gradle.properties`: `closed`). Any value other than `closed` / `production` fails the build.

| Channel | Behaviour |
|---|---|
| `closed` (closed testing) | Never locks. Home card (dismissible per session) and a permanent line in Settings → Sobre: "Versão de teste fechado — válida por 16 dias" with the days left from the first launch. After 16 days it only says the test ended and to update through Google Play. Play Billing is not started. |
| `production` | 3-day free trial from the first launch. Card: "Teste gratuito: X dias restantes · depois R$ 7,99 vitalício (pagamento único)", with the price formatted by Play when available (fallback `R$ 7,99`). After the trial: full paywall (Comprar, Restaurar compra); everything except Settings and Settings → Sobre is locked. Once purchased: no card, no lock. |

Always: **debug builds never lock**; in a browser (no `window.NexusAndroid`) there is no licence information, nothing is shown and nothing is locked.
Without Play Billing (sideloaded APK, no Play Store, product not available to this build) the app says
"Compra disponível apenas na versão da Play Store", shows no Comprar button and does not crash.

### Switching to production

- One build: `./gradlew bundleRelease -PnexusChannel=production`
- Permanently: set `nexusChannel=production` in `apps/android/gradle.properties` (and bump `versionCode`).
- CI: add `-PnexusChannel=production` to the `bundleRelease` step in `.github/workflows/ci.yml`.

## 2. Play Console steps

1. **Payments profile / merchant account**: Play Console → Setup → Payments profile. Create or link the merchant
   account (needed before any paid product can be created). Complete tax and bank details.
2. **Upload a build with billing**: Play only lets you create in-app products after an APK/AAB that contains the
   Billing Library (permission `com.android.vending.BILLING`, added by the library) is uploaded to any track (closed testing is fine).
3. **Create the product**: Monetize → Products → In-app products → Create product.
   - Product ID: `nexus_lifetime` (must match `LicenseLogic.PRODUCT_ID`; cannot be changed later)
   - Name/description: e.g. "NEXUS vitalício" / "Licença vitalícia, pagamento único."
   - Price: **7,99 BRL** (set the default price in BRL; let Play convert other countries or set them manually)
   - Activate it.
4. **License testers**: Setup → License testing → add the Google accounts of the testers (same accounts as on the
   devices). Their purchases use test cards ("Test instrument, always approves / declines / slow" — the slow card exercises
   the pending-purchase path) and are never charged. Testers must install the app from the Play testing track link,
   not a sideloaded APK.
5. **Refund / reset a test purchase**: Order management → refund the test order, then "Restaurar compra" (or reopen the app):
   `queryPurchasesAsync` no longer returns it and the app locks again after the trial.

## 3. Purchase flow (implementation notes)

- Connect on app start/resume (production only); `queryProductDetailsAsync` loads the formatted price,
  `queryPurchasesAsync` restores owned purchases (also on "Restaurar compra").
- `launchBillingFlow` from "Comprar". `onPurchasesUpdated` handles PURCHASED, PENDING (shown as "Pagamento pendente"),
  cancelled and ITEM_ALREADY_OWNED (re-query).
- Every PURCHASED, unacknowledged purchase is **acknowledged** (`acknowledgePurchase`); otherwise Play refunds it after 3 days.
  A failed acknowledge is retried on the next start/resume.
- The last verdict is cached in SharedPreferences so a purchased app opens unlocked offline; a successful
  `queryPurchasesAsync` without the product clears it (refund).
- No purchase server: verification is client-side only (Play signs purchases; no backend validation yet).

## 4. Known limits / caveats

- **Reinstall and the trial server**: the first-launch time lives in SharedPreferences (`nexus_license`, `allowBackup="false"`).
  When the build has `-PnexusTrialUrl=https://...` (BuildConfig `NEXUS_TRIAL_URL`), every start posts
  SHA-256(ANDROID_ID + ":" + package without `.debug` + ":nexus-trial-v1") and the channel to the Cloudflare Worker in
  `services/trial-worker` (TrialSync.kt, background thread, 5 s timeout). The worker returns the first time it saw that
  hash; the app keeps the earlier of local and server times (`LicenseLogic.mergeFirstLaunch`), so a reinstall continues
  the original 3-day trial / 16-day closed period. Offline or failure keeps the local value and retries on the next start.
  ANDROID_ID survives reinstall (same signing key and user, Android 8+) but changes on factory reset, so a factory reset
  still starts a new trial. Empty `nexusTrialUrl` (default) turns this off. Debug builds still never lock.
  Privacy: only the hash, channel and first-seen time are stored; no IP (see privacy-policy.html section 3).
- Changing the device clock forward ends the trial early; moving it back does not restart it (the stored first launch is kept).
- Not testable without Play: product loading, real price, purchase sheet, pending/acknowledge, restore. They need a
  build installed from a Play testing track with a license tester account.
