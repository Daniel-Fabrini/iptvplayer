import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { EpgIndex, SourceError, type FetchLike } from '@nexus/core';
import { SourceManager, DEMO_SOURCE_ID } from './SourceManager';
import { runGuideJob } from './guide';
import { idb } from '../storage/idb';

const fx = (name: string) => readFileSync(join(__dirname, '../../../../packages/core/fixtures', name));
const NOW = Date.parse('2026-12-03T18:15:00Z');

/** Fake provider: routes URL prefixes to bodies; records every requested URL. */
function provider(routes: Record<string, Uint8Array | string | number>) {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new TypeError('Failed to fetch');
    const body = hit[1];
    if (typeof body === 'number') return new Response('nope', { status: body });
    return new Response(body as BodyInit);
  };
  return { fetch, calls };
}

const manager = (fetch: FetchLike) => new SourceManager({ fetch, now: () => NOW, parseGuide: async (j) => runGuideJob(j) });

describe('SourceManager', () => {
  it('seeds the demo source once, and lets the user remove it for good', async () => {
    const m = manager(provider({}).fetch);
    expect((await m.list()).map((s) => s.id)).toEqual([DEMO_SOURCE_ID]);
    await m.remove(DEMO_SOURCE_ID);
    expect(await new SourceManager().list()).toEqual([]);
  });

  it('imports an M3U URL: channels, countries, categories and the gzipped guide named in the playlist header', async () => {
    const p = provider({
      'https://provider.test/get.php': fx('provider-playlist.m3u'),
      'https://epg.example.com/guide.xml.gz': gzipSync(fx('guide.xml')),
    });
    const m = manager(p.fetch);
    const listener = vi.fn();
    m.subscribe(listener);
    const added = await m.add({ type: 'm3u-url', name: 'My provider', url: 'https://provider.test/get.php?username=u&password=secret', declaredAuthorized: true });
    expect(added.status).toBe('never-synced');
    expect(added.displayHost).toBe('provider.test');

    const r = await m.sync(added.id);
    expect(r.status).toBe('ok');
    expect(r.lastSyncAt).toBe(NOW);
    expect(r.channelCount).toBeGreaterThan(5);
    expect(r.countries?.[0]).toEqual({ code: 'PT', count: expect.any(Number) });
    expect(r.epgError).toBeUndefined();
    expect(r.epgStatus).toBe('ok');
    expect(r.epgProgrammeCount).toBeGreaterThan(0);
    expect(listener).toHaveBeenCalled();

    const channels = await m.channels(added.id);
    const rtp = channels.find((c) => c.name.includes('RTP'))!;
    expect(rtp).toMatchObject({ sourceId: added.id, country: 'PT', group: 'Generalistas', key: `${added.id}:id:rtpum.pt` });
    const sport = channels.find((c) => c.name.includes('SPORT TV 1'))!;
    expect(sport.category).toBe('sports');
    // Guide matched "sporttv1.pt" → "SportTV1.pt" (case-insensitive id) and kept its programmes.
    expect(sport.epgId).toBe('SportTV1.pt');
    const index = new EpgIndex(await m.programmes(added.id));
    expect(index.has('SportTV1.pt')).toBe(true);
  });

  it('never stores credentials or credential-bearing stream URLs in plaintext', async () => {
    const p = provider({
      'http://provider.test/player_api.php?username=u&password=hunter2&action=get_live_categories': fx('xtream-live-categories.json'),
      'http://provider.test/player_api.php?username=u&password=hunter2&action=get_live_streams': fx('xtream-live-streams.json'),
      'http://provider.test/player_api.php?username=u&password=hunter2': fx('xtream-user.json'),
      'http://provider.test/xmltv.php': fx('guide.xml'),
    });
    const m = manager(p.fetch);
    const s = await m.add({ type: 'xtream', name: 'Xtream', server: 'provider.test/', username: 'u', password: 'hunter2', declaredAuthorized: true });
    const r = await m.sync(s.id);
    expect(r.status).toBe('ok');
    expect(r.account).toMatchObject({ status: 'Active', maxConnections: 2 });
    expect(p.calls.some((u) => u.startsWith('http://provider.test/xmltv.php'))).toBe(true);
    const dump = JSON.stringify([await idb.all('sources'), await idb.get('channels', s.id), await idb.get('epg', s.id)]);
    expect(dump).not.toContain('hunter2');
    expect(dump).not.toContain('/live/');
    expect(dump).not.toContain('Telejornal'); // guide sealed too
    expect(r.transport).toBe('http');
    expect((await m.channels(s.id))[0]!.url).toContain('hunter2'); // decrypts for playback
  });

  it('imports Xtream movies and series (sealed) and loads episodes on demand', async () => {
    const api = 'http://provider.test/player_api.php?username=u&password=hunter2';
    const p = provider({
      [`${api}&action=get_live_categories`]: fx('xtream-live-categories.json'),
      [`${api}&action=get_live_streams`]: fx('xtream-live-streams.json'),
      [`${api}&action=get_vod_categories`]: JSON.stringify([{ category_id: '9', category_name: 'Drama', parent_id: 0 }]),
      [`${api}&action=get_vod_streams`]: JSON.stringify([{ stream_id: 501, name: 'Secret Film (2020)', category_id: '9', container_extension: 'mkv' }]),
      [`${api}&action=get_series_categories`]: '[]',
      [`${api}&action=get_series_info`]: JSON.stringify({ episodes: { '1': [{ id: 9001, episode_num: 1, title: 'Pilot', container_extension: 'mp4' }] } }),
      [`${api}&action=get_series`]: JSON.stringify([{ series_id: 77, name: 'Hidden Show' }]),
      [api]: fx('xtream-user.json'),
    });
    const m = manager(p.fetch);
    const s = await m.add({ type: 'xtream', name: 'Xtream', server: 'provider.test', username: 'u', password: 'hunter2', declaredAuthorized: true });
    const r = await m.sync(s.id);
    expect(r.vodCount).toBe(2);
    const media = await m.media(s.id);
    expect(media.map((x) => [x.id, x.sourceId])).toEqual([['xtvod:501', s.id], ['xtseries:77', s.id]]);
    expect(media[0]!.url).toBe('http://provider.test/movie/u/hunter2/501.mkv');
    const dump = JSON.stringify(await idb.get('vod', s.id));
    expect(dump).not.toContain('hunter2');
    expect(dump).not.toContain('Secret Film');
    const eps = await m.loadEpisodes(s.id, 'xtseries:77');
    expect(eps).toMatchObject([{ id: 'xtep:9001', title: 'Pilot', url: 'http://provider.test/series/u/hunter2/9001.mp4' }]);
    expect((await m.media(s.id))[1]!.episodes).toHaveLength(1); // cached
    await m.remove(s.id);
    expect(await idb.get('vod', s.id)).toBeUndefined();
  });

  it('refuses to sync until the user confirms they are authorised to use the source', async () => {
    const p = provider({ 'https://provider.test/': fx('provider-playlist.m3u') });
    const m = manager(p.fetch);
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://provider.test/list.m3u', declaredAuthorized: false });
    expect(s.status).toBe('needs-authorization');
    expect(s.authorization).toEqual({ level: 'unverified' });
    await expect(m.sync(s.id)).rejects.toThrow(/authorised/);
    expect(p.calls).toEqual([]);
    await m.update(s.id, { declaredAuthorized: true });
    const synced = await m.sync(s.id);
    expect(synced.status).toBe('ok');
    // A user declaration is recorded as such, never as verified rights.
    expect(synced.authorization).toEqual({ level: 'declared', declaredAt: NOW });
  });

  it('keeps the three authorisation states apart', async () => {
    const m = manager(provider({}).fetch);
    const demo = (await m.get(DEMO_SOURCE_ID))!;
    expect(demo.authorization).toMatchObject({ level: 'verified', verifiedBy: expect.any(String), evidence: expect.stringMatching(/public test/) });
    // The user can declare or withdraw, but cannot verify, and cannot touch the demo's verification.
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    expect(s.authorization.level).toBe('declared');
    expect((await m.update(s.id, { declaredAuthorized: false })).authorization.level).toBe('unverified');
    expect((await m.update(DEMO_SOURCE_ID, { declaredAuthorized: false })).authorization.level).toBe('verified');
  });

  it('migrates records saved with the old boolean flag', async () => {
    const m = manager(provider({}).fetch);
    await m.list();
    await idb.set('sources', 'old', { id: 'old', name: 'Old', type: 'm3u-url', enabled: true, status: 'ok', authorized: true, authorizedAt: 5, createdAt: 1, channelCount: 0 });
    expect((await m.get('old'))!.authorization).toEqual({ level: 'declared', declaredAt: 5 });
  });

  it('imports a playlist file without any network access to the playlist', async () => {
    const p = provider({});
    const m = manager(p.fetch);
    const s = await m.add({ type: 'm3u-file', name: 'File', text: fx('provider-playlist.m3u').toString(), declaredAuthorized: true });
    const r = await m.sync(s.id);
    expect(r.status).toBe('ok');
    expect(r.channelCount).toBeGreaterThan(5);
    // The header's guide URL was tried but unreachable: channels still import, guide marked as failed.
    expect(r.epgStatus).toBe('error');
    expect(r.epgError).toMatch(/CORS/);
  });

  it.each([
    [{ 'https://provider.test/': 404 }, 'http', /404/],
    [{ 'https://provider.test/': 403 }, 'auth', /denied/],
    [{ 'https://provider.test/': '<html>login</html>' }, 'invalid', /M3U/],
    [{ 'https://provider.test/': '#EXTM3U\n' }, 'empty', /no live channels/],
    [{}, 'network', /CORS/],
  ])('classifies failures and records them on the source (%#)', async (routes, kind, msg) => {
    const m = manager(provider(routes as Record<string, string | number>).fetch);
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://provider.test/list.m3u', declaredAuthorized: true });
    const err = await m.sync(s.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect((err as SourceError).kind).toBe(kind);
    const rec = await m.get(s.id);
    expect(rec).toMatchObject({ status: 'error', error: expect.stringMatching(msg) });
  });

  it('never puts credentials in error messages', async () => {
    const p = provider({ 'https://provider.test/': 500 });
    const m = manager(p.fetch);
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://provider.test/get.php?username=u&password=hunter2', declaredAuthorized: true });
    const err = await m.sync(s.id).catch((e: Error) => e);
    expect(String(err)).not.toContain('hunter2');
    expect(JSON.stringify(await m.get(s.id))).not.toContain('hunter2');
  });

  it('keeps the previous channel list when a re-sync fails', async () => {
    const routes: Record<string, Uint8Array | number> = { 'https://provider.test/': fx('provider-playlist.m3u') };
    const m = manager(provider(routes).fetch);
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://provider.test/list.m3u', declaredAuthorized: true });
    await m.sync(s.id);
    routes['https://provider.test/'] = 500;
    await expect(m.sync(s.id)).rejects.toThrow();
    expect((await m.channels(s.id)).length).toBeGreaterThan(5);
  });

  it('validates input before storing anything', async () => {
    const m = manager(provider({}).fetch);
    await expect(m.add({ type: 'm3u-url', name: 'X', url: 'ftp://x', declaredAuthorized: true })).rejects.toThrow(/http/);
    await expect(m.add({ type: 'm3u-url', name: ' ', url: 'https://x', declaredAuthorized: true })).rejects.toThrow(/name/);
    await expect(m.add({ type: 'xtream', name: 'X', server: 'host', username: '', password: '', declaredAuthorized: true })).rejects.toThrow(/username/);
    await expect(m.add({ type: 'm3u-file', name: 'X', text: 'hello', declaredAuthorized: true })).rejects.toThrow(/No channels/);
    expect((await m.list()).length).toBe(1);
  });

  it('shares one run between concurrent syncs and removes all data on delete', async () => {
    const p = provider({ 'https://provider.test/': fx('provider-playlist.m3u') });
    const m = manager(p.fetch);
    const s = await m.add({ type: 'm3u-url', name: 'X', url: 'https://provider.test/list.m3u', declaredAuthorized: true });
    const [a, b] = [m.sync(s.id), m.sync(s.id)];
    expect(a).toBe(b);
    await a;
    await m.remove(s.id);
    expect(await m.channels(s.id)).toEqual([]);
    expect(await m.programmes(s.id)).toEqual([]);
    expect(await m.get(s.id)).toBeUndefined();
  });
});
