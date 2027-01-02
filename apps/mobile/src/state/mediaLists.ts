import { registerProfileSection } from './backup';
import { createProfileStore, useProfileStore } from './profileScope';

/**
 * The viewer's own lists of titles ("As minhas listas"): named lists of movie / series ids, kept on this device
 * (localStorage, `nexus.mediaLists.v1`), like favourites in the library. Generic over media ids, so Movies and
 * Series share them. Lists only hold ids: a title the provider no longer lists is simply not shown, and nothing
 * here ever deletes a title.
 *
 * Schema v1: `{ version: 1, lists: [{ id, name, items, createdAt, updatedAt }] }`, lists in creation order,
 * items newest first. Damaged or hand-edited records are normalised on read (invalid entries dropped).
 *
 * Per viewer profile (state/profileScope.ts): the main profile keeps `nexus.mediaLists.v1`, other profiles
 * `nexus.mediaLists.v1.p.<profileId>`; a new profile has no lists.
 */
export const MEDIA_LISTS_KEY = 'nexus.mediaLists.v1';
export const MAX_LISTS = 100;
export const MAX_LIST_ITEMS = 5000;
export const MAX_LIST_NAME = 60;

export interface MediaList {
  id: string;
  name: string;
  /** Media ids, the most recently added first. */
  items: string[];
  createdAt: number;
  updatedAt: number;
}

export interface MediaListsState {
  version: 1;
  lists: MediaList[];
}

const empty = (): MediaListsState => ({ version: 1, lists: [] });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A list name as stored: trimmed, inner whitespace collapsed, at most MAX_LIST_NAME characters. */
export const cleanListName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, MAX_LIST_NAME);

/** Normalises any stored shape into the current schema (unknown versions keep what still reads as a list). */
export function sanitizeMediaLists(raw: unknown): MediaListsState {
  const out = empty();
  if (!isObj(raw) || !Array.isArray(raw.lists)) return out;
  const seen = new Set<string>();
  for (const l of raw.lists.slice(0, MAX_LISTS)) {
    if (!isObj(l) || typeof l.id !== 'string' || !l.id || l.id.length > 64 || seen.has(l.id) || typeof l.name !== 'string') continue;
    const name = cleanListName(l.name);
    if (!name) continue;
    seen.add(l.id);
    const items = Array.isArray(l.items) ? [...new Set(l.items.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 2048))].slice(0, MAX_LIST_ITEMS) : [];
    const createdAt = finite(l.createdAt) ? l.createdAt : 0;
    out.lists.push({ id: l.id, name, items, createdAt, updatedAt: finite(l.updatedAt) ? l.updatedAt : createdAt });
  }
  return out;
}

const store = createProfileStore<MediaListsState>({ key: MEDIA_LISTS_KEY, parse: sanitizeMediaLists, empty });
const commit = (next: MediaListsState) => store.set(next);

const newId = () => `l_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;

function patch(id: string, fn: (l: MediaList) => MediaList) {
  const state = store.get();
  if (!state.lists.some((l) => l.id === id)) return;
  commit({ ...state, lists: state.lists.map((l) => (l.id === id ? fn(l) : l)) });
}

export const mediaLists = {
  /** The active profile's lists. */
  get: (): MediaListsState => store.get(),
  subscribe: store.subscribe,
  /** Re-reads storage (tests, other tabs, a restored backup). */
  reload() { store.reload(); },
  /**
   * Creates a list (optionally holding a first title) and returns its id; undefined when the name is empty or
   * the maximum number of lists is reached. Names may repeat (the viewer's choice), ids never do.
   */
  create(name: string, firstItem?: string): string | undefined {
    const n = cleanListName(name);
    const state = store.get();
    if (!n || state.lists.length >= MAX_LISTS) return undefined;
    const now = Date.now();
    const id = newId();
    commit({ ...state, lists: [...state.lists, { id, name: n, items: firstItem ? [firstItem] : [], createdAt: now, updatedAt: now }] });
    return id;
  },
  rename(id: string, name: string) {
    const n = cleanListName(name);
    if (n) patch(id, (l) => ({ ...l, name: n, updatedAt: Date.now() }));
  },
  /** Deletes a list (the UI confirms first). The titles themselves are untouched. */
  remove(id: string) { const state = store.get(); commit({ ...state, lists: state.lists.filter((l) => l.id !== id) }); },
  /** Puts a deleted list back (undo). */
  restore(list: MediaList, index?: number) {
    const state = store.get();
    if (state.lists.some((l) => l.id === list.id)) return;
    const lists = [...state.lists];
    lists.splice(index === undefined ? lists.length : Math.max(0, Math.min(lists.length, index)), 0, list);
    commit({ ...state, lists });
  },
  add(id: string, item: string) {
    patch(id, (l) => (l.items.includes(item) ? l : { ...l, items: [item, ...l.items].slice(0, MAX_LIST_ITEMS), updatedAt: Date.now() }));
  },
  removeItem(id: string, item: string) {
    patch(id, (l) => (l.items.includes(item) ? { ...l, items: l.items.filter((x) => x !== item), updatedAt: Date.now() } : l));
  },
  toggle(id: string, item: string) {
    const l = store.get().lists.find((x) => x.id === id);
    if (!l) return;
    if (l.items.includes(item)) mediaLists.removeItem(id, item); else mediaLists.add(id, item);
  },
  /** Ids of the lists that hold `item`. */
  listsWith(item: string): string[] { return store.get().lists.filter((l) => l.items.includes(item)).map((l) => l.id); },
};

/** The active profile's lists; re-renders on changes and on a profile switch. */
export function useMediaLists(): MediaListsState {
  return useProfileStore(store);
}

/**
 * Backup / restore, per profile (this part: the main profile's; others in `profileData`): merge keeps the lists
 * already on the device and adds the backup's (same id: items merged).
 */
registerProfileSection({
  id: 'lists', order: 55,
  export: (profileId) => store.readFor(profileId),
  summarize: (d) => ({ counts: { lists: sanitizeMediaLists(d).lists.length } }),
  import: (profileId, d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    const incoming = sanitizeMediaLists(d).lists;
    let lists: MediaList[];
    if (ctx.mode === 'replace') lists = incoming;
    else {
      lists = store.readFor(profileId).lists.map((l) => {
        const other = incoming.find((x) => x.id === l.id);
        return other ? { ...l, items: [...new Set([...l.items, ...other.items])].slice(0, MAX_LIST_ITEMS), updatedAt: Math.max(l.updatedAt, other.updatedAt) } : l;
      });
      for (const l of incoming) if (!lists.some((x) => x.id === l.id)) lists.push(l);
      lists = lists.slice(0, MAX_LISTS);
    }
    store.writeFor(profileId, { version: 1, lists });
  },
});
