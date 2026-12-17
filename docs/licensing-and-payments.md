# NEXUS — Licensing & Payments

> **Implemented today (client-only, Google Play):** see [store/billing.md](store/billing.md). The server-based design below remains a proposal.
>
> ⚠️ **Requires legal and store-policy review before launch.** Store rules (especially anti-steering and trial rules) differ by region and change often. Everything here is a technical proposal. *(Planned: nothing in this document is implemented yet.)*

## 1. Commercial model

| Item | Value |
|---|---|
| Trial | 3-day free Premium trial, once per account (and per attested device) |
| Price | €6.99 one-time, localized per store price tier |
| License | Lifetime software license, tied to the **NEXUS account** |
| Subscription | None |
| Devices | Active-device limit per account (proposal: **5**, open decision) |
| Restore | Yes, on every platform |

The license unlocks the **software** (Premium player features). It never grants access to content. NEXUS ships no content.

## 2. Entitlement model (server-authoritative)

- The backend `licensing` and `entitlements` modules are the source of truth. Store receipts are verified server-side and attached to the account.
- Clients receive a **signed entitlement token** (JWT, ES256, server key in a KMS). The token carries `sub`, `device_id`, `tier` (`trial` | `lifetime` | `free`), `trial_ends_at`, `iat` and `exp`.
- **Offline grace:** the token is valid for **7 days**. Clients verify it locally against the published JWKS and refresh it whenever they are online. When it expires offline, Premium is locked until the client can reach the server; free features keep working.
- **Clock-tamper resistance:** trial expiry is computed from **server time**. Clients also track monotonic elapsed time since the last server contact.

```mermaid
stateDiagram-v2
  [*] --> anonymous
  anonymous --> trial_active: sign in + start trial (server time)
  anonymous --> licensed: purchase / restore
  trial_active --> trial_expired: now >= trial_ends_at
  trial_active --> licensed: purchase
  trial_expired --> licensed: purchase / restore
  licensed --> revoked: refund / chargeback / voided purchase
  revoked --> licensed: repurchase / support grant
  trial_expired --> [*]
```

## 3. Per-store implementation

### 3.1 Apple (iPhone, iPad, Apple TV)

- **Products:**
  - `nexus.lifetime`: **non-consumable** IAP at the €6.99-equivalent tier.
  - `nexus.trial.3day`: **free (price 0) non-consumable** named "3-Day Premium Trial". App Review Guideline 3.1.1 allows non-subscription apps to offer a free time-based trial this way. Its name and description must state the trial length and what happens after it.
- **StoreKit 2** on device. The client sends the signed `Transaction` JWS to `POST /v1/license/apple/transactions`. The server verifies the JWS chain, and can also query the **App Store Server API**.
- **App Store Server Notifications V2** (`POST /v1/webhooks/apple`): handle `REFUND`, `REVOKE` and `CONSUMPTION_REQUEST`.
- **Restore:** `AppStore.sync()` plus `Transaction.currentEntitlements`, then post the transactions to the server; `POST /v1/license/restore` re-links them to the account.
- **Family Sharing** for the non-consumable is an open decision. If enabled, family members' transactions map to *their own* NEXUS accounts.
- **Universal purchase:** one app record across iOS, iPadOS and tvOS, so the purchase is shared across the Apple family.

### 3.2 Google Play (Android mobile, Android TV, Google TV)

- **Product:** one-time in-app product `nexus_lifetime` (non-consumable). Uses Play Billing Library (current major).
- **Trial:** Play has **no native free trial for one-time products**. The trial is a **server-side entitlement** that starts at first sign-in (`POST /v1/license/trial/start`). It is anchored to server time and gated by account plus a **Play Integrity** verdict, and disclosed clearly in the store listing and in the app.
- **Verification:** the client sends `purchaseToken` to `POST /v1/license/google/purchases`. The server calls the Play Developer API (`purchases.products.get`) and then **acknowledges within 3 days**, or Google refunds the purchase automatically.
- **Real-time developer notifications** via Cloud Pub/Sub, pushed to `POST /v1/webhooks/google`. A **Voided Purchases API** poll runs as a BullMQ job to catch refunds and chargebacks.
- **Restore:** `queryPurchasesAsync` on device, re-submitted to the server.

### 3.3 Amazon Appstore (Fire TV)

