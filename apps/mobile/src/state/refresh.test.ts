import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike, SourceRecord } from '@nexus/core';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import {
  BUSY_RETRY_MS, DEFAULT_REFRESH_SETTINGS, INTERVAL_MS, MIN_ATTEMPT_GAP_MS, REFRESH_SETTINGS_KEY, RefreshScheduler, isDue, nextUpdateAt, refreshSettings, type RefreshSettings,
} from './refresh';

afterEach(() => refreshSettings.reload());

const H = 3600_000;
const T0 = Date.parse('2026-12-03T08:00:00Z');
const rec = (p: Partial<SourceRecord>): SourceRecord => ({
  id: 's', name: 'S', type: 'm3u-url', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 1, ...p,
});
const daily: RefreshSettings = { interval: 'daily', guideInterval: 'off', onStart: true };

describe('refresh rules', () => {
  it('defaults to 12 h (list) + 6 h (guide) + on start, and persists the choice', () => {
    expect(refreshSettings.get()).toEqual(DEFAULT_REFRESH_SETTINGS);
    refreshSettings.set({ interval: '6h' });
    expect(JSON.parse(localStorage.getItem(REFRESH_SETTINGS_KEY)!)).toEqual({ interval: '6h', guideInterval: '6h', onStart: true });
    localStorage.setItem(REFRESH_SETTINGS_KEY, '{"interval":"hourly","onStart":"x"}');
    refreshSettings.reload();
    expect(refreshSettings.get()).toEqual(DEFAULT_REFRESH_SETTINGS); // invalid values ignored
  });

  it('is due after the interval, never more often than every 15 minutes, never when off or not refreshable', () => {
    const s = rec({ lastSyncAt: T0 });
    expect(nextUpdateAt(s, daily)).toBe(T0 + INTERVAL_MS.daily);
    expect(isDue(s, T0 + 23 * H, daily)).toBe(false);
    expect(isDue(s, T0 + 24 * H, daily)).toBe(true);
    expect(isDue(s, T0 + 7 * H, { ...daily, interval: '6h' })).toBe(true);
    // A failed attempt 5 minutes ago: wait for the 15-minute gap.
    const failed = rec({ lastSyncAt: T0, lastAttemptAt: T0 + 24 * H, status: 'error' });
    expect(isDue(failed, T0 + 24 * H + 5 * 60_000, daily)).toBe(false);
    expect(nextUpdateAt(failed, daily)).toBe(T0 + 24 * H + MIN_ATTEMPT_GAP_MS);
    expect(nextUpdateAt(s, { ...daily, interval: 'off' })).toBeUndefined();
    expect(nextUpdateAt(rec({ enabled: false }), daily)).toBeUndefined();
    expect(nextUpdateAt(rec({ type: 'demo' }), daily)).toBeUndefined();
    expect(nextUpdateAt(rec({ authorization: { level: 'unverified' } }), daily)).toBeUndefined();
    expect(nextUpdateAt(rec({ status: 'needs-credentials' }), daily)).toBeUndefined();
    expect(isDue(rec({}), T0, daily)).toBe(true); // never synced
  });
});

const PLAYLIST = '#EXTM3U\n#EXTINF:-1,One\nhttp://h/1.m3u8\n';

function setup(fetch: FetchLike, cfg: RefreshSettings = daily, now = () => T0) {
  const manager = new SourceManager({ fetch, now, parseGuide: async (j) => runGuideJob(j) });
  const waits: number[] = [];
  const timers: (() => void)[] = [];
  const scheduler = new RefreshScheduler(manager, {
    now, settings: () => cfg, wait: async (ms) => { waits.push(ms); },
    setInterval: (fn) => { timers.push(fn); return timers.length; }, clearInterval: () => {},
  });
  return { manager, scheduler, waits, timers };
}

