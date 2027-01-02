import { isSubtitleLanguage } from '@nexus/core';
import { isIncognito } from './incognito';
import { createProfileStore } from './profileScope';

/**
 * The subtitle found online (OpenSubtitles.com) that the viewer chose per film / episode, so playing it again — or
 * resuming it — shows the same subtitle without spending the daily download quota again: the native player keeps the
 * file in its cache (by file id) and, given this choice with the play request, adds it when playback starts. It never
 * downloads at start: a file no longer in the cache is simply not applied.
 *
 * Reported by the native player through window.__nexusSubtitleChoice (PlayerEvents.subtitle): {item, fileId, language,
 * release?, format} when the viewer picks one, {item, off: true} when they turn subtitles off or pick another track.
 *
 * Per viewer profile (state/profileScope.ts): the main profile keeps `nexus.player.onlineSubtitles.v1`, others
 * `….p.<profileId>`. Not backed up: the subtitle file itself lives in this device's cache only.
 * Incognito (state/incognito.ts): nothing is written (the native player does not even report it).
 */
export const ONLINE_SUBTITLES_KEY = 'nexus.player.onlineSubtitles.v1';
/** Items remembered at most (the oldest choices go first). */
export const MAX_ONLINE_SUBTITLES = 500;

export interface OnlineSubtitleChoice {
  fileId: number;
  /** OpenSubtitles language code ("pt-br"). */
  language: string;
  release?: string;
  format: 'srt' | 'vtt';
  at: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function choiceOf(v: unknown, at: number): OnlineSubtitleChoice | undefined {
  if (!isObj(v)) return undefined;
  const { fileId, language, release, format } = v;
  if (typeof fileId !== 'number' || !Number.isSafeInteger(fileId) || fileId <= 0) return undefined;
  if (typeof language !== 'string' || !isSubtitleLanguage(language.toLowerCase())) return undefined;
  if (format !== 'srt' && format !== 'vtt') return undefined;
  const rel = typeof release === 'string' ? release.trim().slice(0, 200) : '';
  return { fileId, language: language.toLowerCase(), ...(rel ? { release: rel } : {}), format, at };
}

/** Normalises a stored record (damaged entries dropped; the newest MAX_ONLINE_SUBTITLES kept). */
export function sanitizeOnlineSubtitles(raw: unknown): Record<string, OnlineSubtitleChoice> {
  if (!isObj(raw)) return {};
  const list: [string, OnlineSubtitleChoice][] = [];
  for (const [item, v] of Object.entries(raw)) {
    if (!item || item.length > 512 || !isObj(v)) continue;
    const c = choiceOf(v, typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0);
    if (c) list.push([item, c]);
  }
  if (list.length > MAX_ONLINE_SUBTITLES) list.sort((a, b) => b[1].at - a[1].at).splice(MAX_ONLINE_SUBTITLES);
  return Object.fromEntries(list);
}

const store = createProfileStore<Record<string, OnlineSubtitleChoice>>({ key: ONLINE_SUBTITLES_KEY, parse: sanitizeOnlineSubtitles, empty: () => ({}) });

export const onlineSubtitleChoices = {
  /** The active profile's choice for a film / episode. */
  get: (item: string | undefined): OnlineSubtitleChoice | undefined => (item ? store.get()[item] : undefined),
  /** Remembers the subtitle chosen for an item (never while incognito). False when invalid or not written. */
  remember(item: string, choice: Omit<OnlineSubtitleChoice, 'at'>, now = Date.now()): boolean {
    if (isIncognito() || !item || item.length > 512) return false;
    const c = choiceOf(choice, now);
    if (!c) return false;
    store.set(sanitizeOnlineSubtitles({ ...store.get(), [item]: c }));
    return true;
  },
  /** Forgets the choice for an item (the viewer turned subtitles off or picked another track). */
  forget(item: string): boolean {
    if (isIncognito() || !store.get()[item]) return false;
    const { [item]: _gone, ...rest } = store.get();
    store.set(rest);
    return true;
  },
  clear() { store.set({}); },
  reload() { store.reload(); },
};

/** A choice reported by the native player (window.__nexusSubtitleChoice). False when invalid or not recorded. */
export function receiveSubtitleChoice(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!isObj(o) || typeof o.item !== 'string' || !o.item) return false;
  if (o.off === true) return onlineSubtitleChoices.forget(o.item);
  return onlineSubtitleChoices.remember(o.item, o as unknown as Omit<OnlineSubtitleChoice, 'at'>);
}
