import { useCallback, useSyncExternalStore } from 'react';
import {
  FootballDataProvider, SportsApiError, isInPlay, statusGroup, zonedDayRange,
  type FootballDataOptions, type SportsApiErrorKind, type SportsMatch,
} from '@nexus/core';
import { matchdaySettings, type MatchdaySettings } from './settings';
import { timeZoneStore } from './timezone';
import { sportsTransport } from './transport';
import { idbSportsCache, type SportsCache } from './cache';
import { reconcileMatches } from './reconcile';

/**
 * Matchday data service. One feed per watched day (in the app's time zone) and per watched match.
 * - Polls every 30 s while the page is visible and something is in play (or about to kick off),
 *   otherwise every 10 minutes. Nothing is polled while no screen watches a feed.
 * - Errors back off exponentially (30 s → 10 min); a rate limit waits at least Retry-After.
 * - The last good data is cached in IndexedDB and shown, marked stale, when a refresh fails.
 * - Every fresh list goes to `onMatches` (reconciliation of followed matches).
 * With no data source configured nothing is fetched and the feed is `unconfigured` (never demo data).
 */
export const LIVE_INTERVAL_MS = 30_000;
export const IDLE_INTERVAL_MS = 10 * 60_000;
export const MAX_BACKOFF_MS = 10 * 60_000;
const SOON_MS = 15 * 60_000;

export type FeedErrorKind = SportsApiErrorKind | 'network';
export interface Feed<T> {
  status: 'unconfigured' | 'loading' | 'ready' | 'error';
  data?: T;
  fetchedAt?: number;
  error?: FeedErrorKind;
  /** Data shown is older than it should be (cache, or the last refresh failed). */
  stale: boolean;
  refreshing: boolean;
}

export interface ServiceDeps {
  settings: () => MatchdaySettings;
  zone: () => string;
  transport: (s: MatchdaySettings) => FootballDataOptions['get'] | undefined;
  cache: SportsCache;
  now: () => number;
  visible: () => boolean;
  onMatches?: (matches: SportsMatch[]) => void;
}

interface Entry<T> {
  key: string;
  state: Feed<T>;
  listeners: Set<() => void>;
  timer?: ReturnType<typeof setTimeout>;
  ctrl?: AbortController;
  failures: number;
  started: boolean;
  load: (p: FootballDataProvider, signal: AbortSignal) => Promise<T>;
  readCache: () => Promise<{ data: T; fetchedAt: number } | undefined>;
  writeCache: (data: T, at: number) => Promise<void>;
  matchesOf: (data: T) => SportsMatch[];
}

const INITIAL: Feed<never> = { status: 'loading', stale: false, refreshing: false };
const UNCONFIGURED: Feed<never> = { status: 'unconfigured', stale: false, refreshing: false };

export function errorKind(e: unknown): FeedErrorKind {
  return e instanceof SportsApiError ? e.kind : 'network';
}

/** Matches that make a feed "hot": in play, or kick-off within 15 minutes (or overdue). */
export function isHot(matches: readonly SportsMatch[], now: number): boolean {
  return matches.some((m) => isInPlay(m.status) || (statusGroup(m.status) === 'upcoming' && m.start - now < SOON_MS && now - m.start < 3 * 3_600_000));
}

export class MatchdayService {
  private readonly entries = new Map<string, Entry<unknown>>();

  constructor(private readonly deps: ServiceDeps) {}

  private provider(): FootballDataProvider | undefined {
    const get = this.deps.transport(this.deps.settings());
    return get ? new FootballDataProvider({ get }) : undefined;
  }

  configured(): boolean { return !!this.deps.transport(this.deps.settings()); }

  private interval(e: Entry<unknown>): number {
    const data = e.state.data;
    return this.deps.visible() && data !== undefined && isHot(e.matchesOf(data), this.deps.now()) ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
  }

