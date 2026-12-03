import { useSyncExternalStore } from 'react';
import { canonicalCategory, type Channel } from '@nexus/core';
import { nativeBridge } from '../native/bridge';

/**
 * Parental controls: a six-digit PIN (stored only as a salted PBKDF2-SHA-256 hash), per-channel locks
 * and adult-channel visibility. The policy is enforced where playback starts (PlayerScreen), so every
 * route into the player (Live TV, Home, favourites, deep links, zapping, the native player's
 * channel list) is covered, not only the Live TV list.
 *
 * Storage: inside the Android shell, values live in the shell's Keystore-encrypted store
 * (NexusBridge.secureGet/secureSet); in a browser, localStorage. Values written by an older build to
 * localStorage are migrated and removed only after the encrypted copy reads back identically.
 */

const STORAGE_KEY = 'nexus.parental.pin.v1';
const LOCKED_CHANNELS_KEY = 'nexus.parental.locked-channels.v1';
const ITERATIONS = 210_000;
/** Wrong PINs allowed before entry is paused; each further miss doubles the pause (max 15 min). */
const FREE_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30_000;
const MAX_LOCKOUT_MS = 15 * 60_000;

export class ParentalStorageError extends Error {
  constructor(message = 'Parental settings on this device cannot be read.') { super(message); this.name = 'ParentalStorageError'; }
}

/** Reads a value. Throws ParentalStorageError when a value exists but cannot be read (never treated as "not set"). */
function readStored(key: string): string | null {
  const bridge = nativeBridge();
  if (bridge?.secureGet && bridge.secureSet) {
    let secure: string | null | undefined;
    try { secure = bridge.secureGet(key); } catch { throw new ParentalStorageError(); }
    if (secure != null) return secure;
    let legacy: string | null = null;
    try { legacy = localStorage.getItem(key); } catch { /* no legacy copy */ }
    if (legacy != null) {
      // Migrate; the plain copy is deleted only once the encrypted copy is confirmed.
      let migrated = false;
      try { migrated = bridge.secureSet(key, legacy) && bridge.secureGet(key) === legacy; } catch { migrated = false; }
      if (migrated) { try { localStorage.removeItem(key); } catch { /* harmless: secure copy wins */ } }
    }
    return legacy;
  }
  try { return localStorage.getItem(key); } catch { throw new ParentalStorageError(); }
}

function writeStored(key: string, value: string): void {
  const bridge = nativeBridge();
  if (bridge?.secureSet) {
    let ok = false;
    try { ok = bridge.secureSet(key, value); } catch { ok = false; }
    if (!ok) throw new ParentalStorageError('Secure storage is unavailable; the setting was not saved.');
    try { localStorage.removeItem(key); } catch { /* secure copy is already saved */ }
    return;
  }
  try { localStorage.setItem(key, value); } catch { throw new ParentalStorageError('This device refused to save the setting.'); }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function derive(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt).buffer, iterations: ITERATIONS }, material, 256));
}

interface PinRecord { salt: Uint8Array; hash: Uint8Array }
function parseRecord(raw: string): PinRecord | null {
  try {
    const r = JSON.parse(raw) as { salt?: unknown; hash?: unknown };
    if (typeof r.salt !== 'string' || typeof r.hash !== 'string') return null;
    const salt = fromBase64(r.salt), hash = fromBase64(r.hash);
    return salt.length >= 16 && hash.length === 32 ? { salt, hash } : null;
  } catch { return null; }
}

/**
 * 'none': no PIN yet. 'set': a valid PIN exists. 'unreadable': something is stored but cannot be
 * read or is damaged; protection stays on (fail closed) and the UI explains how to reset.
 */
export type PinState = 'none' | 'set' | 'unreadable';
export function pinState(): PinState {
  let raw: string | null;
  try { raw = readStored(STORAGE_KEY); } catch { return 'unreadable'; }
  if (!raw) return 'none';
  return parseRecord(raw) ? 'set' : 'unreadable';
}
export function hasParentalPin(): boolean { return pinState() !== 'none'; }

