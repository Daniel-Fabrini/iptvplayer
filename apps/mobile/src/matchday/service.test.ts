import { mapFootballDataMatch, zonedDayRange, type SportsMatch } from '@nexus/core';
import { IDLE_INTERVAL_MS, LIVE_INTERVAL_MS, MatchdayService, type ServiceDeps } from './service';
import { sportsTransport, SPORTS_PROXY_PATH } from './transport';
import { DEFAULT_MATCHDAY_SETTINGS, matchdaySettings, type MatchdaySettings } from './settings';
import { matchdayStore } from './store';
import { inbox } from './inbox';
import { buildSchedule, dueBrowserReminders, reconcileMatches, syncSchedule } from './reconcile';
import type { CachedDay, CachedMatch, SportsCache } from './cache';
import { fdMatch, jsonResponse } from './fixtures';
import type { NexusAndroidBridge } from '../native/bridge';

const DAY = '2026-12-05';
const ZONE = 'Europe/Lisbon';
const T0 = Date.UTC(2026, 11, 5, 19, 0);

function memoryCache(): SportsCache & { days: Map<string, CachedDay>; matches: Map<string, CachedMatch> } {
  const days = new Map<string, CachedDay>();
  const matches = new Map<string, CachedMatch>();
  return {
    days, matches,
    getDay: async (z, y) => days.get(`${z}|${y}`),
    putDay: async (z, y, v) => { days.set(`${z}|${y}`, v); },
    getMatch: async (id) => matches.get(id),
    putMatch: async (v) => { matches.set(v.match.id, v); },
  };
}

function setup(opts: { settings?: Partial<MatchdaySettings>; responses?: (() => Response | Promise<Response>)[]; visible?: boolean } = {}) {
  let visible = opts.visible ?? true;
  const calls: string[] = [];
  const queue = [...(opts.responses ?? [])];
  const fetchFn = vi.fn(async (url: string) => { calls.push(url); const r = queue.shift(); if (!r) throw new TypeError('offline'); return r(); });
  const cache = memoryCache();
  const onMatches = vi.fn<(m: SportsMatch[]) => void>();
  const settings: MatchdaySettings = { ...DEFAULT_MATCHDAY_SETTINGS, source: 'relay', relayUrl: 'https://relay.example', ...opts.settings };
  const deps: ServiceDeps = {
    settings: () => settings, zone: () => ZONE, cache, now: () => Date.now(), visible: () => visible, onMatches,
    transport: (s) => sportsTransport(s, undefined, fetchFn as unknown as typeof fetch),
  };
  return { service: new MatchdayService(deps), calls, fetchFn, cache, onMatches, setVisible: (v: boolean) => { visible = v; }, queue };
}

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await vi.advanceTimersByTimeAsync(0); };
const live = () => jsonResponse({ matches: [fdMatch(1, '2026-12-05T18:30:00Z', 'IN_PLAY', { minute: 31 })] });
const later = () => jsonResponse({ matches: [fdMatch(2, '2026-12-05T21:45:00Z', 'TIMED')] });

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