- **Product:** entitlement IAP item `nexus_lifetime`, via the Appstore SDK.
- **Verification:** `POST /v1/license/amazon/receipts`, verified with Amazon's **Receipt Verification Service (RVS)**. Cancellations are detected by periodic RVS checks.
- **Trial:** server-side, as on Google Play. There's no Play Integrity on Fire OS, so use account-level limits plus device heuristics.

### 3.4 Web

- **Option A: Stripe Checkout** (one-time `payment` mode) plus **Stripe Tax** for EU VAT OSS and other regimes. NEXUS is then the seller of record.
- **Option B: Merchant of Record** (Paddle, Lemon Squeezy). The MoR handles global VAT/sales tax, invoicing and chargebacks, for a higher fee.
- **Open decision: A vs B.**
- **Flow:**
  1. `POST /v1/license/web/checkout-session` returns a redirect URL.
  2. The payment provider sends a webhook (`POST /v1/webhooks/stripe`). Its signature is verified and it is processed idempotently.
  3. The license is granted.
  - The success page only polls `GET /v1/license`; it is never trusted on its own.
- **Trial:** server-side, account-based.

## 4. Cross-platform entitlement

- The license belongs to the **account**, so a purchase on any store unlocks NEXUS on every platform after sign-in.
- **Apple Guideline 3.1.3(b), Multiplatform Services:** an app may unlock features bought elsewhere **if the same item is also offered via IAP in the app**. NEXUS offers `nexus.lifetime` via IAP on Apple platforms.
- **Steering:** whether the iOS app may link to or mention web purchase depends on the region (US, EU DMA, Japan, South Korea, and elsewhere) and changes often. The default is **no external purchase links or mentions inside store builds** until legal review confirms otherwise per region.
- Google Play (Payments policy) and Amazon have comparable rules for in-app references to other payment methods. Same default.

## 5. Device management

- Each install registers a device (`POST /v1/devices`) with platform, model, app version and attestation result.
- **Active-device limit** (proposal: 5). Signing in on a 6th device prompts the user to revoke one, choosing from a list with names and last-seen times.
- Users can rename or revoke devices (`PATCH/DELETE /v1/devices/{id}`). Revoking a device kills its refresh-token family and entitlement token right away; the token is also short-lived.
- Refresh tokens are **device-bound** and rotate on use; reuse revokes the token family.

## 6. Trial abuse prevention

- One trial per account, recorded in the `trials` table with a unique `user_id`.
- One trial per **attested device**: Play Integrity device verdict, Apple App Attest / DeviceCheck bits. Only salted device hashes are stored.
- Email verification is required before the trial starts. Disposable-domain heuristics apply.
- Rate limits on registration (per IP or ASN).
- Expiry is computed only from server time.

## 7. Restore purchases

| Platform | Mechanism |
|---|---|
| Apple | `AppStore.sync()` → current entitlements → server verify → link to account |
| Google Play | `queryPurchasesAsync` → server verify |
| Amazon | `getPurchaseUpdates(reset=true)` → RVS |
| Web | Sign in; the license is already on the account (purchase lookup by email for support) |

If a store purchase is already linked to **another** NEXUS account, the restore is refused with a support path. This prevents license sharing through receipt replay.

## 8. Pricing and localization

- €6.99 is the EUR reference. Each store sets local prices from its price tiers and tax rules (Apple and Google prices include VAT in the EU).
- Display prices only from the store/SDK product details (`Product.displayPrice`, `ProductDetails.oneTimePurchaseOfferDetails.formattedPrice`); never hard-code them.

## 9. Store review risk (IPTV players)

App stores reject or remove IPTV apps that look like they enable piracy. Mitigations:

- No bundled channels, playlists, provider lists or "free TV" marketing anywhere in the app or its store pages.
- Onboarding says clearly that NEXUS is a player and the user must add **their own authorized source**.
- The demo or review mode uses **only public test streams** (Apple/Mux/Bitmovin samples, Blender open movies), with attribution.
- No provider recommendations or affiliate links.
- Account deletion is available in the app (an Apple requirement).
- Respond promptly to rights-holder notices; there's no server-side content to remove, but abuse of the brand can still be acted on.

## 10. Open decisions

1. Web: Stripe + Stripe Tax vs Merchant of Record.
2. Active-device limit (proposal 5) and whether TV devices count separately.
3. Apple Family Sharing for `nexus.lifetime`.
4. Regional steering policy per store (legal).
5. Offline grace length (proposal 7 days).
6. What "Premium" unlocks vs the free tier after the trial (product/design decision).
