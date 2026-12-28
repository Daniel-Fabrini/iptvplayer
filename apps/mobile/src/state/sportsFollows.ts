import { useSyncExternalStore } from 'react';
import { registerBackupPart } from './backup';
import { followKeyOf, type FollowIndex, type FollowKind } from '../screens/sports/sportsModel';

/**
 * What the viewer follows in Sports ("Os meus favoritos", Module 6): teams, competitions and athletes, by the name
 * the guide gave them, kept on this device (localStorage, `nexus.sportsFollows.v1`) like favourites and lists, and
 * included in backups. Matching uses normalised keys (accents, case and club words such as FC / SC / CF / SAD
 * ignored; a competition also covers its sponsored / longer names), so "FC Porto" and "Porto" are the same team.
 *
 * Schema v1: `{ version: 1, items: [{ kind, name, key, addedAt }] }`, most recent first. Damaged records are normalised
 * on read (invalid entries dropped, keys recomputed).
 */
export const SPORTS_FOLLOWS_KEY = 'nexus.sportsFollows.v1';
export const MAX_FOLLOWS = 300;
const KINDS: readonly FollowKind[] = ['team', 'competition', 'athlete'];

export interface Follow { kind: FollowKind; name: string; key: string; addedAt: number }
export interface SportsFollowsState { version: 1; items: Follow[] }

const empty = (): SportsFollowsState => ({ version: 1, items: [] });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Normalises any stored shape into the current schema (unknown versions keep what still reads as a follow). */
export function sanitizeFollows(raw: unknown): SportsFollowsState {
  const out = empty();
  if (!isObj(raw) || !Array.isArray(raw.items)) return out;
  const seen = new Set<string>();
  for (const f of raw.items) {
    if (!isObj(f) || !KINDS.includes(f.kind as FollowKind) || typeof f.name !== 'string') continue;
    const name = f.name.replace(/\s+/g, ' ').trim().slice(0, 80);
    const kind = f.kind as FollowKind;
    const key = followKeyOf(kind, name);
    if (!name || !key || seen.has(`${kind}:${key}`)) continue;
    seen.add(`${kind}:${key}`);
    out.items.push({ kind, name, key, addedAt: typeof f.addedAt === 'number' && Number.isFinite(f.addedAt) ? f.addedAt : 0 });
    if (out.items.length >= MAX_FOLLOWS) break;
  }
  return out;
}

function read(): SportsFollowsState {
  try {
    const raw = localStorage.getItem(SPORTS_FOLLOWS_KEY);
    return raw ? sanitizeFollows(JSON.parse(raw)) : empty();
  } catch {
    return empty();
  }
}

let state: SportsFollowsState = read();
const listeners = new Set<() => void>();

function commit(next: SportsFollowsState) {
  state = next;
  try { localStorage.setItem(SPORTS_FOLLOWS_KEY, JSON.stringify(next)); } catch { /* storage full / unavailable: kept in memory */ }
  listeners.forEach((l) => l());
}

export const sportsFollows = {
  get: (): SportsFollowsState => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Re-reads storage (tests, other tabs, a restored backup). */
  reload() { state = read(); listeners.forEach((l) => l()); },
  isFollowed(kind: FollowKind, name: string): boolean {
    const key = followKeyOf(kind, name);
    return state.items.some((f) => f.kind === kind && f.key === key);
  },
  follow(kind: FollowKind, name: string, now = Date.now()) {
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    const key = followKeyOf(kind, clean);
    if (!clean || !key || state.items.some((f) => f.kind === kind && f.key === key)) return;
    commit({ ...state, items: [{ kind, name: clean, key, addedAt: now }, ...state.items].slice(0, MAX_FOLLOWS) });
  },
  unfollow(kind: FollowKind, name: string) {
    const key = followKeyOf(kind, name);
    if (!state.items.some((f) => f.kind === kind && f.key === key)) return;
    commit({ ...state, items: state.items.filter((f) => !(f.kind === kind && f.key === key)) });
  },
  /** Follows or unfollows; returns the new state (true: followed). */
  toggle(kind: FollowKind, name: string): boolean {
    if (sportsFollows.isFollowed(kind, name)) { sportsFollows.unfollow(kind, name); return false; }
    sportsFollows.follow(kind, name);
    return true;
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === SPORTS_FOLLOWS_KEY) sportsFollows.reload(); });
}

export function useSportsFollows(): SportsFollowsState {
  return useSyncExternalStore(sportsFollows.subscribe, sportsFollows.get);
}

/** The follows as a matching index (teams and athletes by key, competitions by their words). */
export function followIndex(s: SportsFollowsState): FollowIndex {
  return {
    teams: new Set(s.items.filter((f) => f.kind !== 'competition').map((f) => f.key)),
    competitions: s.items.filter((f) => f.kind === 'competition').map((f) => f.key),
  };
}

/** Backup / restore: merge keeps what the device follows and adds the backup's; replace takes the backup's list. */
registerBackupPart({
  id: 'sports', order: 57,
  export: () => sportsFollows.get(),
  summarize: (d) => ({ counts: { follows: sanitizeFollows(d).items.length } }),
  import: (d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    const incoming = sanitizeFollows(d).items;
    if (ctx.mode === 'replace') { commit({ version: 1, items: incoming }); return; }
    const items = [...state.items];
    for (const f of incoming) if (!items.some((x) => x.kind === f.kind && x.key === f.key)) items.push(f);
    commit({ version: 1, items: items.slice(0, MAX_FOLLOWS) });
  },
});
