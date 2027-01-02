import { useSyncExternalStore } from 'react';
import {
  MAX_ZAP_SAMPLES, sanitizeSeriesTrackPrefs, sanitizeTrackChoice, sanitizeZapSamples,
  type SeriesTrackPref, type TrackChoice, type ZapSample,
} from '@nexus/core';
import { registerProfileSection } from './backup';
import { isIncognito } from './incognito';
import { createProfileStore } from './profileScope';

/**
 * Playback memory kept on this device:
 * - seriesTracks: the audio / subtitle track the viewer picked per series (Phase 4.1), applied to the
 *   next episode only when a matching track exists (see @nexus/core trackMemory). Backed up. Per viewer profile
 *   (state/profileScope.ts): the main profile keeps `nexus.player.seriesTracks.v1`, others `….p.<profileId>`.
 * - zapTimes: the last MAX_ZAP_SAMPLES "selection → first frame" measurements (Phase 4.2), shown in
 *   Settings → Player. Diagnostics only: never backed up.
 * Incognito (state/incognito.ts): neither is recorded (a track picked still applies to what is playing).
 */
export const SERIES_TRACKS_KEY = 'nexus.player.seriesTracks.v1';
export const ZAP_TIMES_KEY = 'nexus.player.zapTimes.v1';

function readJson(key: string): unknown {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : undefined; } catch { return undefined; }
}
function writeJson(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable: keep in memory */ }
}

// ---------- series tracks ----------

const series = createProfileStore<Record<string, SeriesTrackPref>>({ key: SERIES_TRACKS_KEY, parse: sanitizeSeriesTrackPrefs, empty: () => ({}) });

export const seriesTracks = {
  /** The active profile's remembered tracks for a series. */
  get: (seriesId: string | undefined): SeriesTrackPref | undefined => (seriesId ? series.get()[seriesId] : undefined),
  all: () => series.get(),
  /** Remembers one kind of track for a series (invalid choices are ignored). */
  remember(seriesId: string, kind: 'audio' | 'subtitle', choice: TrackChoice | undefined, now = Date.now()): boolean {
    if (isIncognito()) return false;
    const c = sanitizeTrackChoice(choice);
    if (!seriesId || seriesId.length > 512 || !c) return false;
    const cur = series.get();
    series.set(sanitizeSeriesTrackPrefs({ ...cur, [seriesId]: { ...cur[seriesId], [kind]: c, updatedAt: now } }));
    return true;
  },
  clear() { series.set({}); },
  reload() { series.reload(); },
};

/**
 * A choice reported by the native player: {seriesId, audio?, subtitle?}. False when invalid.
 * Called through window.__nexusTrackChoice (see native/bridge.ts).
 */
export function receiveTrackChoice(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!o || typeof o !== 'object') return false;
  const { seriesId, audio, subtitle } = o as Record<string, unknown>;
  if (typeof seriesId !== 'string' || !seriesId) return false;
  const a = audio !== undefined && seriesTracks.remember(seriesId, 'audio', audio as TrackChoice);
  const s = subtitle !== undefined && seriesTracks.remember(seriesId, 'subtitle', subtitle as TrackChoice);
  return a || s;
}

/** Backup, per profile (this part: the main profile's; others in `profileData`). */
registerProfileSection({
  id: 'seriesTracks', order: 45,
  export: (profileId) => ({ ...series.readFor(profileId) }),
  summarize: (d) => ({ counts: { seriesTracks: Object.keys(sanitizeSeriesTrackPrefs(d)).length } }),
  import: (profileId, d) => {
    series.writeFor(profileId, sanitizeSeriesTrackPrefs({ ...series.readFor(profileId), ...sanitizeSeriesTrackPrefs(d) }));
  },
});

// ---------- zap times ----------

let zaps: ZapSample[] = sanitizeZapSamples(readJson(ZAP_TIMES_KEY));
const zapListeners = new Set<() => void>();
const emitZaps = () => zapListeners.forEach((l) => l());

export const zapTimes = {
  get: () => zaps,
  subscribe(l: () => void) { zapListeners.add(l); return () => { zapListeners.delete(l); }; },
  record(sample: Omit<ZapSample, 'at'> & { at?: number }): boolean {
    if (isIncognito()) return false;
    const valid = sanitizeZapSamples([{ at: Date.now(), ...sample }]);
    if (!valid.length) return false;
    zaps = [...zaps, ...valid].slice(-MAX_ZAP_SAMPLES);
    writeJson(ZAP_TIMES_KEY, zaps);
    emitZaps();
    return true;
  },
  clear() { zaps = []; writeJson(ZAP_TIMES_KEY, zaps); emitZaps(); },
  reload() { zaps = sanitizeZapSamples(readJson(ZAP_TIMES_KEY)); emitZaps(); },
};

/** A measurement reported by the native player: {ms, kind}. False when invalid. */
export function receiveZapTime(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  const { ms, kind, format, cached } = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  if (typeof ms !== 'number') return false;
  // format / cached are checked by sanitizeZapSamples (record).
  return zapTimes.record({ ms, engine: 'native', kind: kind === 'start' ? 'start' : 'zap', ...({ format, cached } as object) });
}

export function useZapTimes(): ZapSample[] {
  return useSyncExternalStore(zapTimes.subscribe, zapTimes.get, zapTimes.get);
}
