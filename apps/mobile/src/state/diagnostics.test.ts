import { describe, expect, it } from 'vitest';
import type { FetchLike } from '@nexus/core';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { buildReport, runDiagnostics, secretsOf, type DiagnosticRun } from './diagnostics';

const HLS = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:6,\nseg.ts\n';
const TS = new Uint8Array(376).map((_, i) => (i % 188 === 0 ? 0x47 : 0));
const PLAYLIST = [
  '#EXTM3U url-tvg="https://epg.test/g.xml?token=SECRET_TOKEN"',
  '#EXTINF:-1 group-title="News",Hls One', 'https://cdn.test/one.m3u8',
  '#EXTINF:-1 group-title="News",Ts Two', 'https://cdn.test/two.ts',
  '#EXTINF:-1 group-title="Sports",Gone', 'https://cdn.test/missing.m3u8',
  '#EXTINF:-1 group-title="Sports",Radio', 'rtmp://cdn.test/live',
  '#EXTINF:-1 group-title="Sports",Hls One', 'https://cdn.test/one.m3u8',
].join('\n');

function fakeFetch(overrides: Record<string, () => Response | Promise<Response>> = {}): { fetch: FetchLike; calls: string[]; maxActive: () => number } {
  const calls: string[] = [];
  let active = 0;
  let max = 0;
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    active++; max = Math.max(max, active);
    try {
      await new Promise((r) => setTimeout(r, 2));
      for (const [k, v] of Object.entries(overrides)) if (url.includes(k)) return v();
      if (url.includes('list.m3u')) return new Response(PLAYLIST);
      if (url.includes('one.m3u8')) return new Response(HLS, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
      if (url.includes('two.ts')) return new Response(TS, { headers: { 'content-type': 'video/mp2t' } });
      if (url.includes('missing')) return new Response('', { status: 404 });
      if (url.includes('epg.test')) return new Response('<tv></tv>');
      return new Response('ok');
    } finally { active--; }
  };
  return { fetch, calls, maxActive: () => max };
}

async function source(fetch: FetchLike, url = 'https://user:pw@p.test/list.m3u?username=alice&password=s3cret') {
  const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
  const s = await manager.add({ type: 'm3u-url', name: 'Mine', url, declaredAuthorized: true });
  return { manager, id: s.id };
}