  private set<T>(e: Entry<T>, patch: Partial<Feed<T>>) {
    e.state = { ...e.state, ...patch };
    e.listeners.forEach((l) => l());
  }

  private schedule(e: Entry<unknown>, delay: number) {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    if (!e.listeners.size) return;
    e.timer = setTimeout(() => { void this.fetch(e); }, Math.max(0, delay));
  }

  private backoff(e: Entry<unknown>, err: unknown): number {
    const kind = errorKind(err);
    // Missing/invalid key or a competition outside the plan: retrying soon cannot help.
    if (kind === 'no_key' || kind === 'auth' || kind === 'restricted' || kind === 'bad_request') return IDLE_INTERVAL_MS;
    const exp = Math.min(MAX_BACKOFF_MS, LIVE_INTERVAL_MS * 2 ** Math.max(0, e.failures - 1));
    const retry = err instanceof SportsApiError && err.retryAfterSec ? err.retryAfterSec * 1000 : 0;
    return Math.max(exp, retry, kind === 'rate_limit' ? 60_000 : 0);
  }

  private async fetch(e: Entry<unknown>): Promise<void> {
    const p = this.provider();
    if (!p) { this.set(e, UNCONFIGURED); return; }
    e.ctrl?.abort();
    const ctrl = new AbortController();
    e.ctrl = ctrl;
    this.set(e, { refreshing: true, status: e.state.data === undefined ? 'loading' : e.state.status });
    try {
      const data = await e.load(p, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const at = this.deps.now();
      e.failures = 0;
      this.set(e, { status: 'ready', data, fetchedAt: at, error: undefined, stale: false, refreshing: false });
      void e.writeCache(data, at);
      const list = e.matchesOf(data);
      if (list.length) this.deps.onMatches?.(list);
      this.schedule(e, this.interval(e));
    } catch (err) {
      if (ctrl.signal.aborted) return;
      e.failures++;
      const has = e.state.data !== undefined;
      this.set(e, { status: has ? 'ready' : 'error', error: errorKind(err), stale: has, refreshing: false });
      this.schedule(e, this.backoff(e, err));
    }
  }

  private async start(e: Entry<unknown>) {
    if (e.started) return;
    e.started = true;
    if (!this.configured()) { this.set(e, UNCONFIGURED); return; }
    if (e.state.data === undefined) {
      const cached = await e.readCache();
      if (!e.started || !e.listeners.size) return;
      if (cached && e.state.data === undefined) {
        this.set(e, { status: 'ready', data: cached.data, fetchedAt: cached.fetchedAt, stale: true });
      }
    }
    const age = e.state.fetchedAt !== undefined ? this.deps.now() - e.state.fetchedAt : Infinity;
    const wait = this.interval(e) - age;
    if (wait > 0 && e.state.error === undefined) {
      this.set(e, { stale: false });
      this.schedule(e, wait);
    } else {
      await this.fetch(e);
    }
  }

  private stop(e: Entry<unknown>) {
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    e.ctrl?.abort();
    e.ctrl = undefined;
    e.started = false;
    if (e.state.refreshing) e.state = { ...e.state, refreshing: false };
  }

  private entry<T>(key: string, init: () => Omit<Entry<T>, 'key' | 'state' | 'listeners' | 'failures' | 'started'>): Entry<T> {
    let e = this.entries.get(key) as Entry<T> | undefined;
    if (!e) {
      e = { key, state: this.configured() ? INITIAL : UNCONFIGURED, listeners: new Set(), failures: 0, started: false, ...init() };
      this.entries.set(key, e as Entry<unknown>);
    }
    return e;
  }

  private dayEntry(ymd: string): Entry<SportsMatch[]> {
    const zone = this.deps.zone();
    return this.entry<SportsMatch[]>(`day:${zone}:${ymd}`, () => ({
      load: (p, signal) => p.matches(zonedDayRange(ymd, zone), { signal }),
      readCache: async () => { const c = await this.deps.cache.getDay(zone, ymd); return c ? { data: c.matches, fetchedAt: c.fetchedAt } : undefined; },
      writeCache: (data, at) => this.deps.cache.putDay(zone, ymd, { matches: data, fetchedAt: at }),
      matchesOf: (d) => d,
    }));
  }

  private matchEntry(id: string): Entry<SportsMatch | null> {
    return this.entry<SportsMatch | null>(`match:${id}`, () => ({
      load: async (p, signal) => (await p.match(id, { signal })) ?? null,
      readCache: async () => { const c = await this.deps.cache.getMatch(id); return c ? { data: c.match, fetchedAt: c.fetchedAt } : undefined; },
      writeCache: async (data, at) => { if (data) await this.deps.cache.putMatch({ match: data, fetchedAt: at }); },
      matchesOf: (d) => (d ? [d] : []),
    }));
  }

  private watch(e: Entry<unknown>, l: () => void): () => void {
    e.listeners.add(l);
    if (e.listeners.size === 1) void this.start(e);
    return () => {
      e.listeners.delete(l);
      if (!e.listeners.size) this.stop(e);
    };
  }

  /** Matches of calendar day `ymd` in the app's time zone. */
  day(ymd: string): Feed<SportsMatch[]> { return this.dayEntry(ymd).state; }
  watchDay(ymd: string, l: () => void) { return this.watch(this.dayEntry(ymd) as Entry<unknown>, l); }
  refreshDay(ymd: string) { return this.fetch(this.dayEntry(ymd) as Entry<unknown>); }

  /** One match (null data = the provider does not know it). */
  match(id: string): Feed<SportsMatch | null> { return this.matchEntry(id).state; }
  watchMatch(id: string, l: () => void) { return this.watch(this.matchEntry(id) as Entry<unknown>, l); }
  refreshMatch(id: string) { return this.fetch(this.matchEntry(id) as Entry<unknown>); }

  /** Page visibility changed: refresh overdue feeds now, otherwise re-plan with the new interval. */
  onVisibilityChange() {
    for (const e of this.entries.values()) {
      if (!e.listeners.size || !e.started || e.state.status === 'unconfigured') continue;
      const age = e.state.fetchedAt !== undefined ? this.deps.now() - e.state.fetchedAt : Infinity;
      const wait = e.failures ? undefined : this.interval(e) - age;
      if (wait === undefined) continue; // keep the backoff timer
      if (wait <= 0) void this.fetch(e); else this.schedule(e, wait);
    }
  }

  /** Source changed: forget everything and start again for the watched feeds. */
  reset() {
    for (const [key, e] of this.entries) {
      this.stop(e);
      e.failures = 0;
      e.state = this.configured() ? INITIAL : UNCONFIGURED;
      if (e.listeners.size) { e.listeners.forEach((l) => l()); void this.start(e); } else this.entries.delete(key);
    }
  }
}

export const matchdayService = new MatchdayService({
  settings: () => matchdaySettings.get(),
  zone: () => timeZoneStore.get(),
  transport: (s) => sportsTransport(s),
  cache: idbSportsCache,
  now: () => Date.now(),
  visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  onMatches: (list) => { reconcileMatches(list); },
});

matchdaySettings.subscribe(() => matchdayService.reset());
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => matchdayService.onVisibilityChange());

export function useDayFeed(ymd: string, service: MatchdayService = matchdayService): Feed<SportsMatch[]> {
  const sub = useCallback((l: () => void) => service.watchDay(ymd, l), [service, ymd]);
  const get = useCallback(() => service.day(ymd), [service, ymd]);
  return useSyncExternalStore(sub, get, get);
}

export function useMatchFeed(id: string, service: MatchdayService = matchdayService): Feed<SportsMatch | null> {
  const sub = useCallback((l: () => void) => service.watchMatch(id, l), [service, id]);
  const get = useCallback(() => service.match(id), [service, id]);
  return useSyncExternalStore(sub, get, get);
}
