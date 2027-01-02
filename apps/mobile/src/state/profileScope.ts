import { useSyncExternalStore } from 'react';
import { MAIN_PROFILE_ID, parental, useParental } from './parentalPin';

/**
 * Per-profile storage for what belongs to one viewer: favourites, viewing progress / "continue watching", watched
 * marks, recently watched channels (state/library.ts), the lists of titles (mediaLists.ts), programme reminders
 * (reminders.ts), Sports follows (sportsFollows.ts), the audio / subtitle track remembered per series
 * (playbackMemory.ts), the language version chosen per film / series (versionChoice.ts) and the subtitle found online chosen
 * per film / episode (onlineSubtitles.ts). Sources, channel
 * organisation, player settings, zapping times, channel health, language, parental settings and caches stay device-wide.
 *
 * Keys: the main profile keeps the key each store has always used (`nexus.library.v1`, …), so everything on the
 * device before profiles had their own data is the main profile's, untouched, with nothing to migrate. Every other
 * profile reads and writes a derived key, `${key}.p.${profileId}`; a new profile has none, so it starts empty, and
 * a child profile never sees the main profile's history, favourites or lists. When the stored profiles cannot be
 * read (parental fail-closed state) no profile is known: the stores show nothing and keep writes in memory only.
 *
 * Switching: each store re-reads lazily whenever the active profile is not the one its memory copy belongs to
 * (every read and every write checks first), so a write right after a switch — by any path — lands in the new
 * profile's key and never carries the previous profile's data along. `profileChanged()` (called by
 * state/profileSession.ts after a switch or a deletion) re-reads them all at once and notifies their hooks.
 */
export const PROFILE_KEY_SEP = '.p.';

/**
 * Every per-profile base key (the main profile's key). Listed here, not only registered by the stores, so deleting
 * a profile or pruning orphans also covers stores whose module has not been loaded yet.
 */
export const PROFILE_DATA_KEYS: readonly string[] = [
  'nexus.library.v1',
  'nexus.mediaLists.v1',
  'nexus.reminders.v1',
  'nexus.reminders.notified.v1',
  'nexus.sportsFollows.v1',
  'nexus.player.seriesTracks.v1',
  'nexus.vod.versionChoice.v1',
  'nexus.player.onlineSubtitles.v1',
];

/** The storage key of a profile's copy: the main profile keeps the original key. */
export function profileKey(base: string, profileId: string): string {
  return profileId === MAIN_PROFILE_ID ? base : `${base}${PROFILE_KEY_SEP}${profileId}`;
}

/** The active profile, or null when the stored profiles cannot be read (fail closed: no profile's data). */
export function activeProfileId(): string | null {
  const p = parental();
  return p.profilesUnreadable ? null : p.profile.id;
}

// Function-held registry (see state/backup.ts): stores register while modules that import each other in a cycle
// are still initialising, before a top-level `const` of this module would exist.
interface Registry { stores: Set<{ reload(): void }>; hooks: Set<() => void> }
function registry(): Registry {
  const g = globalThis as { __nexusProfileScope?: Registry };
  return (g.__nexusProfileScope ??= { stores: new Set(), hooks: new Set() });
}

/** Runs after a profile switch or deletion (memory-only state of the previous profile: last channel, …). */
export function onProfileChange(hook: () => void): () => void {
  registry().hooks.add(hook);
  return () => { registry().hooks.delete(hook); };
}

/** Re-reads every per-profile store for the active profile, notifies their hooks and runs `onProfileChange` hooks. */
export function profileChanged(): void {
  for (const s of [...registry().stores]) s.reload();
  for (const hook of [...registry().hooks]) {
    try { hook(); } catch (e) { console.warn('[nexus/profiles] a profile change hook failed', e); }
  }
}

function storageKeys(): string[] {
  const out: string[] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out.push(k); } } catch { /* storage unavailable */ }
  return out;
}

/** Deletes every per-profile key of a profile (its favourites, history, lists, reminders, follows, track memory). */
export function removeProfileData(profileId: string): void {
  for (const base of PROFILE_DATA_KEYS) {
    try { localStorage.removeItem(profileKey(base, profileId)); } catch { /* storage unavailable */ }
  }
}

