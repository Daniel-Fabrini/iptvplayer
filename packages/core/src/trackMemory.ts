/**
 * Per-series audio / subtitle memory (Phase 4.1) and zap-time statistics (Phase 4.2).
 *
 * Pure helpers shared by the web player (apps/mobile) and mirrored in Kotlin
 * (apps/android/.../TrackMemory.kt) for the native player. A remembered choice is only applied when a
 * matching track exists in the new episode; otherwise the caller keeps the global preferences.
 */

import { median } from './diagnostics';

/** A remembered track: its language and label, or "off" (subtitles only). */
export interface TrackChoice {
  /** ISO 639 code as the stream declares it ("pt", "en-GB"). */
  language?: string;
  /** The track's label/name, used when the language is missing or ambiguous. */
  label?: string;
  /** Subtitles explicitly turned off. */
  off?: boolean;
}

export interface SeriesTrackPref {
  audio?: TrackChoice;
  subtitle?: TrackChoice;
  /** Epoch ms of the last change (oldest entries are dropped first). */
  updatedAt: number;
}

/** A track offered by the current stream. */
export interface TrackOption { id: number; language?: string; label?: string }

export const MAX_SERIES_TRACK_PREFS = 500;
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

const base = (lang?: string) => (lang ? lang.toLowerCase().split('-')[0] : undefined);
const norm = (s?: string) => s?.trim().toLowerCase() || undefined;

/**
 * The track to select for a remembered choice, or undefined when none matches (keep the global prefs).
 * Language decides first (exact tag, then base language); among several, the same label wins. Without a
 * language, an exact label match is required. Never returns an id that is not in `tracks`.
 */
export function pickTrack(tracks: readonly TrackOption[], choice: TrackChoice | undefined): number | undefined {
  if (!choice || choice.off || !tracks.length) return undefined;
  const label = norm(choice.label);
  const lang = choice.language?.toLowerCase();
  if (lang) {
    const exact = tracks.filter((t) => t.language?.toLowerCase() === lang);
    const same = exact.length ? exact : tracks.filter((t) => base(t.language) === base(lang));
    if (!same.length) return undefined;
    return (label ? same.find((t) => norm(t.label) === label) : undefined)?.id ?? same[0]!.id;
  }
  if (!label) return undefined;
  return tracks.find((t) => norm(t.label) === label)?.id;
}

/** Subtitles: -1 when the viewer turned them off, a track id when one matches, else undefined. */
export function pickSubtitle(tracks: readonly TrackOption[], choice: TrackChoice | undefined): number | undefined {
  if (!choice) return undefined;
  if (choice.off) return -1;
  return pickTrack(tracks, choice);
}

/** What to remember for the selected track (undefined id or -1 = subtitles off). */
export function choiceOf(tracks: readonly TrackOption[], id: number | undefined): TrackChoice | undefined {
  if (id === undefined || id < 0) return { off: true };
  const t = tracks.find((x) => x.id === id);
  if (!t) return undefined;
  const out: TrackChoice = {};
  if (t.language && LANGUAGE.test(t.language)) out.language = t.language;
  const label = t.label?.trim().slice(0, 120);
  if (label) out.label = label;
  return out.language || out.label ? out : undefined;
}

export function sanitizeTrackChoice(v: unknown): TrackChoice | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (o.off === true) return { off: true };
  const out: TrackChoice = {};
  if (typeof o.language === 'string' && LANGUAGE.test(o.language)) out.language = o.language;
  if (typeof o.label === 'string' && o.label.trim()) out.label = o.label.trim().slice(0, 120);
  return out.language || out.label ? out : undefined;
}

/** Validates a stored map of series id → preference; keeps the most recent MAX_SERIES_TRACK_PREFS. */
export function sanitizeSeriesTrackPrefs(v: unknown, max = MAX_SERIES_TRACK_PREFS): Record<string, SeriesTrackPref> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const rows: [string, SeriesTrackPref][] = [];
  for (const [id, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!id || id.length > 512 || !raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const audio = sanitizeTrackChoice(r.audio);
    const subtitle = sanitizeTrackChoice(r.subtitle);
    if (!audio && !subtitle) continue;
    const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0;
    rows.push([id, { ...(audio ? { audio } : {}), ...(subtitle ? { subtitle } : {}), updatedAt }]);
  }
  rows.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(rows.slice(0, max));
}

// ---------- zapping ----------

export interface ZapSample {
  /** Selection → first frame, milliseconds. */
  ms: number;
  /** Epoch ms when it was measured. */
  at: number;
  engine: 'web' | 'native';
  /** "start" = first channel after opening the player, "zap" = a change inside the player. */
  kind: 'start' | 'zap';
  /** How the stream was opened (native player): MPEG-TS, HLS, DASH or another file. Absent for older samples. */
  format?: ZapFormat;
  /** The channel's remembered final address was used (no redirect hop). */
  cached?: boolean;
}

export type ZapFormat = 'ts' | 'hls' | 'dash' | 'file';
const ZAP_FORMATS: readonly ZapFormat[] = ['ts', 'hls', 'dash', 'file'];

export const MAX_ZAP_SAMPLES = 20;
/** Anything slower is a stall or a timeout, not a zap time. */
export const MAX_ZAP_MS = 120_000;

export function sanitizeZapSamples(v: unknown, max = MAX_ZAP_SAMPLES): ZapSample[] {
  if (!Array.isArray(v)) return [];
  const out: ZapSample[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    if (typeof o.ms !== 'number' || !Number.isFinite(o.ms) || o.ms < 0 || o.ms > MAX_ZAP_MS) continue;
    out.push({
      ms: Math.round(o.ms),
      at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : 0,
      engine: o.engine === 'native' ? 'native' : 'web',
      kind: o.kind === 'start' ? 'start' : 'zap',
      ...(ZAP_FORMATS.includes(o.format as ZapFormat) ? { format: o.format as ZapFormat } : {}),
      ...(o.cached === true ? { cached: true } : {}),
    });
  }
  return out.slice(-max);
}

export interface ZapStats { count: number; medianMs?: number; zapMedianMs?: number; startMedianMs?: number }

export function zapStats(samples: readonly ZapSample[]): ZapStats {
  return {
    count: samples.length,
    medianMs: median(samples.map((s) => s.ms)),
    zapMedianMs: median(samples.filter((s) => s.kind === 'zap').map((s) => s.ms)),
    startMedianMs: median(samples.filter((s) => s.kind === 'start').map((s) => s.ms)),
  };
}
