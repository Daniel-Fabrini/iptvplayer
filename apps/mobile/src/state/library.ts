import { useSyncExternalStore } from 'react';

/**
 * Local user library: favorites, recently watched channels, viewing progress.
 * Persisted in localStorage for the prototype; NEXUS Cloud sync (docs/api/openapi.yaml → /v1/sync/*)
 * replaces this with a synced store in Phase 8.
 */
export interface ProgressEntry {
  position: number;
  duration: number;
  updatedAt: number;
}

export interface LibraryState {
  favoriteChannels: string[];
  favoriteMedia: string[];
  recentChannels: string[];
  progress: Record<string, ProgressEntry>;
}

const KEY = 'nexus.library.v1';
const EMPTY: LibraryState = { favoriteChannels: [], favoriteMedia: [], recentChannels: [], progress: {} };

function read(): LibraryState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<LibraryState>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

let state: LibraryState = read();
const listeners = new Set<() => void>();

function commit(next: LibraryState) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [id, ...list]);

export const library = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Re-reads storage (tests, other tabs). */
  reload() { state = read(); listeners.forEach((l) => l()); },
  toggleFavoriteChannel(key: string) { commit({ ...state, favoriteChannels: toggle(state.favoriteChannels, key) }); },
  toggleFavoriteMedia(id: string) { commit({ ...state, favoriteMedia: toggle(state.favoriteMedia, id) }); },
  markChannelWatched(key: string) {
    commit({ ...state, recentChannels: [key, ...state.recentChannels.filter((k) => k !== key)].slice(0, 20) });
  },
  saveProgress(id: string, position: number, duration: number) {
    if (!Number.isFinite(duration) || duration <= 0) return;
    const progress = { ...state.progress };
    // Treat >95% as finished: drop from "Continue watching".
    if (position / duration > 0.95 || position < 5) delete progress[id];
    else progress[id] = { position, duration, updatedAt: Date.now() };
    commit({ ...state, progress });
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) library.reload(); });
}

export function useLibrary(): LibraryState {
  return useSyncExternalStore(library.subscribe, library.get);
}
