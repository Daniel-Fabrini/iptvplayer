import { useSyncExternalStore } from 'react';
import { canonicalCategory, type CanonicalCategory, type Channel, type MediaItem } from '@nexus/core';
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
const PROFILES_KEY = 'nexus.parental.profiles.v1';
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
/**
 * Locked channels fail closed: when the stored list exists but cannot be read (keystore failure,
 * damaged data) every channel asks for the PIN, and nothing is written over it until it is reset.
 */
function readLocks(): { ok: true; keys: string[] } | { ok: false } {
  let raw: string | null;
  try { raw = readStored(LOCKED_CHANNELS_KEY); } catch { return { ok: false }; }
  if (raw == null) return { ok: true, keys: [] };
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? { ok: true, keys: value.filter((item): item is string => typeof item === 'string') } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Locked channel keys. Throws ParentalStorageError when the stored list cannot be read. */
export function getLockedChannels(): string[] {
  const r = readLocks();
  if (!r.ok) throw new ParentalStorageError();
  return r.keys;
}

/** Clears an unreadable locked-channel list (from the PIN-protected parental settings). */
export function resetLockedChannels(): void { writeStored(LOCKED_CHANNELS_KEY, '[]'); passes.clear(); emit(); }

export function setChannelLocked(channelKey: string, locked: boolean): void {
  const current = getLockedChannels();
  const next = locked ? [...new Set([...current, channelKey])] : current.filter((key) => key !== channelKey);
  writeStored(LOCKED_CHANNELS_KEY, JSON.stringify(next));
  if (!locked) passes.delete(channelKey);
  emit();
}

// ---- Viewer profiles ----
/**
 * Profiles: an adult profile (the owner, default) and any number of child profiles. A child profile
 * never shows or plays adult channels, nor the provider groups, categories and channels its parent
 * blocked: not from Home, search, favourites, recents, numbers, zapping, the player list or deep
 * links (enforced in the snapshot used by every one of those paths and by the player gate), and not
 * even with the PIN (a PIN turns a child profile back into an adult one only by switching profile).
 * Child profiles require a PIN, otherwise a child could simply switch back.
 */
export type ProfileKind = 'adult' | 'child';
export interface ViewerProfile {
  id: string;
  /** User-chosen; empty for the built-in main profile (the UI shows a translated default). */
  name: string;
  kind: ProfileKind;
  blockedGroups: string[];
  blockedCategories: CanonicalCategory[];
  blockedChannels: string[];
}
interface ProfilesRecord { profiles: ViewerProfile[]; activeId: string }

export const MAIN_PROFILE_ID = 'main';
const MAIN: ViewerProfile = { id: MAIN_PROFILE_ID, name: '', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] };
const DEFAULT_PROFILES: ProfilesRecord = { profiles: [MAIN], activeId: MAIN_PROFILE_ID };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
function parseProfiles(raw: string): ProfilesRecord | null {
  try {
    const r = JSON.parse(raw) as { profiles?: unknown; activeId?: unknown };
    if (!Array.isArray(r.profiles) || typeof r.activeId !== 'string') return null;
    const profiles: ViewerProfile[] = [];
    for (const p of r.profiles as Record<string, unknown>[]) {
      if (!p || typeof p.id !== 'string' || (p.kind !== 'adult' && p.kind !== 'child')) return null;
      profiles.push({
        id: p.id, name: typeof p.name === 'string' ? p.name.slice(0, 40) : '', kind: p.kind,
        blockedGroups: strings(p.blockedGroups), blockedCategories: strings(p.blockedCategories) as CanonicalCategory[], blockedChannels: strings(p.blockedChannels),
      });
    }
    if (!profiles.some((p) => p.kind === 'adult') || !profiles.some((p) => p.id === r.activeId)) return null;
    return { profiles, activeId: r.activeId };
  } catch { return null; }
}

