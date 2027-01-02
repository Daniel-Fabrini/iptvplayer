import { useSyncExternalStore } from 'react';

/**
 * Player settings (Settings → Player). Stored in localStorage, validated on every write and read:
 * invalid fields fall back to their defaults and numbers are clamped to the allowed ranges.
 * The Android player receives them with each play request (see nativePrefs) and validates them again.
 */
export type BufferProfile = 'auto' | 'stable' | 'unstable' | 'custom';
export type DecoderPref = 'auto' | 'hardware' | 'software';
export type AspectPref = 'auto' | 'fit' | 'fill' | 'stretch';
/** ask = confirm each time; direct = the viewer chose "Don't ask again"; off = no button. */
export type ExternalPlayerPref = 'ask' | 'direct' | 'off';
/** Android only, when the display supports it: off, switch only when seamless, or always (may blank briefly). */
export type AutoFrameRatePref = 'off' | 'seamless' | 'always';

export interface BufferMs { minMs: number; maxMs: number; playbackMs: number }
export interface ContentPrefs { bufferProfile: BufferProfile; custom: BufferMs; aspect: AspectPref }

export interface PlayerPrefs {
  live: ContentPrefs;
  vod: ContentPrefs;
  /** Empty = the provider's hint, else the player's default. */
  userAgent: string;
  /** Extra HTTP headers for stream requests (validated names and values, at most 10). */
  headers: Record<string, string>;
  decoder: DecoderPref;
  /** ISO 639 code such as "pt" or "en-GB"; empty = the stream's default. */
  audioLanguage: string;
  subtitleLanguage: string;
  subtitles: boolean;
  /** Numeric channel entry: commit after this many ms without a new digit. */
  numberTimeoutMs: number;
  /** Series: play the next episode when one ends. */
  autoNext: boolean;
  externalPlayer: ExternalPlayerPref;
  autoFrameRate: AutoFrameRatePref;
  /** Live TV: a muted preview of the selected / focused channel without leaving the list. */
  channelPreview: boolean;
}

export const BUFFER_LIMITS = { minLow: 2000, minHigh: 60_000, maxHigh: 120_000, playbackLow: 500, playbackHigh: 10_000 } as const;
export const NUMBER_TIMEOUT = { low: 1000, high: 5000, step: 500 } as const;
export const MAX_HEADERS = 10;

/** Buffer profiles per content type. "auto" = the player's built-in defaults. */
export const BUFFER_PROFILES: Record<'live' | 'vod', Record<'stable' | 'unstable', BufferMs>> = {
  live: { stable: { minMs: 4000, maxMs: 15_000, playbackMs: 1000 }, unstable: { minMs: 30_000, maxMs: 90_000, playbackMs: 3000 } },
  vod: { stable: { minMs: 10_000, maxMs: 30_000, playbackMs: 1500 }, unstable: { minMs: 50_000, maxMs: 120_000, playbackMs: 5000 } },
};

const DEFAULT_CUSTOM: BufferMs = { minMs: 15_000, maxMs: 50_000, playbackMs: 1500 };

export const DEFAULT_PLAYER_PREFS: PlayerPrefs = {
  live: { bufferProfile: 'auto', custom: DEFAULT_CUSTOM, aspect: 'auto' },
  vod: { bufferProfile: 'auto', custom: { minMs: 25_000, maxMs: 60_000, playbackMs: 2500 }, aspect: 'auto' },
  userAgent: '',
  headers: {},
  decoder: 'auto',
  audioLanguage: '',
  subtitleLanguage: '',
  subtitles: true,
  numberTimeoutMs: 2000,
  autoNext: true,
  externalPlayer: 'ask',
  autoFrameRate: 'off',
  channelPreview: true,
};

export const PLAYER_PREFS_KEY = 'nexus.player.prefs.v1';

// ---------- validation ----------

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/;
const RESERVED = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'keep-alive', 'proxy-authorization', 'range']);
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/** Clamps custom buffer values: min 2–60 s, max ≥ min up to 120 s, start 0.5–10 s and never above min. */
export function clampBuffer(v: unknown, fallback: BufferMs = DEFAULT_CUSTOM): BufferMs {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<BufferMs>;
  const minMs = clamp(num(o.minMs, fallback.minMs), BUFFER_LIMITS.minLow, BUFFER_LIMITS.minHigh);
  const maxMs = clamp(num(o.maxMs, fallback.maxMs), minMs, BUFFER_LIMITS.maxHigh);
  const playbackMs = clamp(num(o.playbackMs, fallback.playbackMs), BUFFER_LIMITS.playbackLow, Math.min(BUFFER_LIMITS.playbackHigh, minMs));
  return { minMs, maxMs, playbackMs };
}