describe('Matchday service', () => {
  it('fetches nothing and reports unconfigured without a data source (no demo data)', async () => {
    const s = setup({ settings: { source: 'none' } });
    const l = vi.fn();
    s.service.watchDay(DAY, l);
    await flush();
    expect(s.service.day(DAY)).toMatchObject({ status: 'unconfigured' });
    expect(s.service.day(DAY).data).toBeUndefined();
    expect(s.fetchFn).not.toHaveBeenCalled();
  });

  it('device source goes through the native proxy with the API URL; relay through its /v4 root', () => {
    const f = vi.fn(async () => jsonResponse({}));
    const bridge = {} as NexusAndroidBridge;
    void sportsTransport({ ...DEFAULT_MATCHDAY_SETTINGS, source: 'device' }, bridge, f as unknown as typeof fetch)!('/matches/7');
    expect(f).toHaveBeenLastCalledWith(`${SPORTS_PROXY_PATH}?url=${encodeURIComponent('https://api.football-data.org/v4/matches/7')}`, expect.anything());
    expect(sportsTransport({ ...DEFAULT_MATCHDAY_SETTINGS, source: 'device' }, undefined, f as unknown as typeof fetch)).toBeUndefined();
    void sportsTransport({ ...DEFAULT_MATCHDAY_SETTINGS, source: 'relay', relayUrl: 'https://relay.example' }, undefined, f as unknown as typeof fetch)!('/matches/7');
    expect(f).toHaveBeenLastCalledWith('https://relay.example/v4/matches/7', expect.anything());
  });

  it('polls every 30 s while visible with a live match, every 10 min when hidden', async () => {
    const s = setup({ responses: Array.from({ length: 10 }, () => live) });
    const off = s.service.watchDay(DAY, () => {});
    await flush();
    const range = zonedDayRange(DAY, ZONE);
    expect(s.calls[0]).toBe(`https://relay.example/v4/matches?dateFrom=${new Date(range.from).toISOString().slice(0, 10)}&dateTo=2026-12-06`);
    expect(s.service.day(DAY)).toMatchObject({ status: 'ready', stale: false });
    expect(s.service.day(DAY).data![0]!.status).toBe('live');
    expect(s.onMatches).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS);
    expect(s.calls).toHaveLength(2);
    s.setVisible(false);
    s.service.onVisibilityChange();
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS * 3);
    expect(s.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS);
    expect(s.calls).toHaveLength(3);
    off();
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS * 2);
    expect(s.calls).toHaveLength(3); // nothing polls without a watcher
  });

  it('uses the 10-minute interval when nothing is live or about to start', async () => {
    const s = setup({ responses: [later, later] });
    s.service.watchDay(DAY, () => {});
    await flush();
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS * 5);
    expect(s.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS);
    expect(s.calls).toHaveLength(2);
  });

  it('backs off on a rate limit (Retry-After) and on network errors, keeps data and marks it stale', async () => {
    const s = setup({ responses: [live, () => new Response('', { status: 429, headers: { 'Retry-After': '90' } })] });
    s.service.watchDay(DAY, () => {});
    await flush();
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL_MS);
    expect(s.calls).toHaveLength(2);
    expect(s.service.day(DAY)).toMatchObject({ status: 'ready', stale: true, error: 'rate_limit' });
    expect(s.service.day(DAY).data).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(s.calls).toHaveLength(2); // waits Retry-After
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.calls).toHaveLength(3); // queue empty → network error
    expect(s.service.day(DAY).error).toBe('network');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(s.calls).toHaveLength(3); // exponential: 60 s after the second failure
    s.queue.push(live);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.calls).toHaveLength(4);
    expect(s.service.day(DAY)).toMatchObject({ status: 'ready', stale: false, error: undefined });
  });

  it('shows the cached day (stale) at once, then refreshes; a missing key waits for settings', async () => {
    const s = setup({ responses: [() => new Response('', { status: 401, headers: { 'X-Nexus-Error': 'NoSportsKey' } })] });
    const cached = mapFootballDataMatch(fdMatch(5, '2026-12-05T20:00:00Z', 'TIMED'))!;
    s.cache.days.set(`${ZONE}|${DAY}`, { matches: [cached], fetchedAt: T0 - 3_600_000 });
    s.service.watchDay(DAY, () => {});
    await flush();
    expect(s.calls).toHaveLength(1);
    expect(s.service.day(DAY)).toMatchObject({ status: 'ready', stale: true, error: 'no_key' });
    expect(s.service.day(DAY).data![0]!.id).toBe('fd:5');
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS - 1000);
    expect(s.calls).toHaveLength(1);
  });

  it('writes fresh days and matches to the cache and loads one match', async () => {
    const s = setup({ responses: [later, () => jsonResponse(fdMatch(2, '2026-12-05T21:45:00Z', 'TIMED'))] });
    s.service.watchDay(DAY, () => {});
    s.service.watchMatch('fd:2', () => {});
    await flush();
    expect(s.cache.days.get(`${ZONE}|${DAY}`)!.matches).toHaveLength(1);
    expect(s.service.match('fd:2').data!.home.short).toBe('Sporting CP');
    expect(s.cache.matches.get('fd:2')).toBeDefined();
  });
});

