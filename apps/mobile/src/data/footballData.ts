import { useEffect, useSyncExternalStore } from 'react';
import {
  FD_COMPETITION_CODES, buildFdTeamIndex, fdDateRange, parseFdMatches, parseFdScorers, parseFdStandings, parseFdTeams,
  type FdMatch, type FdScorers, type FdStandings, type FdTeam, type FdTeamIndex,
} from '@nexus/core';
import { footballDataAvailable, requestFootballData, type FootballDataAnswer, type FootballDataError } from '../native/footballData';

/**
 * Official football data for the Sports hub (football-data.org, free plan, through the Android shell: see
 * native/footballData.ts). Only ENRICHMENT of the events built from the viewer's own guide — kick-off, score, state,
 * competition, crests — plus each covered competition's table and top scorers. Nothing personal is sent: the period
 * asked for (yesterday to a week ahead), a competition code, nothing else; the provider sees the request's IP.
 *
 * Requests (all queued here, one at a time, at least MIN_GAP_MS apart — under the plan's 10 a minute — and none while
 * the API says the minute's requests are used up or after a 429 until its reset):
 *  - fixtures: ONE request for the 9 days, at most every 10 min while Sports (or Home's sports rail) is open, every 2 min
 *    only while a matched game is on now and the Sports screen or an event page is open;
 *  - the covered competitions' teams (a crest index), each at most once a week, one every TEAMS_GAP_MS in the background,
 *    first asked TEAMS_DELAY_MS after Sports opened — never at start-up;
 *  - a competition's standings (kept 30 min) and top scorers (kept 6 h), when its page opens.
 * Everything is kept in localStorage with its time (a few tens of KB), so the hub shows the last known data at once
 * (offline too) and never waits for a request: enrichment arrives after. Without the shell's key nothing happens at all.
 */

export const MATCHES_EVERY_MS = 10 * 60_000;
export const MATCHES_LIVE_EVERY_MS = 2 * 60_000;
export const STANDINGS_TTL = 30 * 60_000;
export const SCORERS_TTL = 6 * 3600_000;
export const TEAMS_TTL = 7 * 24 * 3600_000;
/** Fixtures older than this are not used at all (kick-offs move, states go stale). */
export const MATCHES_MAX_AGE = 3 * 24 * 3600_000;
export const MIN_GAP_MS = 7_000;
export const TEAMS_GAP_MS = 12_000;
export const TEAMS_DELAY_MS = 20_000;

/** How long a resource is not asked again after a failure (a 429 is handled by the queue's pause). */
export function retryAfter(error: FootballDataError): number {
  switch (error) {
    case 'forbidden': case 'not-found': case 'bad-request': case 'auth': case 'refused': return 24 * 3600_000;
    case 'server': return 5 * 60_000;
    default: return 2 * 60_000;
  }
}

/** Whether the fixtures are due: never fetched, another period (a new day), or older than the interval. */
export function matchesDue(m: { at: number; range: string } | undefined, now: number, live: boolean): boolean {
  if (!m) return true;
  const r = fdDateRange(now);
  if (m.range !== `${r.dateFrom}/${r.dateTo}`) return true;
  return now - m.at >= (live ? MATCHES_LIVE_EVERY_MS : MATCHES_EVERY_MS);
}

export interface Stamp<T> { at: number; data: T }
export interface FdSnapshot {
  available: boolean;
  matches?: Stamp<FdMatch[]> & { range: string };
  teams: Readonly<Record<string, Stamp<FdTeam[]>>>;
  standings: Readonly<Record<string, Stamp<FdStandings>>>;
  scorers: Readonly<Record<string, Stamp<FdScorers>>>;
  /** The last failure of a resource ("matches", "standings:PPL"…) since its last success. */
  errors: Readonly<Record<string, { at: number; error: FootballDataError }>>;
  /** Resources being fetched or queued. */
  loading: readonly string[];
}

const KEYS = { matches: 'nexus.fd.matches.v1', teams: 'nexus.fd.teams.v1', standings: 'nexus.fd.standings.v1', scorers: 'nexus.fd.scorers.v1' } as const;
const read = <T,>(key: string): T | undefined => {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) as T : undefined; } catch { return undefined; }
};
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* full or unavailable: memory only */ } };

let clock = () => Date.now();
let availableOverride: boolean | undefined;
let state: FdSnapshot | undefined;
const listeners = new Set<() => void>();

