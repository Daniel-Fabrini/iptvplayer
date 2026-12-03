/**
 * NEXUS licensing state machine (client side). See docs/licensing-and-payments.md.
 *
 * The server is authoritative: the client only *derives* what to show from a signed entitlement and
 * the server time it last saw. Trial: 3 days, once per account. Licence: €6.99 one-time, lifetime.
 * No payment provider is configured in this repository — purchase() fails with `not_configured`
 * until real store / sandbox credentials are set up and validated (never fabricated).
 */

export const TRIAL_DAYS = 3;
export const LIFETIME_PRICE = { amountMinor: 699, currency: 'EUR' } as const;
export const OFFLINE_GRACE_MS = 7 * 86_400_000;
export const DEFAULT_DEVICE_LIMIT = 5;

export type Tier = 'free' | 'trial' | 'lifetime';

/** What the server signs (claims of the entitlement token). */
export interface Entitlement {
  accountId: string;
  deviceId: string;
  tier: Tier;
  trialStartedAt?: number;
  trialEndsAt?: number;
  /** Server time when the token was issued. */
  issuedAt: number;
  /** Token expiry (offline grace). */
  expiresAt: number;
  revoked?: boolean;
  /** Whether this account already used its trial. */
  trialUsed: boolean;
  activeDevices: number;
  deviceLimit: number;
}

export type LicenseStatus =
  | { state: 'signed_out' }
  | { state: 'free'; trialAvailable: boolean }
  | { state: 'trial_active'; endsAt: number; remainingMs: number }
  | { state: 'trial_expired' }
  | { state: 'licensed' }
  | { state: 'revoked' }
  | { state: 'device_limit'; activeDevices: number; deviceLimit: number }
  | { state: 'verification_required'; lastVerifiedAt: number };

export interface DeriveInput {
  entitlement?: Entitlement;
  /** Best estimate of server time: last server time + monotonic elapsed since then. */
  serverNow: number;
  /** Device this client runs on. */
  deviceId?: string;
}

/** Pure derivation of the licence state shown to the user. */
export function deriveLicenseStatus({ entitlement: e, serverNow, deviceId }: DeriveInput): LicenseStatus {
  if (!e) return { state: 'signed_out' };
  if (e.revoked) return { state: 'revoked' };
  if (deviceId && e.deviceId !== deviceId) return { state: 'verification_required', lastVerifiedAt: e.issuedAt };
  if (serverNow >= e.expiresAt) return { state: 'verification_required', lastVerifiedAt: e.issuedAt };
  if (e.activeDevices > e.deviceLimit) return { state: 'device_limit', activeDevices: e.activeDevices, deviceLimit: e.deviceLimit };
  if (e.tier === 'lifetime') return { state: 'licensed' };
  if (e.tier === 'trial' && e.trialEndsAt !== undefined) {
    return serverNow < e.trialEndsAt
      ? { state: 'trial_active', endsAt: e.trialEndsAt, remainingMs: e.trialEndsAt - serverNow }
      : { state: 'trial_expired' };
  }
  return e.trialUsed ? { state: 'trial_expired' } : { state: 'free', trialAvailable: true };
}

/** Premium features are unlocked only while trial_active or licensed. */
export const isPremium = (s: LicenseStatus) => s.state === 'trial_active' || s.state === 'licensed';

/** Server-side trial grant rule (mirrored here for tests and the mock server). */
export function startTrial(e: Entitlement, serverNow: number): Entitlement {
  if (e.trialUsed) throw new LicenseError('trial_used', 'The free trial has already been used on this account.');
  if (e.tier === 'lifetime') throw new LicenseError('already_licensed', 'This account already has a lifetime licence.');
  return { ...e, tier: 'trial', trialUsed: true, trialStartedAt: serverNow, trialEndsAt: serverNow + TRIAL_DAYS * 86_400_000 };
}

export type LicenseErrorCode = 'not_configured' | 'trial_used' | 'already_licensed' | 'cancelled' | 'pending' | 'network' | 'invalid_receipt' | 'device_limit';

export class LicenseError extends Error {
  constructor(readonly code: LicenseErrorCode, message: string) {
    super(message);
    this.name = 'LicenseError';
  }
}

export interface PurchaseResult {
  /** Opaque store receipt / purchase token, verified by the server — never trusted locally. */
  receipt: string;
  store: 'google_play' | 'app_store' | 'web';
}

/** Store billing adapter (Google Play Billing, StoreKit, web checkout). */
export interface PaymentProvider {
  readonly id: string;
  readonly configured: boolean;
  purchaseLifetime(): Promise<PurchaseResult>;
  restore(): Promise<PurchaseResult[]>;
}

/** The only provider shipped: it refuses every operation. No fake purchases, no fake receipts. */
export const UNCONFIGURED_PAYMENTS: PaymentProvider = {
  id: 'unconfigured',
  configured: false,
  purchaseLifetime: () => Promise.reject(new LicenseError('not_configured', 'Purchases are not available in this build yet.')),
  restore: () => Promise.reject(new LicenseError('not_configured', 'Restoring purchases is not available in this build yet.')),
};

export function formatPrice({ amountMinor, currency }: { amountMinor: number; currency: string }, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amountMinor / 100);
}