export const isValidHeaderName = (name: string) => TOKEN.test(name) && !RESERVED.has(name.toLowerCase());
export const isValidHeaderValue = (value: string) => value.length <= 1024 && !CONTROL.test(value);
export const isValidUserAgent = (ua: string) => ua.length <= 256 && !CONTROL.test(ua);
export const isValidLanguage = (code: string) => code === '' || LANGUAGE.test(code);

export type HeaderError = { line: number; reason: 'format' | 'name' | 'value' | 'tooMany' };

/** Parses "Name: value" lines (blank lines ignored). Returns the headers or the first error. */
export function parseHeaderLines(text: string): { headers: Record<string, string>; error?: HeaderError } {
  const headers: Record<string, string> = {};
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.replace(/\r$/, '');
    if (!raw.trim()) continue;
    const at = raw.indexOf(':');
    if (at <= 0) return { headers, error: { line: i + 1, reason: 'format' } };
    const name = raw.slice(0, at).trim();
    const value = raw.slice(at + 1).trim();
    if (!isValidHeaderName(name)) return { headers, error: { line: i + 1, reason: 'name' } };
    if (!isValidHeaderValue(value)) return { headers, error: { line: i + 1, reason: 'value' } };
    if (Object.keys(headers).length >= MAX_HEADERS && !(name in headers)) return { headers, error: { line: i + 1, reason: 'tooMany' } };
    headers[name] = value;
  }
  return { headers };
}

export const headersToLines = (h: Record<string, string>) => Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n');

function sanitizeHeaders(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_HEADERS) break;
    if (typeof val === 'string' && isValidHeaderName(k) && isValidHeaderValue(val)) out[k] = val;
  }
  return out;
}

function sanitizeContent(v: unknown, d: ContentPrefs): ContentPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<ContentPrefs>;
  return {
    bufferProfile: oneOf(o.bufferProfile, ['auto', 'stable', 'unstable', 'custom'] as const, d.bufferProfile),
    custom: clampBuffer(o.custom, d.custom),
    aspect: oneOf(o.aspect, ['auto', 'fit', 'fill', 'stretch'] as const, d.aspect),
  };
}

/** Validates any value into complete prefs: invalid fields fall back to defaults, numbers are clamped. */
export function sanitizePlayerPrefs(v: unknown): PlayerPrefs {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof PlayerPrefs, unknown>>;
  const d = DEFAULT_PLAYER_PREFS;
  const ua = typeof o.userAgent === 'string' ? o.userAgent.trim() : '';
  const lang = (x: unknown) => (typeof x === 'string' && isValidLanguage(x.trim()) ? x.trim() : '');
  return {
    live: sanitizeContent(o.live, d.live),
    vod: sanitizeContent(o.vod, d.vod),
    userAgent: isValidUserAgent(ua) ? ua : '',
    headers: sanitizeHeaders(o.headers),
    decoder: oneOf(o.decoder, ['auto', 'hardware', 'software'] as const, d.decoder),
    audioLanguage: lang(o.audioLanguage),
    subtitleLanguage: lang(o.subtitleLanguage),
    subtitles: typeof o.subtitles === 'boolean' ? o.subtitles : d.subtitles,
    numberTimeoutMs: clamp(Math.round(num(o.numberTimeoutMs, d.numberTimeoutMs) / NUMBER_TIMEOUT.step) * NUMBER_TIMEOUT.step, NUMBER_TIMEOUT.low, NUMBER_TIMEOUT.high),
    autoNext: typeof o.autoNext === 'boolean' ? o.autoNext : d.autoNext,
    externalPlayer: oneOf(o.externalPlayer, ['ask', 'direct', 'off'] as const, d.externalPlayer),
    autoFrameRate: oneOf(o.autoFrameRate, ['off', 'seamless', 'always'] as const, d.autoFrameRate),
    channelPreview: typeof o.channelPreview === 'boolean' ? o.channelPreview : d.channelPreview,
  };
}

