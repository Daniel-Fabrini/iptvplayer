import { describe, expect, it } from 'vitest';
import { LicenseError, UNCONFIGURED_PAYMENTS, deriveLicenseStatus, formatPrice, isPremium, startTrial, LIFETIME_PRICE, type Entitlement } from '../src';

const DAY = 86_400_000;
const t0 = Date.UTC(2026, 11, 1);
const base: Entitlement = { accountId: 'a', deviceId: 'd', tier: 'free', issuedAt: t0, expiresAt: t0 + 7 * DAY, trialUsed: false, activeDevices: 1, deviceLimit: 5 };

describe('licensing state machine', () => {
  it('signed out → free with trial available', () => {
    expect(deriveLicenseStatus({ serverNow: t0 })).toEqual({ state: 'signed_out' });
    expect(deriveLicenseStatus({ entitlement: base, serverNow: t0, deviceId: 'd' })).toEqual({ state: 'free', trialAvailable: true });
  });
  it('3-day trial: active, then expired; only once', () => {
    const trial = startTrial(base, t0);
    const active = deriveLicenseStatus({ entitlement: trial, serverNow: t0 + DAY });
    expect(active.state).toBe('trial_active');
    expect(isPremium(active)).toBe(true);
    expect(deriveLicenseStatus({ entitlement: trial, serverNow: t0 + 3 * DAY }).state).toBe('trial_expired');
    expect(() => startTrial(trial, t0 + 4 * DAY)).toThrow(LicenseError);
  });
  it('lifetime licence, revocation, device limit, offline grace and device binding', () => {
    const life: Entitlement = { ...base, tier: 'lifetime', trialUsed: true };
    expect(deriveLicenseStatus({ entitlement: life, serverNow: t0 }).state).toBe('licensed');
    expect(deriveLicenseStatus({ entitlement: { ...life, revoked: true }, serverNow: t0 }).state).toBe('revoked');
    expect(deriveLicenseStatus({ entitlement: { ...life, activeDevices: 6 }, serverNow: t0 }).state).toBe('device_limit');
    expect(deriveLicenseStatus({ entitlement: life, serverNow: t0 + 8 * DAY }).state).toBe('verification_required');
    expect(deriveLicenseStatus({ entitlement: life, serverNow: t0, deviceId: 'other' }).state).toBe('verification_required');
  });
  it('ships no working payment provider', async () => {
    expect(UNCONFIGURED_PAYMENTS.configured).toBe(false);
    await expect(UNCONFIGURED_PAYMENTS.purchaseLifetime()).rejects.toMatchObject({ code: 'not_configured' });
    await expect(UNCONFIGURED_PAYMENTS.restore()).rejects.toMatchObject({ code: 'not_configured' });
  });
  it('formats the €6.99 price', () => {
    expect(formatPrice(LIFETIME_PRICE, 'pt-PT')).toMatch(/6,99\s?€/);
  });
});
