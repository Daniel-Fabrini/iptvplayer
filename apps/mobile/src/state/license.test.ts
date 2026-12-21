import { FALLBACK_PRICE, allowedWhileLocked, buyLifetime, cardDismissed, dismissCard, isLocked, licenseStore, licenseView, parseLicense, resetLicenseForTests, restorePurchase } from './license';

const info = (o: Record<string, unknown> = {}, billing: Record<string, unknown> = { status: 'ready', pending: false }) =>
  JSON.stringify({ channel: 'production', debug: false, status: 'trial', daysLeft: 3, periodDays: 3, locked: false, billing, ...o });

describe('licence parsing', () => {
  it('accepts the shell JSON and rejects anything malformed', () => {
    expect(parseLicense(info())?.daysLeft).toBe(3);
    expect(parseLicense(undefined)).toBeUndefined();
    expect(parseLicense('nope')).toBeUndefined();
    expect(parseLicense(info({ channel: 'beta' }))).toBeUndefined();
    expect(parseLicense(info({ status: 'free' }))).toBeUndefined();
    expect(parseLicense(info({ daysLeft: -1 }))).toBeUndefined();
    expect(parseLicense(info({ locked: 'yes' }))).toBeUndefined();
    expect(parseLicense(info({}, { status: 'weird' }))?.billing.status).toBe('idle');
  });
});

describe('licence view', () => {
  it('shows nothing without a shell or once purchased', () => {
    expect(licenseView(undefined)).toEqual({ kind: 'none' });
    expect(licenseView(parseLicense(info({ status: 'purchased' })))).toEqual({ kind: 'none' });
  });

  it('closed channel: days left, then ended, never locked', () => {
    const v = licenseView(parseLicense(info({ channel: 'closed', status: 'closed', daysLeft: 12, periodDays: 16 })));
    expect(v).toEqual({ kind: 'closed', daysLeft: 12, periodDays: 16, ended: false });
    const ended = licenseView(parseLicense(info({ channel: 'closed', status: 'closed-ended', daysLeft: 0, periodDays: 16 })));
    expect(ended).toMatchObject({ kind: 'closed', ended: true });
    expect(isLocked(ended)).toBe(false);
  });

  it('trial uses Play price, falling back to 7,99', () => {
    expect(licenseView(parseLicense(info({}, { status: 'ready', price: 'R$ 8,49' })))).toMatchObject({ kind: 'trial', price: 'R$ 8,49' });
    expect(licenseView(parseLicense(info({}, { status: 'unavailable' })))).toMatchObject({ kind: 'trial', price: FALLBACK_PRICE, billing: 'unavailable' });
    expect(FALLBACK_PRICE).toContain('7,99');
  });

  it('expired locks only release builds', () => {
    const locked = licenseView(parseLicense(info({ status: 'expired', daysLeft: 0, locked: true })));
    expect(isLocked(locked)).toBe(true);
    const debug = licenseView(parseLicense(info({ status: 'expired', daysLeft: 0, locked: false, debug: true })));
    expect(isLocked(debug)).toBe(false);
    // Even if a shell said locked, a debug build never locks.
    expect(isLocked(licenseView(parseLicense(info({ status: 'expired', daysLeft: 0, locked: true, debug: true }))))).toBe(false);
  });

  it('fresh install: "checking" locks release builds only, until the shell decides', () => {
    const checking = licenseView(parseLicense(info({ status: 'checking', daysLeft: 0, locked: true })));
    expect(checking).toEqual({ kind: 'checking', locked: true });
    expect(isLocked(checking)).toBe(true);
    expect(isLocked(licenseView(parseLicense(info({ status: 'checking', daysLeft: 0, locked: true, debug: true }))))).toBe(false);
    // The shell's verdict replaces it: an expired trial found on the server shows the paywall, not a fresh trial.
    licenseStore.receive(info({ status: 'checking', daysLeft: 0, locked: true }));
    licenseStore.receive(info({ status: 'expired', daysLeft: 0, locked: true }));
    expect(licenseView(licenseStore.get())).toMatchObject({ kind: 'expired', locked: true });
    resetLicenseForTests();
  });

  it('keeps Settings and About open while locked', () => {
    expect(allowedWhileLocked('/settings')).toBe(true);
    expect(allowedWhileLocked('/settings/about')).toBe(true);
    expect(allowedWhileLocked('/settings/player')).toBe(false);
    expect(allowedWhileLocked('/live')).toBe(false);
  });
});

describe('licence store and bridge calls', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });

  it('reads the bridge, takes pushed updates and ignores invalid ones', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info() };
    resetLicenseForTests();
    expect(licenseStore.get()?.status).toBe('trial');
    const seen = vi.fn();
    const off = licenseStore.subscribe(seen);
    expect(licenseStore.receive(info({ status: 'purchased' }))).toBe(true);
    expect(licenseStore.receive('{')).toBe(false);
    expect(licenseStore.get()?.status).toBe('purchased');
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });

  it('survives shells without billing and bridges that throw', () => {
    expect(buyLifetime(undefined)).toBe(false);
    expect(buyLifetime({ play: () => true, version: () => 't', billingBuy: () => { throw new Error('x'); } })).toBe(false);
    expect(restorePurchase({ play: () => true, version: () => 't', billingRestore: () => true })).toBe(true);
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => { throw new Error('x'); } };
    resetLicenseForTests();
    expect(licenseStore.get()).toBeUndefined();
  });

  it('remembers the card dismissal for the session', () => {
    expect(cardDismissed()).toBe(false);
    dismissCard();
    expect(cardDismissed()).toBe(true);
  });
});