describe('runDiagnostics', () => {
  it('checks server, list, channels, a stream sample and the guide, and classifies the results', async () => {
    const ff = fakeFetch();
    const { manager, id } = await source(ff.fetch);
    const updates: DiagnosticRun[] = [];
    const run = await runDiagnostics(manager, id, { onUpdate: (r) => updates.push(r), online: true });
    expect(run.running).toBe(false);
    expect(run.steps).toEqual({ server: 'ok', login: 'skipped', playlist: 'ok', channels: 'warn', streams: 'warn', epg: 'warn', lastSync: 'warn' });
    expect(run.latency?.samples).toHaveLength(3);
    expect(run.stats).toMatchObject({ total: 5, withoutHttpUrl: 1, unsupportedScheme: 1, duplicates: 1 });
    expect(run.probes?.map((p) => [p.name, p.outcome]).sort()).toEqual([
      ['Gone', 'not-found'], ['Hls One', 'hls'], ['Hls One', 'hls'], ['Radio', 'unsupported-scheme'], ['Ts Two', 'ts'],
    ]);
    expect(run.verdicts?.map((v) => v.code)).toEqual(expect.arrayContaining(['streams-failing', 'unsupported-scheme', 'duplicates']));
    // Live checklist: steps were reported as running before finishing.
    expect(updates.some((u) => u.steps.streams === 'running')).toBe(true);
    // Read-only: nothing was synced.
    expect((await manager.get(id))!.lastSyncAt).toBeUndefined();
  });

  it('runs at most 4 requests at a time and samples at most 20 streams', async () => {
    const lines = ['#EXTM3U'];
    for (let i = 0; i < 300; i++) lines.push(`#EXTINF:-1 group-title="G${i % 7}",C${i}`, `https://cdn.test/one.m3u8?i=${i}`);
    const ff = fakeFetch({ 'list.m3u': () => new Response(lines.join('\n')) });
    const { manager, id } = await source(ff.fetch, 'https://p.test/list.m3u');
    const run = await runDiagnostics(manager, id);
    expect(run.probes).toHaveLength(20);
    expect(new Set(run.probes!.map((p) => p.group)).size).toBe(7); // stratified across groups
    expect(ff.maxActive()).toBeLessThanOrEqual(4);
  });

  it('blames the provider for server errors, never the player', async () => {
    const ff = fakeFetch({ 'list.m3u': () => new Response('', { status: 503 }), 'p.test/': () => new Response('', { status: 503 }) });
    const { manager, id } = await source(ff.fetch, 'https://p.test/list.m3u');
    const run = await runDiagnostics(manager, id);
    expect(run.steps.playlist).toBe('fail');
    expect(run.verdicts).toEqual(expect.arrayContaining([expect.objectContaining({ category: 'provider', code: 'server-error' })]));
    expect(run.verdicts!.some((v) => v.category === 'player')).toBe(false);
  });

  it('reports a rejected Xtream login as an authentication problem', async () => {
    const ff = fakeFetch({ 'player_api.php': () => new Response('{"user_info":{"auth":0}}') });
    const manager = new SourceManager({ fetch: ff.fetch, parseGuide: async (j) => runGuideJob(j) });
    const s = await manager.add({ type: 'xtream', name: 'X', server: 'https://x.test', username: 'bob', password: 'p@ss', declaredAuthorized: true });
    const run = await runDiagnostics(manager, s.id);
    expect(run.steps.login).toBe('fail');
    expect(run.verdicts).toEqual(expect.arrayContaining([expect.objectContaining({ category: 'auth', code: 'credentials-rejected' })]));
  });

  it('says the device is offline instead of guessing', async () => {
    const { manager, id } = await source(() => Promise.reject(new TypeError('Failed to fetch')));
    const run = await runDiagnostics(manager, id, { online: false });
    expect(run.verdicts).toEqual([{ category: 'connectivity', code: 'device-offline', severity: 'error' }]);
  });

  it('can be cancelled: remaining steps are skipped', async () => {
    const ctrl = new AbortController();
    const hang: FetchLike = (_u, init) => new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('a', 'AbortError'))));
    const { manager, id } = await source(hang);
    const p = runDiagnostics(manager, id, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 5);
    const run = await p;
    expect(run.cancelled).toBe(true);
    expect(Object.values(run.steps).every((s) => s === 'skipped' || s === 'ok' || s === 'fail')).toBe(true);
  });
});

describe('diagnostic report', () => {
  it('never contains passwords, usernames, tokens or (on request) the host', async () => {
    const secret = { type: 'm3u-url' as const, url: 'https://user:pw@p.test/list.m3u?username=alice&password=s3cret', epgUrl: 'https://epg.test/g.xml?token=SECRET_TOKEN' };
    expect(secretsOf(secret)).toEqual(expect.arrayContaining(['user', 'pw', 'alice', 's3cret', 'SECRET_TOKEN']));
    const run = { running: false, startedAt: 0, steps: {} } as unknown as DiagnosticRun;
    const lines = () => [
      'Source: Mine', 'Server: p.test', `Playlist: ${secret.url}`, 'Error mentioning alice and s3cret',
      'Xtream stream: http://p.test:8080/live/alice/s3cret/123.ts', 'Guide: https://epg.test/g.xml?token=SECRET_TOKEN',
    ];
    const ctx = { source: { name: 'Mine', type: 'm3u-url' as const, displayHost: 'p.test' }, secret, appVersion: '1', lines };
    const shown = buildReport(run, { ...ctx, hideHost: false });
    for (const s of ['alice', 's3cret', 'SECRET_TOKEN', 'pw@']) expect(shown).not.toContain(s);
    expect(shown).toContain('Server: p.test');
    expect(shown).toContain('/live/•••/•••/123.ts');
    const hidden = buildReport(run, { ...ctx, hideHost: true });
    expect(hidden).not.toContain('p.test');
    expect(hidden).not.toContain('epg.test');
    expect(hidden).toContain('Server: •••');
  });
});
