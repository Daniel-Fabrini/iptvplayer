import { useSyncExternalStore } from 'react';
import { followFrom, reconcile, sanitizeReminders, statusGroup, type FollowedMatch, type MatchNotice, type MatchStatus, type ReminderMinutes, type SportsMatch } from '@nexus/core';

/**
 * Followed matches, favourite teams and competitions, manual channel links (nexus.matchday.v1).
 * Validated on every read; part of backups.
 */
export interface NamedRef { id: string; name: string }

export interface MatchdayData {
  follows: Record<string, FollowedMatch>;
  teams: Record<string, NamedRef>;
  competitions: Record<string, NamedRef>;
  /** Match id → channel keys the viewer linked by hand. */
  links: Record<string, string[]>;
}

export const MATCHDAY_KEY = 'nexus.matchday.v1';
const EMPTY: MatchdayData = { follows: {}, teams: {}, competitions: {}, links: {} };
const MAX_FOLLOWS = 500;
const MAX_REFS = 500;
const MAX_LINKS = 20;
const STATUSES: readonly MatchStatus[] = ['scheduled', 'delayed', 'live', 'halftime', 'extra_time', 'penalties', 'finished', 'awarded', 'postponed', 'cancelled', 'suspended'];
const ID = /^[\w:.-]{1,64}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function sanitizeFollow(v: unknown): FollowedMatch | undefined {
  if (!isObj(v) || typeof v.id !== 'string' || !ID.test(v.id) || !finite(v.start)) return undefined;
  return {
    id: v.id, reminders: sanitizeReminders(v.reminders), start: v.start as number,
    status: STATUSES.includes(v.status as MatchStatus) ? (v.status as MatchStatus) : 'scheduled',
    home: text(v.home), away: text(v.away), competition: text(v.competition),
    followedAt: finite(v.followedAt) ? (v.followedAt as number) : 0,
  };
}

function refs(v: unknown): Record<string, NamedRef> {
  const out: Record<string, NamedRef> = {};
  if (!isObj(v)) return out;
  for (const [k, r] of Object.entries(v)) {
    if (Object.keys(out).length >= MAX_REFS) break;
    if (ID.test(k) && isObj(r)) out[k] = { id: k, name: text(r.name) };
  }
  return out;
}

export function sanitizeMatchdayData(v: unknown): MatchdayData {
  const o = isObj(v) ? v : {};
  const follows: Record<string, FollowedMatch> = {};
  for (const f of Object.values(isObj(o.follows) ? o.follows : {})) {
    const s = sanitizeFollow(f);
    if (s && Object.keys(follows).length < MAX_FOLLOWS) follows[s.id] = s;
  }
  const links: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(isObj(o.links) ? o.links : {})) {
    if (!ID.test(k) || !Array.isArray(list)) continue;
    const keys = [...new Set(list.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 2048))].slice(0, MAX_LINKS);
    if (keys.length) links[k] = keys;
  }
  return { follows, teams: refs(o.teams), competitions: refs(o.competitions), links };
}

function read(): MatchdayData {
  try { const raw = localStorage.getItem(MATCHDAY_KEY); return raw ? sanitizeMatchdayData(JSON.parse(raw)) : EMPTY; } catch { return EMPTY; }
}

let state = read();
const listeners = new Set<() => void>();
function commit(next: MatchdayData) {
  state = next;
  try { localStorage.setItem(MATCHDAY_KEY, JSON.stringify(next)); } catch { /* keep in memory */ }
  listeners.forEach((l) => l());
}

const without = <T,>(rec: Record<string, T>, key: string) => { const n = { ...rec }; delete n[key]; return n; };

export const matchdayStore = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  reload() { state = read(); listeners.forEach((l) => l()); },
  /** Replaces everything (validated): backup restore. */
  replace(v: unknown) { commit(sanitizeMatchdayData(v)); },
  isFollowed: (id: string) => id in state.follows,
  /** Follows (or updates the reminders of) a match. An empty list = followed without notifications. */
  follow(m: SportsMatch, reminders: readonly ReminderMinutes[], now = Date.now()) {
    const prev = state.follows[m.id];
    const f = followFrom(m, reminders, prev?.followedAt ?? now);
    commit({ ...state, follows: { ...state.follows, [m.id]: f } });
  },
  setReminders(id: string, reminders: readonly ReminderMinutes[]) {
    const f = state.follows[id];
    if (f) commit({ ...state, follows: { ...state.follows, [id]: { ...f, reminders: sanitizeReminders(reminders) } } });
  },
  unfollow(id: string) { if (id in state.follows) commit({ ...state, follows: without(state.follows, id) }); },
  toggleTeam(ref: NamedRef) {
    if (!ID.test(ref.id)) return;
    commit({ ...state, teams: ref.id in state.teams ? without(state.teams, ref.id) : { ...state.teams, [ref.id]: { id: ref.id, name: text(ref.name) } } });
  },
  toggleCompetition(ref: NamedRef) {
    if (!ID.test(ref.id)) return;
    commit({ ...state, competitions: ref.id in state.competitions ? without(state.competitions, ref.id) : { ...state.competitions, [ref.id]: { id: ref.id, name: text(ref.name) } } });
  },
  addLink(matchId: string, channelKey: string) {
    const cur = state.links[matchId] ?? [];
    if (cur.includes(channelKey) || cur.length >= MAX_LINKS || !ID.test(matchId)) return;
    commit({ ...state, links: { ...state.links, [matchId]: [...cur, channelKey] } });
  },
  removeLink(matchId: string, channelKey: string) {
    const next = (state.links[matchId] ?? []).filter((k) => k !== channelKey);
    commit({ ...state, links: next.length ? { ...state.links, [matchId]: next } : without(state.links, matchId) });
  },
  /**
   * Applies fresh data to the followed matches it covers. Returns the notices it implies and whether
   * any follow changed (start time or status), so the caller can reschedule reminders.
   */
  reconcileWith(matches: readonly SportsMatch[], now = Date.now()): { notices: MatchNotice[]; changed: boolean } {
    const notices: MatchNotice[] = [];
    let changed = false;
    const follows = { ...state.follows };
    for (const m of matches) {
      const f = follows[m.id];
      if (!f) continue;
      const r = reconcile(f, m, now);
      notices.push(...r.notices);
      if (r.follow.start !== f.start || r.follow.status !== f.status || r.follow.home !== f.home || r.follow.away !== f.away || r.follow.competition !== f.competition) {
        follows[m.id] = r.follow;
        changed = true;
      }
    }
    if (changed) commit({ ...state, follows });
    return { notices, changed };
  },
  /** Followed matches that may still need reminders (upcoming). */
  upcomingFollows: () => Object.values(state.follows).filter((f) => statusGroup(f.status) === 'upcoming'),
};

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === MATCHDAY_KEY) matchdayStore.reload(); });

export function useMatchdayData(): MatchdayData {
  return useSyncExternalStore(matchdayStore.subscribe, matchdayStore.get, matchdayStore.get);
}