describe('RefreshScheduler', () => {
  it('updates all sources one by one with progress ("2 of 3"), then reports results', async () => {
    const seen: string[] = [];
    const { manager, scheduler } = setup(async () => new Response(PLAYLIST));
    const ids = [];
    for (const n of ['A', 'B', 'C']) ids.push((await manager.add({ type: 'm3u-url', name: n, url: `https://p.test/${n}.m3u`, declaredAuthorized: true })).id);
    scheduler.subscribe(() => { const s = scheduler.getState(); if (s.running && s.currentName) seen.push(`${s.index}/${s.total} ${s.currentName}`); });
    const res = await scheduler.refreshAll();
    const steps = [...new Set(seen)];
    expect(steps.map((x) => x.slice(0, 3))).toEqual(['1/3', '2/3', '3/3']);
    expect(steps.map((x) => x.slice(4)).sort()).toEqual(['A', 'B', 'C']);
    expect(res).toMatchObject({ running: false, total: 3, finishedAt: T0 });
    expect(Object.values(res.results)).toEqual(['ok', 'ok', 'ok']);
    for (const id of ids) expect((await manager.get(id))!.lastSyncAt).toBe(T0);
  });

  it('retries transient failures with backoff, but not auth errors', async () => {
    let calls = 0;
    const flaky: FetchLike = async (url) => {
      if (url.includes('flaky')) { calls++; return calls < 3 ? new Response('', { status: 503 }) : new Response(PLAYLIST); }
      return new Response('', { status: 401 });
    };
    const { manager, scheduler, waits } = setup(flaky);
    const a = await manager.add({ type: 'm3u-url', name: 'Flaky', url: 'https://p.test/flaky.m3u', declaredAuthorized: true });
    const b = await manager.add({ type: 'm3u-url', name: 'Denied', url: 'https://p.test/denied.m3u', declaredAuthorized: true });
    const res = await scheduler.checkDue('start');
    expect(calls).toBe(3);
    expect(waits).toEqual([20_000, 40_000]);
    expect(res.results).toEqual({ [a.id]: 'ok', [b.id]: 'error' });
    expect(res.errors[b.id]).toMatchObject({ code: 'auth' });
  });

  it('only updates what is due, and does nothing when Off', async () => {
    let now = T0;
    const { manager, scheduler } = setup(async () => new Response(PLAYLIST), daily, () => now);
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    await scheduler.checkDue('start');
    expect((await manager.get(s.id))!.lastSyncAt).toBe(T0);
    now = T0 + 2 * H;
    expect((await scheduler.checkDue('periodic')).finishedAt).toBe(T0); // nothing new ran
    now = T0 + 25 * H;
    expect((await scheduler.checkDue('resume')).finishedAt).toBe(now);
    const off = setup(async () => new Response(PLAYLIST), { ...daily, interval: 'off' });
    await off.manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    expect((await off.scheduler.checkDue('start')).total).toBe(0);
  });

  it('cancels: the current source keeps its data, the rest are not touched', async () => {
    let release!: () => void;
    const started = new Promise<void>((r) => { release = r; });
    const hang: FetchLike = (_u, init) => { release(); return new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('a', 'AbortError')))); };
    const { manager, scheduler } = setup(hang);
    const a = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    const b = await manager.add({ type: 'm3u-url', name: 'B', url: 'https://p.test/b.m3u', declaredAuthorized: true });
    const run = scheduler.refreshAll();
    await started;
    scheduler.cancel();
    const res = await run;
    expect(res.results).toEqual({ [a.id]: 'cancelled', [b.id]: 'cancelled' });
    expect((await manager.get(a.id))!.status).toBe('never-synced'); // not marked as failed
  });

  it('start() checks once if "update on app start" is on, and installs the periodic check', async () => {
    const { manager, scheduler, timers } = setup(async () => new Response(PLAYLIST));
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    scheduler.start();
    expect(timers).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 20));
    await scheduler.refreshOne(s.id); // waits for the start run, then runs once more on demand
    expect((await manager.get(s.id))!.status).toBe('ok');
    scheduler.stop();
  });
});

