import { useSyncExternalStore } from 'react';
import { isIncognito } from './incognito';
import { parental } from './parentalPin';

/**
 * Recent searches of the search screen (Module 7), kept on this device per viewer profile: profile A's searches are
 * never shown in profile B, "clear" clears the active profile's only, and a deleted profile's searches go with it.
 * Most recent first, at most RECENT_MAX per profile, duplicates (case / accent-insensitive) folded into the newest.
 * Never written while incognito (state/incognito.ts) and never part of a backup.
 */
export const RECENT_SEARCHES_KEY = 'nexus.search.recent.v1';
export const RECENT_MAX = 10;
const MAX_LEN = 60;

type Store = Record<string, string[]>;

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

function read(): Store {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const o: unknown = raw ? JSON.parse(raw) : {};
    const byProfile = o && typeof o === 'object' && 'byProfile' in o ? (o as { byProfile: unknown }).byProfile : undefined;
    if (!byProfile || typeof byProfile !== 'object' || Array.isArray(byProfile)) return {};
    const out: Store = {};
    for (const [id, list] of Object.entries(byProfile as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const clean = list.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.slice(0, MAX_LEN)).slice(0, RECENT_MAX);
      if (clean.length) out[id.slice(0, 64)] = clean;
    }
    return out;
  } catch { return {}; }
}

let state: Store = read();
const listeners = new Set<() => void>();

function write(next: Store): void {
  state = next;
  try {
    if (Object.keys(next).length) localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify({ version: 1, byProfile: next }));
    else localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch { /* storage unavailable: memory only */ }
  listeners.forEach((l) => l());
}

/** Profiles that exist (undefined when the stored profiles cannot be read: then nothing is pruned). */
function knownProfiles(): Set<string> | undefined {
  const p = parental();
  return p.profilesUnreadable || !p.profiles.length ? undefined : new Set(p.profiles.map((x) => x.id));
}

const EMPTY: readonly string[] = [];

/** The recent searches of a profile, most recent first (none for a profile that no longer exists). */
export function recentSearches(profileId: string): readonly string[] {
  const known = knownProfiles();
  if (known && !known.has(profileId)) return EMPTY;
  return state[profileId] ?? EMPTY;
}

/**
 * Remembers a search the viewer acted on (opened a result, pressed Search). Ignored while incognito, for
 * queries under 2 characters, and for a profile that does not exist.
 */
export function addRecentSearch(profileId: string, query: string): void {
  if (isIncognito()) return;
  const q = query.replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
  if (fold(q).length < 2) return;
  const known = knownProfiles();
  if (known && !known.has(profileId)) return;
  const key = fold(q);
  const list = [q, ...(state[profileId] ?? []).filter((x) => fold(x) !== key)].slice(0, RECENT_MAX);
  write(prune({ ...state, [profileId]: list }, known));
}

/** Removes one recent search of a profile. */
export function removeRecentSearch(profileId: string, query: string): void {
  const list = state[profileId];
  if (!list) return;
  const key = fold(query);
  const next = { ...state, [profileId]: list.filter((x) => fold(x) !== key) };
  if (!next[profileId]!.length) delete next[profileId];
  write(next);
}

/** "Clear recent searches": the given profile's only; other profiles keep theirs. */
export function clearRecentSearches(profileId: string): void {
  if (!(profileId in state)) return;
  const next = { ...state };
  delete next[profileId];
  write(next);
}

/** Forgets the searches of profiles that no longer exist (a deleted profile). No-op when profiles cannot be read. */
export function pruneRecentSearches(validIds?: Iterable<string>): void {
  const known = validIds ? new Set(validIds) : knownProfiles();
  if (!known || !known.size) return;
  const next = prune(state, known);
  if (next !== state) write(next);
}

function prune(s: Store, known: Set<string> | undefined): Store {
  if (!known) return s;
  const stale = Object.keys(s).filter((id) => !known.has(id));
  if (!stale.length) return s;
  const next = { ...s };
  for (const id of stale) delete next[id];
  return next;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** The active profile's recent searches; re-renders when they change. */
export function useRecentSearches(profileId: string): readonly string[] {
  return useSyncExternalStore(subscribe, () => recentSearches(profileId), () => recentSearches(profileId));
}

/** Tests / other tabs: re-reads storage. */
export function reloadRecentSearches(): void { state = read(); listeners.forEach((l) => l()); }
