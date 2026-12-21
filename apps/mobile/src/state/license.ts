import { useSyncExternalStore } from 'react';
import { nativeBridge, type NexusAndroidBridge } from '../native/bridge';

/**
 * Licence / trial / purchase as reported by the Android shell (NexusBridge.licenseInfo, pushed again
 * through window.__nexusLicense). The shell is the authority (first launch stored natively, Play Billing);
 * this module only validates its JSON and decides what the page shows. See docs/store/billing.md.
 *
 * Without the bridge (browser, development, older shells) there is no licence information: nothing is
 * shown and nothing is ever locked.
 */

export type LicenseStatus = 'closed' | 'closed-ended' | 'checking' | 'trial' | 'expired' | 'purchased';
export type BillingStatus = 'idle' | 'connecting' | 'unavailable' | 'ready' | 'error';

export interface LicenseInfo {
  channel: 'closed' | 'production';
  debug: boolean;
  status: LicenseStatus;
  daysLeft: number;
  periodDays: number;
  locked: boolean;
  billing: { status: BillingStatus; price?: string; pending: boolean };
}

/** Shown when Play has not (yet) returned its formatted price. */
export const FALLBACK_PRICE = 'R$ 7,99';

const STATUSES: readonly LicenseStatus[] = ['closed', 'closed-ended', 'checking', 'trial', 'expired', 'purchased'];
const BILLING: readonly BillingStatus[] = ['idle', 'connecting', 'unavailable', 'ready', 'error'];
const count = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 366;

/** Strict parse of the shell's JSON; undefined when anything is off (then nothing is shown or locked). */
export function parseLicense(json: string | null | undefined): LicenseInfo | undefined {
  if (!json) return undefined;
  let o: unknown;
  try { o = JSON.parse(json); } catch { return undefined; }
  if (!o || typeof o !== 'object') return undefined;
  const r = o as Record<string, unknown>;
  const b = (r.billing && typeof r.billing === 'object' ? r.billing : {}) as Record<string, unknown>;
  if (r.channel !== 'closed' && r.channel !== 'production') return undefined;
  if (!STATUSES.includes(r.status as LicenseStatus) || !count(r.daysLeft) || !count(r.periodDays)) return undefined;
  if (typeof r.locked !== 'boolean' || typeof r.debug !== 'boolean') return undefined;
  const price = typeof b.price === 'string' && b.price.trim() && b.price.length <= 32 ? b.price.trim() : undefined;
  return {
    channel: r.channel, debug: r.debug, status: r.status as LicenseStatus, daysLeft: r.daysLeft as number,
    periodDays: r.periodDays as number, locked: r.locked,
    billing: { status: BILLING.includes(b.status as BillingStatus) ? (b.status as BillingStatus) : 'idle', pending: b.pending === true, ...(price ? { price } : {}) },
  };
}

export type LicenseView =
  | { kind: 'none' }
  | { kind: 'closed'; daysLeft: number; periodDays: number; ended: boolean }
  /** Fresh install: the shell is confirming the trial start with the server (at most ~5 s). Locked in release builds. */
  | { kind: 'checking'; locked: boolean }
  | { kind: 'trial'; daysLeft: number; price: string; billing: BillingStatus; pending: boolean }
  /** Trial over. `locked` is false only in debug builds (they never lock). */
  | { kind: 'expired'; locked: boolean; price: string; billing: BillingStatus; pending: boolean };

export function licenseView(info: LicenseInfo | undefined): LicenseView {
  if (!info || info.status === 'purchased') return { kind: 'none' };
  if (info.channel === 'closed' || info.status === 'closed' || info.status === 'closed-ended') {
    return { kind: 'closed', daysLeft: info.daysLeft, periodDays: info.periodDays, ended: info.status === 'closed-ended' || info.daysLeft === 0 };
  }
  if (info.status === 'checking') return { kind: 'checking', locked: info.locked && !info.debug };
  const price = info.billing.price ?? FALLBACK_PRICE;
  if (info.status === 'trial') return { kind: 'trial', daysLeft: info.daysLeft, price, billing: info.billing.status, pending: info.billing.pending };
  return { kind: 'expired', locked: info.locked && !info.debug, price, billing: info.billing.status, pending: info.billing.pending };
}

/** While locked, only Settings and Settings → Sobre stay open (the paywall replaces everything else). */
export function allowedWhileLocked(pathname: string): boolean {
  return pathname === '/' || pathname === '/settings' || pathname === '/settings/about';
}

/**
 * True when the shell says the app is locked. The shell decides natively (and PlayerActivity refuses to play
 * while locked), so changing this page's state cannot unlock playback; this only picks what the page shows.
 */
export const isLocked = (view: LicenseView) => (view.kind === 'expired' || view.kind === 'checking') && view.locked;

// --- store --------------------------------------------------------------------------------------

let current: LicenseInfo | undefined;
let loaded = false;
const listeners = new Set<() => void>();

function read(bridge: NexusAndroidBridge | undefined = nativeBridge()): LicenseInfo | undefined {
  try { return parseLicense(bridge?.licenseInfo?.()); } catch { return undefined; }
}

export const licenseStore = {
  get(): LicenseInfo | undefined {
    if (!loaded) { loaded = true; current = read(); }
    return current;
  },
  /** Applies JSON pushed by the shell. False when invalid (the last valid state is kept). */
  receive(json: string): boolean {
    const next = parseLicense(json);
    if (!next) return false;
    loaded = true;
    current = next;
    listeners.forEach((l) => l());
    return true;
  },
  /** Re-reads the bridge (tests, or after the shell changed). */
  reload(): void {
    loaded = true;
    current = read();
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
};

export function installLicenseHook(): void {
  window.__nexusLicense = (json) => { licenseStore.receive(json); };
}

export function useLicenseView(): LicenseView {
  const info = useSyncExternalStore(licenseStore.subscribe, licenseStore.get, licenseStore.get);
  return licenseView(info);
}

/** Opens Play's purchase sheet. False when the shell cannot (billing unavailable / not ready). */
export function buyLifetime(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.billingBuy?.() === true; } catch { return false; }
}

export function restorePurchase(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.billingRestore?.() === true; } catch { return false; }
}

/** True when this shell exposes billing calls at all. */
export const billingBridge = (bridge: NexusAndroidBridge | undefined = nativeBridge()) => typeof bridge?.billingBuy === 'function';

// --- Home card: dismissed for the rest of this session ----------------------------------------

const DISMISS_KEY = 'nexus.licenseCard.dismissed';
let dismissedMemory = false;

export function cardDismissed(): boolean {
  if (dismissedMemory) return true;
  try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

export function dismissCard(): void {
  dismissedMemory = true;
  try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* private mode: memory only */ }
}

/** Tests only. */
export function resetLicenseForTests(): void {
  loaded = false; current = undefined; dismissedMemory = false;
  try { sessionStorage.removeItem(DISMISS_KEY); } catch { /* ignore */ }
}
