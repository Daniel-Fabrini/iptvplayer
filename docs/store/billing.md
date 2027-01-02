# PIPO IPTV — Google Play Billing, trial and release channel

What ships in the Android app (apps/android) and how to configure Google Play for it.
Code: `LicenseLogic.kt` (pure rules, JVM tests in `LicenseLogicTest.kt`), `BillingManager.kt`
(Play Billing Library 8.0.0, `LicenseStore` for the first launch), `NexusBridge.licenseInfo/billingBuy/billingRestore`,
web side `apps/mobile/src/state/license.ts` + `layout/License.tsx` (vitest: `state/license.test.ts`, `layout/License.test.tsx`, `test/license-ui.test.tsx`).

## 1. Release channel

`BuildConfig.NEXUS_CHANNEL` comes from the Gradle property `nexusChannel` (default in
`apps/android/gradle.properties`: `closed`). Any value other than `closed` / `production` fails the build.

| Channel | Behaviour |
|---|---|
| `closed` (closed testing) | Never locks. Home card (dismissible per session) and a permanent line in Settings → Sobre: "Versão de teste fechado — válida por 16 dias" with the days left from the first launch. After 16 days it only says the test ended and to update through Google Play. Play Billing is not started. |
| `production` | 3-day free trial from the first launch. Card: "Teste gratuito · faltam X dias" / "Depois, 7,99 € para sempre: pagamento único, sem subscrição." (Settings → Sobre keeps the state, the days left and the same price line), with the price formatted by Play when available (fallback `7,99 €`). After the trial: full paywall (the price as a one-time payment, Comprar, Restaurar compra, what stays available, Definições and Sobre); everything except Settings and Settings → Sobre is locked. Once purchased: no card, no lock. |

Always: **debug builds never lock**; in a browser (no `window.NexusAndroid`) there is no licence information, nothing is shown and nothing is locked.
Without Play Billing (sideloaded APK, no Play Store, product not available to this build) the app says
"Compra disponível apenas na versão da Play Store", shows no Comprar button and does not crash.

### Switching to production

- One build: `./gradlew bundleRelease -PnexusChannel=production`
- Permanently: set `nexusChannel=production` in `apps/android/gradle.properties` (and bump `versionCode`).
- CI: every push with the upload-key secrets builds both signed bundles: artifact `nexus-play-aab` (`nexus-release.aab`, closed) and `nexus-play-aab-production` (`nexus-release-production.aab`, built with `-PnexusChannel=production`).

## 2. Play Console — passo a passo (pt-BR)

1. **Perfil de pagamentos (conta de comerciante)**
   Play Console → *Configuração* → *Perfil de pagamentos* (ou *Monetizar com o Google Play* → *Configuração da monetização*).
   Crie ou vincule o perfil de pagamentos (comerciante), preencha os dados fiscais (CPF/CNPJ) e a conta bancária.
   Sem isso não é possível criar produtos pagos.
2. **Enviar um build com Billing** (o Play só libera produtos depois disso)
   Baixe do CI o artefato `nexus-play-aab-production` (arquivo `nexus-release-production.aab`) e envie em
   *Testar e lançar* → *Teste interno* (ou *Teste fechado*) → *Criar nova versão*. O AAB já contém a permissão `com.android.vending.BILLING`.
3. **Criar o produto `nexus_lifetime`**
   *Monetizar* → *Produtos* → *Produtos únicos* (In-app products) → *Criar produto*.
   - ID do produto: `nexus_lifetime` (igual a `LicenseLogic.PRODUCT_ID`; não pode ser alterado depois)
   - Nome / descrição: "PIPO Premium Lifetime" (pt-BR: "PIPO Premium vitalício") / "Licença vitalícia, pagamento único. Sem assinatura."
   - Compra única (não é assinatura). Preço padrão: **7,99 €** (EUR); deixe o Play converter para os outros países.
   - Salve e clique em **Ativar**.
4. **Testadores de licença (compras de teste sem cobrança)**
   Play Console (nível da conta, fora do app) → *Configuração* → *Teste de licença* → adicione os e-mails Google
   dos testadores (as mesmas contas dos aparelhos) e salve. Na compra aparecem cartões de teste ("Sempre aprova",
   "Sempre recusa", "Aprova com atraso" — este testa o pagamento pendente). Nada é cobrado.
   Instale pelo link de participação da faixa de teste, nunca por APK avulso.