/**
 * Deletes the derived keys of profiles that no longer exist (a profile deleted by any path). The main profile's
 * original keys are never touched here. No-op without a non-empty list of valid profiles. Returns how many went.
 */
export function pruneProfileData(validIds: Iterable<string>): number {
  const valid = new Set(validIds);
  if (!valid.size) return 0;
  let removed = 0;
  for (const k of storageKeys()) {
    const base = PROFILE_DATA_KEYS.find((b) => k.startsWith(`${b}${PROFILE_KEY_SEP}`));
    if (!base || valid.has(k.slice(base.length + PROFILE_KEY_SEP.length))) continue;
    try { localStorage.removeItem(k); removed++; } catch { /* storage unavailable */ }
  }
  return removed;
}

export interface ProfileStore<T> {
  /** The main profile's key (other profiles: `profileKey(key, id)`). */
  readonly key: string;
  /** The active profile's value (re-read when the active profile changed since the last read). */
  get(): T;
  /** Replaces the active profile's value: memory, its key and the listeners (memory only while profiles are unreadable). */
  set(next: T): void;
  /** Re-reads the active profile's value from storage and notifies. */
  reload(): void;
  /** A profile's value (the memory copy when it is the profile in memory, otherwise from storage). */
  readFor(profileId: string): T;
  /** Stores a profile's value; when it is the profile in memory, the memory copy and listeners follow. */
  writeFor(profileId: string, next: T): void;
  subscribe(listener: () => void): () => void;
  /** The storage key the memory copy belongs to (null while profiles are unreadable). */
  activeKey(): string | null;
  /** The profile the memory copy belongs to (null while profiles are unreadable). */
  owner(): string | null;
}

export interface ProfileStoreOptions<T> {
  key: string;
  /** Normalises a stored value (damaged / older shapes) into the current schema. */
  parse(raw: unknown): T;
  empty(): T;
  /** After the value of the profile in memory changed by a write (profileId null: profiles unreadable, memory only). */
  onWrite?(next: T, profileId: string | null): void;
}

export function createProfileStore<T>(o: ProfileStoreOptions<T>): ProfileStore<T> {
  let loaded = false;
  let owner: string | null = null;
  let state: T = o.empty();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const readKey = (k: string): T => {
    try { const raw = localStorage.getItem(k); return raw ? o.parse(JSON.parse(raw)) : o.empty(); } catch { return o.empty(); }
  };
  const persist = (k: string, v: T) => {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full / unavailable: kept in memory */ }
  };
  const sync = () => {
    const id = activeProfileId();
    if (loaded && id === owner) return;
    owner = id;
    state = id === null ? o.empty() : readKey(profileKey(o.key, id));
    loaded = true;
  };
  const store: ProfileStore<T> = {
    key: o.key,
    get() { sync(); return state; },
    set(next) {
      sync();
      state = next;
      if (owner !== null) persist(profileKey(o.key, owner), next);
      o.onWrite?.(next, owner);
      emit();
    },
    reload() { loaded = false; sync(); emit(); },
    readFor(id) { return loaded && id === owner ? state : readKey(profileKey(o.key, id)); },
    writeFor(id, next) {
      persist(profileKey(o.key, id), next);
      if (loaded && id === owner) { state = next; o.onWrite?.(next, owner); emit(); }
    },
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    activeKey() { sync(); return owner === null ? null : profileKey(o.key, owner); },
    owner() { sync(); return owner; },
  };
  registry().stores.add(store);
  if (typeof window !== 'undefined') {
    // Another tab changed this profile's copy.
    window.addEventListener('storage', (e) => { if (e.key !== null && e.key === store.activeKey()) store.reload(); });
  }
  return store;
}

/**
 * A store's value in React. Also re-renders on any parental change, so a profile switch made by any path shows the
 * new profile's data at once (the store re-reads on that render).
 */
export function useProfileStore<T>(store: ProfileStore<T>): T {
  useParental();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
