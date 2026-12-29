import { isIncognito } from './incognito';
import { createProfileStore, useProfileStore } from './profileScope';

/**
 * Local user library: favourites, recently watched channels, viewing progress and watched titles.
 * Persisted in localStorage; PIPO Cloud sync (docs/api/openapi.yaml → /v1/sync/*) replaces this
 * with a synced store in Phase 8.
 *
 * Ids: progress and watched are keyed by a movie id or an episode id (the ids the player routes use,
 * `/player/movie/:id` and `/player/episode/:id`); favourites by media id or channel key.
 *
 * Incognito (state/incognito.ts): what playback records on its own — recently watched channels, resume points
 * and the automatic "watched" mark at the end — is dropped before it reaches memory or storage. Explicit edits
 * (favourites, marking watched / unwatched by hand, removing from "continue watching") are kept.
 *
 * Per viewer profile (state/profileScope.ts): the main profile keeps `nexus.library.v1` (the data of every device
 * before profiles had their own), other profiles `nexus.library.v1.p.<profileId>`; a new profile starts empty.
 */
export interface ProgressEntry {
  /** Seconds. */
  position: number;
  /** Seconds. */
  duration: number;
  updatedAt: number;
}

export interface WatchedEntry {
  /** When it was finished or marked as watched (epoch ms). */
  at: number;
}

export interface LibraryState {
  /** Schema version of the stored record. */
  version: 2;
  favoriteChannels: string[];
  favoriteMedia: string[];
  recentChannels: string[];
  progress: Record<string, ProgressEntry>;
  watched: Record<string, WatchedEntry>;
}

/** Same key as schema v1: older records are migrated in place on first read. The main profile's key. */
export const LIBRARY_KEY = 'nexus.library.v1';
/** Watched past this fraction = finished. */
export const FINISHED_RATIO = 0.95;
/** Below this many seconds, nothing worth resuming. */
export const MIN_RESUME_SEC = 5;

const empty = (): LibraryState => ({ version: 2, favoriteChannels: [], favoriteMedia: [], recentChannels: [], progress: {}, watched: {} });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))] : []);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Normalises any stored shape (v1 had no `watched` and no `version`; damaged or hand-edited records
 * may carry wrong types) into the current schema. Invalid entries are dropped, valid ones kept.
 */
export function migrateLibrary(raw: unknown): LibraryState {
  const out = empty();
  if (!isObj(raw)) return out;
  out.favoriteChannels = strings(raw.favoriteChannels);
  out.favoriteMedia = strings(raw.favoriteMedia);
  out.recentChannels = strings(raw.recentChannels).slice(0, 20);
  if (isObj(raw.progress)) {
    for (const [id, p] of Object.entries(raw.progress)) {
      if (isObj(p) && finite(p.position) && finite(p.duration) && p.duration > 0 && p.position >= 0) {
        out.progress[id] = { position: p.position, duration: p.duration, updatedAt: finite(p.updatedAt) ? p.updatedAt : 0 };
      }
    }
  }
  if (isObj(raw.watched)) {
    for (const [id, w] of Object.entries(raw.watched)) {
      if (isObj(w) && finite(w.at)) out.watched[id] = { at: w.at };
      else if (w === true) out.watched[id] = { at: 0 };
    }
  }
  return out;
}

const store = createProfileStore<LibraryState>({ key: LIBRARY_KEY, parse: migrateLibrary, empty });
const commit = (next: LibraryState) => store.set(next);

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [id, ...list]);

export const library = {
  /** The active profile's library. */
  get: (): LibraryState => store.get(),
  subscribe: store.subscribe,
  /** Re-reads storage (tests, other tabs). */
  reload() { store.reload(); },
  /** A profile's library as stored (backup), without switching. */
  readFor: (profileId: string): LibraryState => store.readFor(profileId),
  /** Stores a profile's library (backup restore). */
  writeFor(profileId: string, next: LibraryState) { store.writeFor(profileId, migrateLibrary(next)); },
  toggleFavoriteChannel(key: string) { const state = store.get(); commit({ ...state, favoriteChannels: toggle(state.favoriteChannels, key) }); },
  toggleFavoriteMedia(id: string) { const state = store.get(); commit({ ...state, favoriteMedia: toggle(state.favoriteMedia, id) }); },
  /** Playback of a live channel (automatic): not recorded while incognito. */
  markChannelWatched(key: string) {
    if (isIncognito()) return;
    const state = store.get();
    commit({ ...state, recentChannels: [key, ...state.recentChannels.filter((k) => k !== key)].slice(0, 20) });
  },
  /**
   * Called by the web player every 5 s and by the native player through `window.__nexusProgress`.
   * Past 95 % the title is finished: it leaves "Continue watching" and is marked watched.
   * Under 5 s there is nothing to resume. Live streams (no finite duration) are ignored.
   * Incognito: nothing is recorded (no resume point, no automatic watched mark).
   */
  saveProgress(id: string, position: number, duration: number) {
    if (isIncognito()) return;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;
    const state = store.get();
    const progress = { ...state.progress };
    let watched = state.watched;
    if (position / duration > FINISHED_RATIO) {
      delete progress[id];
      watched = { ...watched, [id]: { at: Date.now() } };
    } else if (position < MIN_RESUME_SEC) delete progress[id];
    else progress[id] = { position, duration, updatedAt: Date.now() };
    commit({ ...state, progress, watched });
  },
  /**
   * Marks one or several movies/episodes as watched or unwatched. Watched also clears the resume
   * point (the title leaves "Continue watching"); unwatched only removes the tick.
   */
  markWatched(ids: string | readonly string[], watched: boolean) {
    const list = typeof ids === 'string' ? [ids] : ids;
    const state = store.get();
    const next = { ...state.watched };
    const progress = { ...state.progress };
    const at = Date.now();
    for (const id of list) {
      if (watched) { next[id] = { at }; delete progress[id]; } else delete next[id];
    }
    commit({ ...state, watched: next, progress });
  },
  /** Removes a title from "Continue watching" (its resume point is forgotten; it plays from the start). */
  removeFromContinue(id: string) {
    const state = store.get();
    if (!(id in state.progress)) return;
    const progress = { ...state.progress };
    delete progress[id];
    commit({ ...state, progress });
  },
};

/** The active profile's library; re-renders on changes and on a profile switch. */
export function useLibrary(): LibraryState {
  return useProfileStore(store);
}

/** 0–1 progress of a resume point, safe against bad durations. */
export const progressRatio = (p: ProgressEntry | undefined) => (p ? Math.max(0, Math.min(1, p.position / Math.max(1, p.duration))) : 0);