5. **Chave pública de licenciamento**
   No app: *Monetizar com o Google Play* → *Configuração da monetização* → seção *Licenciamento* → copie a
   "chave pública codificada em Base64" (começa com `MIIBIjAN…`) e cole numa linha só em
   `apps/android/gradle.properties`: `nexusPlayLicenseKey=MIIBIjAN…`. É uma chave **pública** (pode ir para o git).
   Com ela o app verifica a assinatura de cada compra (`PurchaseSignature.kt`); vazia, a verificação fica desligada.
   **Já está configurada** (teste JVM `PurchaseSignatureTest` confirma que é uma chave RSA 2048 válida).
6. **Testar a compra (faixa interna/fechada)**
   Com o `nexus-release-production.aab` na faixa de teste interno e a conta testadora: instale pelo link; espere o fim
   dos 3 dias (ou use um aparelho cujo teste já terminou — reinstalar não dá novo teste); toque em *Comprar*, use o
   cartão de teste e confirme o desbloqueio. Desinstale e reinstale: continua desbloqueado (*Restaurar compra*).
   Para repetir: *Pedidos* (Order management) → reembolsar o pedido de teste → reabrir o app → volta a bloquear.
7. **Produção**
   *Produção* → *Criar nova versão* → envie o mesmo `nexus-release-production.aab` (ou promova a versão testada) →
   revise e lance (pode usar lançamento gradual). O produto `nexus_lifetime` precisa estar **Ativo**.

## 3. Purchase flow (implementation notes)

- Connect on app start/resume (production only); `queryProductDetailsAsync` loads the formatted price,
  `queryPurchasesAsync` restores owned purchases (also on "Restaurar compra").
- `launchBillingFlow` from "Comprar". `onPurchasesUpdated` handles PURCHASED, PENDING (shown as "Pagamento pendente"),
  cancelled and ITEM_ALREADY_OWNED (re-query).
- Every PURCHASED, unacknowledged purchase is **acknowledged** (`acknowledgePurchase`); otherwise Play refunds it after 3 days.
  A failed acknowledge is retried on the next start/resume.
- A purchase counts only when it is our product, `PURCHASED` (PENDING never unlocks), for package `app.nexus.player`,
  and — with `nexusPlayLicenseKey` set — its `originalJson` verifies against `signature` (SHA1withRSA, `PurchaseSignature.kt`).
  Only such purchases are acknowledged.
- The last verdict is cached in SharedPreferences so a purchased app opens unlocked offline; every start/resume asks
  Play again and a successful `queryPurchasesAsync` without a valid purchase clears it (refund / revoke).
- No purchase server: verification is client-side only.

## 3a. Trial hardening (security audit, 2026-12)

- **Decided natively**: `LicenseRuntime.kt` computes the state; the page only displays it. `NexusBridge.play`,
  `previewStart` and `PlayerActivity` (onCreate / onNewIntent) refuse playback while locked, so editing the JS bundle,
  `localStorage` or `window.__nexusLicense` cannot unlock playback. No bridge method can set licence state.
- **Reinstall**: a fresh install (no stored first launch, never confirmed by the server) shows "A verificar licença…"
  (status `checking`, locked in release) until the worker answers or 5 s pass. The earlier of local and server first
  seen wins, so a reinstall after the trial goes straight to the paywall. Offline after 5 s: provisional local trial
  (never longer than the local 3 days); the app asks the worker again on every resume until confirmed, then the
  server date wins and locks immediately if expired.
- **Sticky expiry**: once seen expired, `trial_expired` is stored; only a purchase unlocks.
- **Clock**: the worker's `now` plus `elapsedRealtime` is the trusted clock within the same boot (`BOOT_COUNT`);
  otherwise max(device clock, highest time seen). Moving the clock back never gives days back.
- **Debug vs release**: `BuildConfig.DEBUG` and `NEXUS_CHANNEL` are compile-time constants; no intent, setting or
  bridge call changes them. `PlayerActivity` is not exported.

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
- Changing the device clock forward can end the trial early (until the worker's clock corrects it); moving it back does not extend it.
- **Not preventable client-side**: factory reset (new ANDROID_ID → new trial on the server); rooted devices editing the
  `nexus_license` prefs (e.g. `purchased=true` while offline — corrected the next time Play answers); modified/re-signed
  APKs that strip the checks. The real fix is the **Play Integrity API** (plus server-side purchase verification with
  the Play Developer API) — future option, needs a backend.
- **Worker**: rate-limited in memory per isolate (20 req/min per salted IP hash; the IP is never stored), strict input,
  idempotent. Changes to `services/trial-worker/worker.js` need a manual `wrangler deploy`; the app works with both the
  old and new worker (an old worker without `now` just means no server clock).
- Not testable without Play: product loading, real price, purchase sheet, pending/acknowledge, restore. They need a
  build installed from a Play testing track with a license tester account.