describe('automatic background refresh (list 12 h, guide 6 h)', () => {
  const cfg: RefreshSettings = { interval: '12h', guideInterval: '6h', onStart: true };
  const GUIDE = '<?xml version="1.0"?><tv><channel id="one"><display-name>One</display-name></channel><programme start="20261203140000 +0000" stop="20261203160000 +0000" channel="one"><title>News</title></programme></tv>';
  const fetchAll: FetchLike = async (u) => new Response(u.includes('guide') ? GUIDE : '#EXTM3U url-tvg="https://p.test/guide.xml"\n#EXTINF:-1 tvg-id="one",One\nhttp://h/1.m3u8\n');

  function make(opts: { busy?: () => boolean; visible?: () => boolean; idle?: () => Promise<void> } = {}) {
    let now = T0;
    const calls: string[] = [];
    const f: FetchLike = (u, i) => { calls.push(u); return fetchAll(u, i); };
    const manager = new SourceManager({ fetch: f, now: () => now, parseGuide: async (j) => runGuideJob(j) });
    const scheduler = new RefreshScheduler(manager, {
      now: () => now, settings: () => cfg, wait: async () => {},
      setInterval: () => 1, clearInterval: () => {},
      setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      busy: opts.busy ?? (() => false), visible: opts.visible ?? (() => true), idle: opts.idle ?? (async () => {}),
    });
    return { manager, scheduler, calls, at: (ms: number) => { now = ms; } };
  }

  afterEach(() => { vi.useRealTimers(); });

  it('stale guide only → guide-only update (channel list not re-imported); stale list → full update', async () => {
    const { manager, scheduler, calls, at } = make();
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    await scheduler.checkDue('start');
    expect((await manager.get(s.id))!.lastSyncAt).toBe(T0);
    calls.length = 0;
    at(T0 + 3 * H);
    expect((await scheduler.checkDue('periodic')).finishedAt).toBe(T0); // nothing stale yet
    at(T0 + 7 * H);
    const r = await scheduler.checkDue('resume');
    expect(r.guideOnly).toBe(true);
    expect(calls.some((u) => u.includes('guide'))).toBe(true);
    expect((await manager.get(s.id))!.epgSyncAt).toBe(T0 + 7 * H);
    expect((await manager.get(s.id))!.lastSyncAt).toBe(T0); // channel list not re-imported
    calls.length = 0;
    at(T0 + 13 * H);
    const full = await scheduler.checkDue('periodic');
    expect(full.guideOnly).toBe(false);
    expect(calls.some((u) => u.endsWith('a.m3u'))).toBe(true);
  });

  it('never starts while a stream is starting: retries after the busy window (fake timers)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let busy = true;
    const { manager, scheduler } = make({ busy: () => busy });
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    await scheduler.checkDue('start');
    expect((await manager.get(s.id))!.lastSyncAt).toBeUndefined();
    busy = false;
    await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
    vi.useRealTimers();
    await vi.waitFor(async () => expect((await manager.get(s.id))!.lastSyncAt).toBe(T0));
    scheduler.stop();
  });

  it('skips checks while the app is hidden (native player in front) and waits for idle before starting', async () => {
    let visible = false;
    let idleCalls = 0;
    const { manager, scheduler } = make({ visible: () => visible, idle: async () => { idleCalls++; } });
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    await scheduler.checkDue('periodic');
    expect((await manager.get(s.id))!.lastSyncAt).toBeUndefined();
    expect(idleCalls).toBe(0);
    visible = true;
    await scheduler.checkDue('resume');
    expect(idleCalls).toBe(1);
    expect((await manager.get(s.id))!.lastSyncAt).toBe(T0);
  });

  it('a failed automatic refresh keeps the current channels (atomic swap)', async () => {
    let fail = false;
    let now = T0;
    const manager = new SourceManager({ fetch: async (u) => (fail ? new Response('', { status: 503 }) : fetchAll(u)), now: () => now, parseGuide: async (j) => runGuideJob(j) });
    const scheduler = new RefreshScheduler(manager, { now: () => now, settings: () => cfg, wait: async () => {}, busy: () => false, visible: () => true, idle: async () => {}, attempts: 1 });
    const s = await manager.add({ type: 'm3u-url', name: 'A', url: 'https://p.test/a.m3u', declaredAuthorized: true });
    await scheduler.checkDue('start');
    const before = await manager.channels(s.id);
    fail = true; now = T0 + 13 * H;
    const r = await scheduler.checkDue('periodic');
    expect(r.results[s.id]).toBe('error');
    expect((await manager.channels(s.id)).map((c) => c.key)).toEqual(before.map((c) => c.key));
    expect((await manager.get(s.id))!.lastSyncAt).toBe(T0);
  });
});