/** Buffer durations for a content type, or undefined for "auto" (the player's own defaults). */
export function resolveBuffer(p: PlayerPrefs, live: boolean): BufferMs | undefined {
  const c = live ? p.live : p.vod;
  if (c.bufferProfile === 'auto') return undefined;
  if (c.bufferProfile === 'custom') return clampBuffer(c.custom);
  return BUFFER_PROFILES[live ? 'live' : 'vod'][c.bufferProfile];
}

/** The settings the Android player applies, as sent in the play request. */
export interface NativePlayerPrefs {
  buffer?: BufferMs;
  userAgent?: string;
  headers: Record<string, string>;
  decoder: DecoderPref;
  audioLanguage?: string;
  subtitleLanguage?: string;
  subtitles: boolean;
  aspect: AspectPref;
  numberTimeoutMs: number;
  externalPlayer: ExternalPlayerPref;
  /** Absent = off. */
  autoFrameRate?: AutoFrameRatePref;
}

export function nativePrefs(p: PlayerPrefs, live: boolean): NativePlayerPrefs {
  return {
    buffer: resolveBuffer(p, live),
    userAgent: p.userAgent || undefined,
    headers: { ...p.headers },
    decoder: p.decoder,
    audioLanguage: p.audioLanguage || undefined,
    subtitleLanguage: p.subtitleLanguage || undefined,
    subtitles: p.subtitles,
    aspect: (live ? p.live : p.vod).aspect,
    numberTimeoutMs: p.numberTimeoutMs,
    externalPlayer: p.externalPlayer,
    autoFrameRate: p.autoFrameRate,
  };
}

// ---------- store ----------

function read(): PlayerPrefs {
  try {
    const raw = localStorage.getItem(PLAYER_PREFS_KEY);
    return raw ? sanitizePlayerPrefs(JSON.parse(raw)) : DEFAULT_PLAYER_PREFS;
  } catch {
    return DEFAULT_PLAYER_PREFS;
  }
}

let state: PlayerPrefs = read();
const listeners = new Set<() => void>();

function commit(next: PlayerPrefs) {
  state = next;
  try { localStorage.setItem(PLAYER_PREFS_KEY, JSON.stringify(next)); } catch { /* storage unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}

export type PlayerPrefsPatch = Partial<Omit<PlayerPrefs, 'live' | 'vod'>> & { live?: Partial<ContentPrefs>; vod?: Partial<ContentPrefs> };

export const playerPrefs = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Merges and validates a change (invalid values are replaced by defaults / clamped). */
  update(patch: PlayerPrefsPatch) {
    commit(sanitizePlayerPrefs({
      ...state, ...patch,
      live: { ...state.live, ...patch.live },
      vod: { ...state.vod, ...patch.vod },
    }));
  },
  reset() { commit(DEFAULT_PLAYER_PREFS); },
  /** Re-reads storage (tests, other tabs). */
  reload() { state = read(); listeners.forEach((l) => l()); },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === PLAYER_PREFS_KEY) playerPrefs.reload(); });
}

export function usePlayerPrefs(): PlayerPrefs {
  return useSyncExternalStore(playerPrefs.subscribe, playerPrefs.get, playerPrefs.get);
}

// ---------- backup / restore (state/backup.ts) ----------

/**
 * Settings for a backup. The "Don't ask again" consent for handing stream addresses to other apps is
 * never exported: it is written as "ask", so restoring a backup cannot grant it silently.
 */
export function exportPlayerPrefs(): unknown {
  const p = state;
  return { ...p, live: { ...p.live }, vod: { ...p.vod }, headers: { ...p.headers }, externalPlayer: p.externalPlayer === 'direct' ? 'ask' : p.externalPlayer };
}

/**
 * Restores settings from a backup with the same validation as update(): invalid fields fall back to
 * defaults, numbers are clamped. A backup can turn the external-player confirmation on ("ask") or the
 * button off, but never grant "Don't ask again" ("direct" is ignored and the current choice is kept).
 */
export function importPlayerPrefs(data: unknown): void {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const part = (x: unknown) => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
  const external = o.externalPlayer === 'ask' || o.externalPlayer === 'off' ? o.externalPlayer : state.externalPlayer;
  commit(sanitizePlayerPrefs({
    ...state, ...o,
    live: { ...state.live, ...part(o.live) },
    vod: { ...state.vod, ...part(o.vod) },
    externalPlayer: external,
  }));
}