function load(): FdSnapshot {
  const available = availableOverride ?? footballDataAvailable();
  if (!available) return { available, teams: {}, standings: {}, scorers: {}, errors: {}, loading: [] };
  const now = clock();
  const m = read<FdSnapshot['matches']>(KEYS.matches);
  return {
    available,
    ...(m && Array.isArray(m.data) && now - m.at < MATCHES_MAX_AGE ? { matches: m } : {}),
    teams: read(KEYS.teams) ?? {}, standings: read(KEYS.standings) ?? {}, scorers: read(KEYS.scorers) ?? {}, errors: {}, loading: [],
  };
}
const get = (): FdSnapshot => (state ??= load());
function set(patch: Partial<FdSnapshot>): void {
  state = { ...get(), ...patch };
  listeners.forEach((l) => l());
}

export const fdSnapshot = get;
export function subscribeFd(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
/** The football data known now (re-renders when it changes). */
export function useFootballData(): FdSnapshot { return useSyncExternalStore(subscribeFd, get, get); }

let indexOf: { teams: FdSnapshot['teams']; index: FdTeamIndex } | undefined;
/** The covered leagues' crest index, from the teams known (undefined without any). */
export function fdTeamIndex(s: FdSnapshot = get()): FdTeamIndex | undefined {
  if (!s.available || !Object.keys(s.teams).length) return undefined;
  if (indexOf?.teams !== s.teams) indexOf = { teams: s.teams, index: buildFdTeamIndex(Object.fromEntries(Object.entries(s.teams).map(([k, v]) => [k, v.data]))) };
  return indexOf.index;
}

// ---------------------------------------------------------------- the queue

interface Job { key: string; path: string; query: Record<string, string>; priority: number; done: (a: FootballDataAnswer) => void }
const queue: Job[] = [];
let running = false;
let lastStart = -Infinity;
let pausedUntil = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

let runningKey = '';
const markLoading = () => set({ loading: [...new Set([...queue.map((j) => j.key), ...(running ? [runningKey] : [])])] });

function pump(): void {
  if (running || !queue.length) return;
  const wait = Math.max(lastStart + MIN_GAP_MS, pausedUntil) - clock();
  if (wait > 0) { if (!timer) timer = setTimeout(() => { timer = undefined; pump(); }, wait); return; }
  queue.sort((a, b) => a.priority - b.priority);
  const job = queue.shift()!;
  running = true; runningKey = job.key; lastStart = clock();
  markLoading();
  void requestFootballData(job.path, job.query).then((a) => {
    const now = clock();
    if (!a.ok && a.error === 'rate') pausedUntil = Math.max(pausedUntil, now + Math.max(10, a.reset ?? 60) * 1000);
    else if (a.available !== undefined && a.available <= 1) pausedUntil = Math.max(pausedUntil, now + Math.max(1, a.reset ?? 60) * 1000);
    running = false; runningKey = '';
    job.done(a);
    markLoading();
    pump();
  });
}

/** Queues a request (the same resource once); lower priority numbers go first. */
function enqueue(key: string, path: string, query: Record<string, string>, priority: number, onAnswer: (a: FootballDataAnswer) => void): void {
  if (!get().available || runningKey === key) return;
  const queued = queue.find((j) => j.key === key);
  if (queued) { queued.priority = Math.min(queued.priority, priority); return; }
  queue.push({ key, path, query, priority, done: onAnswer });
  markLoading();
  pump();
}

function failed(key: string, error: FootballDataError): void {
  set({ errors: { ...get().errors, [key]: { at: clock(), error } } });
}
function succeeded(key: string, patch: Partial<FdSnapshot>): void {
  const { [key]: _gone, ...errors } = get().errors;
  set({ ...patch, errors });
}
const blocked = (key: string) => { const e = get().errors[key]; return !!e && clock() - e.at < retryAfter(e.error); };

// ---------------------------------------------------------------- resources

/** Asks for the fixtures when due (`live`: a matched game is on now and Sports is in front). `force` skips the interval. */
export function refreshMatches(opts: { live?: boolean; force?: boolean } = {}): void {
  const s = get();
  if (!s.available || (!opts.force && (!matchesDue(s.matches, clock(), !!opts.live) || blocked('matches')))) return;
  const r = fdDateRange(clock());
  enqueue('matches', '/matches', { dateFrom: r.dateFrom, dateTo: r.dateTo }, 1, (a) => {
    if (!a.ok) { failed('matches', a.error); return; }
    const matches = { at: clock(), range: `${r.dateFrom}/${r.dateTo}`, data: parseFdMatches(a.body) };
    write(KEYS.matches, matches);
    succeeded('matches', { matches });
  });
}

/** The competitions whose teams are missing or older than a week (and not failing lately). */
export function teamsDue(s: FdSnapshot = get(), now = clock()): string[] {
  return FD_COMPETITION_CODES.filter((c) => { const t = s.teams[c]; return (!t || now - t.at >= TEAMS_TTL) && !blocked(`teams:${c}`); });
}

let teamsTimer: ReturnType<typeof setTimeout> | undefined;
/** Fetches the crest index in the background: one due competition every TEAMS_GAP_MS, after `delay`. */
export function ensureTeams(delay = TEAMS_DELAY_MS): void {
  if (!get().available || teamsTimer || !teamsDue().length) return;
  teamsTimer = setTimeout(function next() {
    teamsTimer = undefined;
    const code = teamsDue()[0];
    if (!code) return;
    enqueue(`teams:${code}`, `/competitions/${code}/teams`, {}, 2, (a) => {
      if (!a.ok) failed(`teams:${code}`, a.error);
      else {
        const teams = { ...get().teams, [code]: { at: clock(), data: parseFdTeams(a.body).teams } };
        write(KEYS.teams, teams);
        succeeded(`teams:${code}`, { teams });
      }
      if (teamsDue().length && !teamsStopped) teamsTimer = setTimeout(next, TEAMS_GAP_MS);
    });
  }, delay);
}
let teamsStopped = false;
/** Stops the background crest index (Sports closed); it resumes, where it was, the next time. */
export function pauseTeams(): void { if (teamsTimer) { clearTimeout(teamsTimer); teamsTimer = undefined; } }

/** A competition's standings / scorers when missing or older than their TTL (`force`: now, e.g. "Retry"). */
export function ensureCompetition(code: string, what: 'standings' | 'scorers', force = false): void {
  const s = get();
  if (!s.available || !FD_COMPETITION_CODES.includes(code)) return;
  const key = `${what}:${code}`;
  const have = what === 'standings' ? s.standings[code] : s.scorers[code];
  if (!force && ((have && clock() - have.at < (what === 'standings' ? STANDINGS_TTL : SCORERS_TTL)) || blocked(key))) return;
  enqueue(key, `/competitions/${code}/${what}`, what === 'scorers' ? { limit: '30' } : {}, 0, (a) => {
    if (!a.ok) { failed(key, a.error); return; }
    if (what === 'standings') {
      const data = parseFdStandings(a.body);
      if (!data) { failed(key, 'server'); return; }
      const standings = { ...get().standings, [code]: { at: clock(), data } };
      write(KEYS.standings, standings);
      succeeded(key, { standings });
    } else {
      const data = parseFdScorers(a.body);
      if (!data) { failed(key, 'server'); return; }
      const scorers = { ...get().scorers, [code]: { at: clock(), data } };
      write(KEYS.scorers, scorers);
      succeeded(key, { scorers });
    }
  });
}

// ---------------------------------------------------------------- hooks

/**
 * Keeps the fixtures fresh while `active` (Sports, an event page, Home's sports rail): checked every 30 s against the
 * interval — 2 min only when `live` (a matched game on now) and `focused` (the Sports screen or an event page), else 10
 * min. A hidden page asks nothing. `focused` also starts the background crest index after a while.
 */
export function useFootballDataRefresh(active: boolean, { live = false, focused = false }: { live?: boolean; focused?: boolean } = {}): void {
  useEffect(() => {
    if (!active || !get().available) return;
    const tick = () => { if (typeof document === 'undefined' || !document.hidden) refreshMatches({ live: live && focused }); };
    tick();
    const id = setInterval(tick, 30_000);
    if (focused) { teamsStopped = false; ensureTeams(); }
    return () => { clearInterval(id); if (focused) { teamsStopped = true; pauseTeams(); } };
  }, [active, live, focused]);
}

/** A competition's standings and scorers: the cached ones at once, refreshed when stale, while its page is open. */
export function useCompetitionData(code: string | undefined): FdSnapshot {
  const s = useFootballData();
  useEffect(() => {
    if (!code) return;
    ensureCompetition(code, 'standings');
    ensureCompetition(code, 'scorers');
  }, [code]);
  return s;
}

/** Tests: a clean store (cache included), a clock and the feature's availability. */
export function _resetFootballData(opts: { now?: () => number; available?: boolean } = {}): void {
  queue.length = 0; running = false; runningKey = ''; lastStart = -Infinity; pausedUntil = 0;
  if (timer) clearTimeout(timer); timer = undefined;
  if (teamsTimer) clearTimeout(teamsTimer); teamsTimer = undefined; teamsStopped = false;
  clock = opts.now ?? (() => Date.now());
  availableOverride = opts.available;
  indexOf = undefined;
  state = undefined;
  listeners.forEach((l) => l());
}
/** Tests: the data as if fetched (no request). */
export function _setFootballDataForTests(patch: Partial<FdSnapshot>): void { set({ ...get(), ...patch }); }