describe('Reconciling followed matches', () => {
  it('turns changes into inbox notices once and hands the new schedule to the shell', async () => {
    const original = mapFootballDataMatch(fdMatch(3, '2026-12-05T20:00:00Z', 'TIMED'))!;
    matchdayStore.follow(original, [15, 0], T0);
    const schedule = vi.fn((_json: string) => true);
    const bridge = { matchdaySchedule: schedule } as unknown as NexusAndroidBridge;
    matchdaySettings.update({ source: 'relay', relayUrl: 'https://relay.example' });
    expect(syncSchedule(bridge, T0)).toBe(true);
    const sent = JSON.parse(schedule.mock.calls[0]![0]);
    expect(sent).toMatchObject({ relay: 'https://relay.example/v4', items: [{ id: 'fd:3', providerId: '3', start: original.start, reminders: [15, 0] }] });
    expect(typeof sent.timeZone).toBe('string');

    // Kick-off moved by 30 minutes.
    const moved = mapFootballDataMatch(fdMatch(3, '2026-12-05T20:30:00Z', 'TIMED'))!;
    expect(reconcileMatches([moved], T0)).toEqual([expect.objectContaining({ type: 'time_changed', key: `fd:3:time_changed:${moved.start}` })]);
    expect(reconcileMatches([moved], T0)).toEqual([]); // nothing new
    expect(matchdayStore.get().follows['fd:3']!.start).toBe(moved.start);
    syncSchedule(bridge, T0);
    expect(JSON.parse(schedule.mock.calls[1]![0]).items[0].start).toBe(moved.start);

    // Postponed: notice; no longer scheduled.
    reconcileMatches([mapFootballDataMatch(fdMatch(3, '2026-12-05T20:30:00Z', 'POSTPONED'))!], T0);
    expect(inbox.get().map((x) => x.type)).toEqual(['postponed', 'time_changed']); // newest first
    expect(buildSchedule(Object.values(matchdayStore.get().follows), matchdaySettings.get(), ZONE, T0).items).toEqual([]);
  });

  it('the live service feeds reconciliation (integration)', async () => {
    const followed = mapFootballDataMatch(fdMatch(1, '2026-12-05T18:30:00Z', 'TIMED'))!;
    matchdayStore.follow(followed, [0], T0 - 3_600_000);
    const s = setup({ responses: [live] });
    const service = new MatchdayService({
      settings: () => ({ ...DEFAULT_MATCHDAY_SETTINGS, source: 'relay', relayUrl: 'https://relay.example' }),
      zone: () => ZONE, cache: s.cache, now: () => Date.now(), visible: () => true,
      transport: (x) => sportsTransport(x, undefined, s.fetchFn as unknown as typeof fetch),
      onMatches: (list) => { reconcileMatches(list); },
    });
    service.watchDay(DAY, () => {});
    await flush();
    expect(inbox.get()).toEqual([expect.objectContaining({ type: 'started', matchId: 'fd:1' })]);
    expect(matchdayStore.get().follows['fd:1']!.status).toBe('live');
  });

  it('browser reminders are due only while the app is open (with a short grace period)', () => {
    const m = mapFootballDataMatch(fdMatch(4, '2026-12-05T20:00:00Z', 'TIMED'))!;
    matchdayStore.follow(m, [30, 15], T0);
    const at15 = m.start - 15 * 60_000;
    expect(dueBrowserReminders(at15 - 60_000, at15 + 1000).map((x) => x.type)).toEqual(['reminder15']);
    expect(dueBrowserReminders(at15 - 3_600_000, at15 + 1000).map((x) => x.type)).toEqual(['reminder15']); // 30-min one is too old
    expect(dueBrowserReminders(at15 + 1000, at15 + 2000)).toEqual([]);
  });
});