export async function setParentalPin(pin: string): Promise<void> {
  if (!/^\d{6}$/.test(pin)) throw new Error('PIN must contain exactly six digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt);
  writeStored(STORAGE_KEY, JSON.stringify({ salt: toBase64(salt), hash: toBase64(hash) }));
  emit();
}

export async function verifyParentalPin(pin: string): Promise<boolean> {
  try {
    const raw = readStored(STORAGE_KEY);
    const record = raw ? parseRecord(raw) : null;
    if (!record || !/^\d{6}$/.test(pin)) return false;
    const actual = await derive(pin, record.salt);
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i]! ^ record.hash[i]!;
    return diff === 0;
  } catch { return false; }
}

// ---- Wrong-PIN throttling (per app session) ----
let failures = 0;
let lockedUntil = 0;
/** Milliseconds until another PIN may be tried (0 = now). */
export function pinRetryDelay(now = Date.now()): number { return Math.max(0, lockedUntil - now); }

export type PinCheck = { ok: true } | { ok: false; reason: 'wrong' | 'throttled' | 'unreadable'; retryInMs?: number };
/** Verifies a PIN through the attempt limiter. Use this from UI, not verifyParentalPin directly. */
export async function checkParentalPin(pin: string, now = Date.now()): Promise<PinCheck> {
  if (pinState() === 'unreadable') return { ok: false, reason: 'unreadable' };
  const wait = pinRetryDelay(now);
  if (wait > 0) return { ok: false, reason: 'throttled', retryInMs: wait };
  if (await verifyParentalPin(pin)) { failures = 0; lockedUntil = 0; return { ok: true }; }
  failures++;
  if (failures >= FREE_ATTEMPTS) {
    lockedUntil = now + Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * 2 ** (failures - FREE_ATTEMPTS));
    return { ok: false, reason: 'throttled', retryInMs: lockedUntil - now };
  }
  return { ok: false, reason: 'wrong' };
}

// ---- Locked channels ----
export function getLockedChannels(): string[] {
  try {
    const value: unknown = JSON.parse(readStored(LOCKED_CHANNELS_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function setChannelLocked(channelKey: string, locked: boolean): void {
  const current = getLockedChannels();
  const next = locked ? [...new Set([...current, channelKey])] : current.filter((key) => key !== channelKey);
  writeStored(LOCKED_CHANNELS_KEY, JSON.stringify(next));
  if (!locked) passes.delete(channelKey);
  emit();
}

// ---- Session state (memory only: cleared when the app restarts) ----
let adultUnlocked = false;
const passes = new Set<string>();

export const isAdultChannel = (c: Channel): boolean => (c.category ?? canonicalCategory(c.group, c.name)) === 'adult';

/** Adult channels become visible/playable for this app session (after the PIN was verified). */
export function unlockAdult(on: boolean): void { adultUnlocked = on; if (!on) passes.clear(); emit(); }
/** One channel may be played for the rest of this app session (after the PIN was verified). */
export function grantChannelPass(key: string): void { passes.add(key); emit(); }

export interface ParentalSnapshot {
  pin: PinState;
  locked: ReadonlySet<string>;
  adultUnlocked: boolean;
  /** True when playing this channel needs the PIN first. */
  restricted(c: Channel): boolean;
  /** Hidden from lists and zapping (adult channels until unlocked). */
  hidden(c: Channel): boolean;
}

let snapshot: ParentalSnapshot | null = null;
const listeners = new Set<() => void>();
function emit(): void { snapshot = null; listeners.forEach((l) => l()); }

export function parental(): ParentalSnapshot {
  if (snapshot) return snapshot;
  const pin = pinState();
  const locked = new Set(getLockedChannels());
  const adult = adultUnlocked;
  const pass = new Set(passes);
  snapshot = {
    pin, locked, adultUnlocked: adult,
    hidden: (c) => !adult && isAdultChannel(c),
    restricted: (c) => !pass.has(c.key) && (locked.has(c.key) || (!adult && isAdultChannel(c))),
  };
  return snapshot;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useParental(): ParentalSnapshot { return useSyncExternalStore(subscribe, parental, parental); }

/** Test helper: forgets session unlocks, throttling and cached state. */
export function resetParentalSession(): void { adultUnlocked = false; passes.clear(); failures = 0; lockedUntil = 0; emit(); }