/** 'unreadable': stored but damaged → fail closed (behaves as a child profile that blocks adult content). */
type ProfilesRead = { state: 'ok'; record: ProfilesRecord } | { state: 'unreadable' };
function readProfiles(): ProfilesRead {
  let raw: string | null;
  try { raw = readStored(PROFILES_KEY); } catch { return { state: 'unreadable' }; }
  if (!raw) return { state: 'ok', record: DEFAULT_PROFILES };
  const record = parseProfiles(raw);
  return record ? { state: 'ok', record } : { state: 'unreadable' };
}
function writeProfiles(record: ProfilesRecord): void { writeStored(PROFILES_KEY, JSON.stringify(record)); emit(); }
function requireProfiles(): ProfilesRecord {
  const r = readProfiles();
  if (r.state !== 'ok') throw new ParentalStorageError();
  return r.record;
}

export function listProfiles(): ViewerProfile[] { const r = readProfiles(); return r.state === 'ok' ? r.record.profiles : []; }

/** Creates or updates a profile. Child profiles need a PIN on this device. Call only after the PIN was verified. */
export function saveProfile(input: Omit<ViewerProfile, 'id'> & { id?: string }): ViewerProfile {
  const rec = requireProfiles();
  if (input.kind === 'child' && pinState() !== 'set') throw new Error('Create a parental PIN before adding a child profile.');
  const name = input.name.trim().slice(0, 40);
  const id = input.id ?? `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const profile: ViewerProfile = { ...input, id, name, blockedGroups: [...new Set(input.blockedGroups)], blockedCategories: [...new Set(input.blockedCategories)], blockedChannels: [...new Set(input.blockedChannels)] };
  const exists = rec.profiles.some((p) => p.id === id);
  const profiles = exists ? rec.profiles.map((p) => (p.id === id ? profile : p)) : [...rec.profiles, profile];
  if (!profiles.some((p) => p.kind === 'adult')) throw new Error('At least one adult profile is required.');
  writeProfiles({ ...rec, profiles });
  return profile;
}

export function deleteProfile(id: string): void {
  const rec = requireProfiles();
  const profiles = rec.profiles.filter((p) => p.id !== id);
  if (!profiles.some((p) => p.kind === 'adult')) throw new Error('At least one adult profile is required.');
  const activeId = rec.activeId === id ? profiles.find((p) => p.kind === 'adult')!.id : rec.activeId;
  writeProfiles({ profiles, activeId });
}

export type SwitchResult = { ok: true } | { ok: false; reason: 'pin-required' | 'wrong' | 'throttled' | 'unreadable' | 'missing'; retryInMs?: number };
/**
 * Switches the active profile. Moving to a child profile is free; leaving a child profile (or the
 * fail-closed state) for an adult one needs the PIN.
 */
export async function switchProfile(id: string, pin?: string): Promise<SwitchResult> {
  const read = readProfiles();
  if (read.state !== 'ok') return { ok: false, reason: 'unreadable' };
  const target = read.record.profiles.find((p) => p.id === id);
  if (!target) return { ok: false, reason: 'missing' };
  const current = read.record.profiles.find((p) => p.id === read.record.activeId);
  if (target.kind === 'adult' && current?.kind === 'child') {
    if (pin === undefined) return { ok: false, reason: 'pin-required' };
    const r = await checkParentalPin(pin);
    if (!r.ok) return { ok: false, reason: r.reason, retryInMs: r.retryInMs };
  }
  writeProfiles({ ...read.record, activeId: id });
  if (target.kind === 'child') { adultUnlocked = false; passes.clear(); emit(); }
  return { ok: true };
}

/** Test helper / reset: forgets stored profiles (back to the single main profile). */
export function _resetProfiles(): void { try { localStorage.removeItem(PROFILES_KEY); } catch { /* ignore */ } nativeBridge()?.secureRemove?.(PROFILES_KEY); emit(); }

// ---- Session state (memory only: cleared when the app restarts) ----
let adultUnlocked = false;
const passes = new Set<string>();

/** A film / series in an adult provider category ("XXX", "Adultos", "+18"…). */
export const isAdultMediaItem = (m: MediaItem): boolean => m.genres.some((g) => canonicalCategory(g) === 'adult');
// The category stored at import time may predate newer adult spellings ("Adultos", "+18"): the labels are
// classified again (memoised per group + name, so lists of thousands of channels stay cheap).
const adultLabels = new Map<string, boolean>();
const adultLabel = (group: string, name: string): boolean => {
  const k = `${group}\u0000${name}`;
  let v = adultLabels.get(k);
  if (v === undefined) { v = canonicalCategory(group, name) === 'adult'; if (adultLabels.size > 50_000) adultLabels.clear(); adultLabels.set(k, v); }
  return v;
};
export const isAdultChannel = (c: Channel): boolean => c.category === 'adult' || adultLabel(c.group, c.name);

/** Adult channels become visible/playable for this app session (after the PIN was verified). */
export function unlockAdult(on: boolean): void {
  // A child profile (or unreadable profiles) can never unlock adult channels, even with the PIN.
  if (on && parental().profile.kind !== 'adult') return;
  adultUnlocked = on; if (!on) passes.clear(); emit();
}
/** One channel may be played for the rest of this app session (after the PIN was verified). */
export function grantChannelPass(key: string): void { passes.add(key); emit(); }
/** True when a verified PIN may unlock this channel (never for channels blocked by the active profile). */
export const canUnlockWithPin = (c: Channel): boolean => !parental().blocked(c);

export interface ParentalSnapshot {
  pin: PinState;
  /** Active viewer profile (a fail-closed child stand-in when stored profiles cannot be read). */
  profile: ViewerProfile;
  profiles: readonly ViewerProfile[];
  profilesUnreadable: boolean;
  /** Not available in the active profile: never listed, never played, not even with the PIN. */
  blocked(c: Channel): boolean;
  locked: ReadonlySet<string>;
  adultUnlocked: boolean;
  /** The locked-channel list cannot be read: every channel asks for the PIN until it is reset. */
  locksUnreadable: boolean;
  /** True when playing this channel needs the PIN first. */
  restricted(c: Channel): boolean;
  /** Hidden from lists and zapping (adult channels until unlocked). */
  hidden(c: Channel): boolean;
  /**
   * A film / series not available in the active profile (child: adult titles, and titles whose provider
   * category is a blocked category or group). Never listed, opened or played, not even with the PIN.
   */
  mediaBlocked(m: MediaItem): boolean;
}

let snapshot: ParentalSnapshot | null = null;
const listeners = new Set<() => void>();
function emit(): void { snapshot = null; listeners.forEach((l) => l()); }

export function parental(): ParentalSnapshot {
  if (snapshot) return snapshot;
  const pin = pinState();
  const locks = readLocks();
  const locked = new Set(locks.ok ? locks.keys : []);
  const locksUnreadable = !locks.ok;
  const read = readProfiles();
  const profiles = read.state === 'ok' ? read.record.profiles : [];
  const profile: ViewerProfile = read.state === 'ok'
    ? read.record.profiles.find((p) => p.id === read.record.activeId) ?? MAIN
    : { ...MAIN, id: 'unreadable', kind: 'child' };
  const child = profile.kind === 'child';
  const adult = adultUnlocked && !child;
  const pass = new Set(passes);
  const groups = new Set(profile.blockedGroups), cats = new Set(profile.blockedCategories), chans = new Set(profile.blockedChannels);
  const blocked = (c: Channel) => child && (isAdultChannel(c) || groups.has(c.group) || chans.has(c.key) || cats.has(c.category ?? canonicalCategory(c.group, c.name)));
  snapshot = {
    pin, locked, locksUnreadable, adultUnlocked: adult, profile, profiles, profilesUnreadable: read.state !== 'ok', blocked,
    hidden: (c) => blocked(c) || (!adult && isAdultChannel(c)),
    mediaBlocked: (m) => child && (isAdultMediaItem(m) || m.genres.some((g) => groups.has(g) || cats.has(canonicalCategory(g)))),
    restricted: (c) => blocked(c) || (!pass.has(c.key) && (locksUnreadable || locked.has(c.key) || (!adult && isAdultChannel(c)))),
  };
  return snapshot;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useParental(): ParentalSnapshot { return useSyncExternalStore(subscribe, parental, parental); }

/** Test helper: forgets session unlocks, throttling and cached state. */
export function resetParentalSession(): void { adultUnlocked = false; passes.clear(); failures = 0; lockedUntil = 0; emit(); }
