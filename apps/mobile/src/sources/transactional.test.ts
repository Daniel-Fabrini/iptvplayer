import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SourceError, type FetchLike, type SourceRecord } from '@nexus/core';
import { SourceManager, validateBackupItem } from './SourceManager';
import { runGuideJob } from './guide';
import { idb } from '../storage/idb';
import { channelPrefs } from '../state/channelPrefs';

const fx = (name: string) => readFileSync(join(__dirname, '../../../../packages/core/fixtures', name));
const NOW = Date.parse('2026-12-03T18:15:00Z');
const PLAYLIST = fx('provider-playlist.m3u');
const GUIDE = fx('guide.xml');

type Body = Uint8Array | string | number | (() => Promise<Response>) | Error;
/** Mutable fake provider: route prefixes → body | HTTP status | custom response | thrown error. */
function provider(routes: Record<string, Body>) {
  const calls: string[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new TypeError('Failed to fetch');
    const body = hit[1];
    if (body instanceof Error) throw body;
    if (typeof body === 'function') return body();
    if (typeof body === 'number') return new Response('nope', { status: body });
    void init;
    return new Response(body as BodyInit);
  };
  return { fetch, calls, routes };
}

const hang = (signalOf: { signal?: AbortSignal }) => new Promise<Response>((_r, reject) => signalOf.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

const make = (fetch: FetchLike, extra: Partial<ConstructorParameters<typeof SourceManager>[0]> = {}) =>
  new SourceManager({ fetch, now: () => NOW, parseGuide: async (j) => runGuideJob(j), timeoutMs: 50, guideTimeoutMs: 50, ...extra });

/** A new manager instance: reads what is really stored (no in-memory cache). */
const fresh = () => make(async () => { throw new TypeError('offline'); });

const M3U_URL = 'https://provider.test/get.php?username=u&password=p';
const EPG_URL = 'https://epg.example.com/guide.xml.gz';

async function syncedM3U() {
  const p = provider({ 'https://provider.test/': PLAYLIST, [EPG_URL]: GUIDE });
  const m = make(p.fetch);
  const s = await m.add({ type: 'm3u-url', name: 'P', url: M3U_URL, declaredAuthorized: true });
  const first = await m.sync(s.id);
  expect(first.status).toBe('ok');
  const snapshot = { channels: await m.channels(s.id), programmes: await m.programmes(s.id), record: first };
  expect(snapshot.channels.length).toBeGreaterThan(5);
  expect(snapshot.programmes.length).toBeGreaterThan(0);
  return { m, p, id: s.id, snapshot };
}

describe('Transactional sync: a failed re-sync never replaces or deletes stored data', () => {
  it.each([
    ['HTTP 401', 401, 'auth'],
    ['HTTP 403', 403, 'auth'],
    ['HTTP 404', 404, 'not-found'],
    ['HTTP 500', 500, 'server'],
    ['garbage body', '\u0000\u0001\u0002 not a playlist', 'invalid-playlist'],
    ['HTML login page', '<!doctype html><title>Login</title>', 'invalid-playlist'],
    ['empty playlist', '#EXTM3U\n', 'empty'],
    ['entries without stream addresses', '#EXTM3U\n#EXTINF:-1,A\nnot a url\n', 'invalid-playlist'],
    ['offline / DNS / CORS', new TypeError('Failed to fetch'), 'network'],
    ['unfollowable redirect', 302, 'server'],
  ] as const)('%s → %s; channels and guide kept', async (_label, body, code) => {
    const { m, p, id, snapshot } = await syncedM3U();
    p.routes['https://provider.test/'] = body;
    const err = (await m.sync(id).then(() => undefined, (e: unknown) => e)) as SourceError;
    expect(err).toBeInstanceOf(SourceError);
    expect(err.code).toBe(code);
    expect(await fresh().channels(id)).toEqual(snapshot.channels);
    expect(await m.programmes(id)).toEqual(snapshot.programmes);
    const rec = (await m.get(id))!;
    expect(rec).toMatchObject({ status: 'error', errorInfo: { code }, channelCount: snapshot.record.channelCount, lastSyncAt: NOW, epgProgrammeCount: snapshot.record.epgProgrammeCount });
    expect(JSON.stringify(rec)).not.toContain('password=p');
  });

  it('timeout while the playlist downloads → network/timeout; data kept', async () => {
    const { p, id, snapshot } = await syncedM3U();
    // fetchBytes' own timer aborts the hanging request.
    const slow: FetchLike = (url, init) => (url.startsWith('https://provider.test/') ? hang(init ?? {}) : p.fetch(url, init));
    const m2 = make(slow);
    const err = await m2.sync(id).catch((e: SourceError) => e);
    expect(err).toMatchObject({ code: 'network', reason: 'timeout' });
    expect(await fresh().channels(id)).toEqual(snapshot.channels);
  });

  it('follows redirects (final answer is a playlist)', async () => {
    const redirected: FetchLike = async (url) => (url.startsWith('https://provider.test/')
      ? Object.defineProperty(new Response(PLAYLIST as BodyInit), 'redirected', { value: true })
      : new Response(GUIDE as BodyInit));
    const m = make(redirected);
    const s = await m.add({ type: 'm3u-url', name: 'P', url: M3U_URL, declaredAuthorized: true });
    expect((await m.sync(s.id)).status).toBe('ok');
  });

  it('a failed guide keeps the previous guide AND the channels’ guide links', async () => {
    const { m, p, id, snapshot } = await syncedM3U();
    const linked = snapshot.channels.find((c) => c.name.includes('SPORT TV 1'))!;
    expect(linked.epgId).toBe('SportTV1.pt'); // matched case-insensitively by the guide
    p.routes[EPG_URL] = 503;
    const r = await m.sync(id);
    expect(r).toMatchObject({ status: 'ok', epgStatus: 'error', epgErrorInfo: { code: 'server' }, epgProgrammeCount: snapshot.record.epgProgrammeCount });
    expect(await m.programmes(id)).toEqual(snapshot.programmes);
    expect((await m.channels(id)).find((c) => c.key === linked.key)!.epgId).toBe('SportTV1.pt');
  });

  it('a guide that parses to zero programmes does not replace a good one', async () => {
    const { m, p, id, snapshot } = await syncedM3U();
    p.routes[EPG_URL] = '<?xml version="1.0"?><tv></tv>';
    const r = await m.sync(id);
    expect(r.epgStatus).toBe('error');
    expect(await m.programmes(id)).toEqual(snapshot.programmes);
  });

  it('cancelling mid-way (during the guide download) writes nothing and restores the previous state', async () => {
    const { m, p, id, snapshot } = await syncedM3U();
    p.routes['https://provider.test/'] = '#EXTM3U url-tvg="https://epg.example.com/guide.xml.gz"\n#EXTINF:-1 tvg-id="new",Brand new\nhttp://h/new.m3u8\n';
    let release!: () => void;
    const reached = new Promise<void>((r) => { release = r; });
    const slowGuide: FetchLike = (url, init) => {
      if (url.startsWith(EPG_URL)) { release(); return hang(init ?? {}); }
      return p.fetch(url, init);
    };
    const m2 = make(slowGuide, { guideTimeoutMs: 10_000 });
    const run = m2.sync(id);
    await reached;
    expect(m2.syncPhase(id)).toBe('guide');
    m2.cancel(id);
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(await fresh().channels(id)).toEqual(snapshot.channels); // "Brand new" never stored
    expect((await m.get(id))!).toMatchObject({ status: 'ok', channelCount: snapshot.record.channelCount });
    expect((await m.get(id))!.errorInfo).toBeUndefined();
  });

  it('an external AbortSignal cancels too', async () => {
    const { id, snapshot, p } = await syncedM3U();
    const ctrl = new AbortController();
    const m2 = make((url, init) => (url.startsWith('https://provider.test/') ? hang(init ?? {}) : p.fetch(url, init)), { timeoutMs: 10_000 });
    const run = m2.sync(id, { signal: ctrl.signal });
    ctrl.abort();
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(await fresh().channels(id)).toEqual(snapshot.channels);
  });

  it('survives a restart in the middle of a sync: stored data intact, status not stuck on "syncing"', async () => {
    const { id, snapshot } = await syncedM3U();
    // The app was killed after the run marked the source as syncing.
    const rec = await idb.get<SourceRecord>('sources', id);
    await idb.set('sources', id, { ...rec!, status: 'syncing' });
    const afterRestart = make(provider({}).fetch);
    expect((await afterRestart.get(id))!.status).toBe('ok');
    expect(await afterRestart.channels(id)).toEqual(snapshot.channels);
    expect(await afterRestart.programmes(id)).toEqual(snapshot.programmes);
  });

  it('removing a source while it syncs never brings its data back', async () => {
    const { p, id } = await syncedM3U();
    const m2 = make((url, init) => (url.startsWith('https://provider.test/') ? hang(init ?? {}) : p.fetch(url, init)), { timeoutMs: 10_000 });
    const run = m2.sync(id).catch((e: unknown) => e);
    await m2.remove(id);
    await run;
    expect(await m2.get(id)).toBeUndefined();
    expect(await fresh().channels(id)).toEqual([]);
  });
});

const API = 'http://provider.test/player_api.php?username=u&password=hunter2';
function xtreamRoutes(): Record<string, Body> {
  return {
    [`${API}&action=get_live_categories`]: fx('xtream-live-categories.json'),
    [`${API}&action=get_live_streams`]: fx('xtream-live-streams.json'),
    [`${API}&action=get_vod_categories`]: '[]',
    [`${API}&action=get_vod_streams`]: JSON.stringify([{ stream_id: 1, name: 'Film', container_extension: 'mp4' }]),
    [`${API}&action=get_series_categories`]: '[]',
    [`${API}&action=get_series`]: '[]',
    [API]: fx('xtream-user.json'),
    'http://provider.test/xmltv.php': GUIDE,
  };
}

describe('Transactional sync: Xtream', () => {
  async function synced() {
    const p = provider(xtreamRoutes());
    const m = make(p.fetch);
    const s = await m.add({ type: 'xtream', name: 'X', server: 'provider.test', username: 'u', password: 'hunter2', declaredAuthorized: true });
    const r = await m.sync(s.id);
    expect(r).toMatchObject({ status: 'ok', vodCount: 1, account: { timezone: 'Europe/Lisbon' } });
    return { m, p, id: s.id, channels: await m.channels(s.id), media: await m.media(s.id) };
  }

  it.each([
    ['auth=0', '{"user_info":{"auth":0}}', 'auth'],
    ['expired account', '{"user_info":{"username":"u","auth":1,"status":"Expired"}}', 'expired'],
    ['garbage body', 'garbage', 'invalid-playlist'],
    ['HTTP 500', 500, 'server'],
  ] as const)('login %s → %s; channels and VOD kept', async (_l, body, code) => {
    const { m, p, id, channels, media } = await synced();
    p.routes[API] = body;
    await expect(m.sync(id)).rejects.toMatchObject({ code });
    expect(await fresh().channels(id)).toEqual(channels);
    expect(await fresh().media(id)).toEqual(media);
    expect((await m.get(id))!.status).toBe('error');
  });

  it('a failing or empty VOD catalogue never wipes the stored one', async () => {
    const { m, p, id, media } = await synced();
    p.routes[`${API}&action=get_vod_streams`] = 500;
    expect((await m.sync(id)).vodCount).toBe(1);
    p.routes[`${API}&action=get_vod_streams`] = '[]';
    expect((await m.sync(id)).vodCount).toBe(1);
    expect(await fresh().media(id)).toEqual(media);
  });

  it('URL-encodes special characters in credentials end to end', async () => {
    const user = 'jo ão&x', pass = 'p&ss=w#rd/%?+';
    const p = provider({});
    const seen: string[] = [];
    const f: FetchLike = async (url) => {
      seen.push(url);
      const u = new URL(url);
      if (u.pathname === '/player_api.php' && u.searchParams.get('username') === user && u.searchParams.get('password') === pass) {
        const action = u.searchParams.get('action');
        if (!action) return new Response(fx('xtream-user.json') as BodyInit);
        if (action === 'get_live_streams') return new Response(fx('xtream-live-streams.json') as BodyInit);
        return new Response('[]');
      }
      return p.fetch(url);
    };
    const m = make(f);
    const s = await m.add({ type: 'xtream', name: 'X', server: 'https://xt.test:8443', username: user, password: pass, declaredAuthorized: true });
    const r = await m.sync(s.id);
    expect(r.status).toBe('ok');
    const [first] = await m.channels(s.id);
    expect(first!.url).toBe(`https://xt.test:8443/live/${encodeURIComponent(user)}/${encodeURIComponent(pass)}/101.m3u8`);
    expect(first!.catchup).toMatchObject({ type: 'xtream', days: 3, tz: 'Europe/Lisbon' });
    expect(seen.every((u) => !u.includes(pass))).toBe(true); // never sent raw
  });
});

describe('Guide settings', () => {
  it('guide-only refresh, custom URL (validated), "no guide" and the time correction', async () => {
    const { m, p, id, snapshot } = await syncedM3U();
    await expect(m.updateGuide(id, { epgUrl: 'ftp://x/guide.xml' })).rejects.toMatchObject({ code: 'invalid-input' });
    p.routes['https://other.test/guide.xml'] = GUIDE;
    await m.updateGuide(id, { guideMode: 'custom', epgUrl: 'https://other.test/guide.xml' });
    expect(await m.guideUrl(id)).toBe('https://other.test/guide.xml');
    const before = p.calls.length;
    const r = await m.syncGuide(id);
    expect(r.epgStatus).toBe('ok');
    expect(p.calls.slice(before)).toEqual(['https://other.test/guide.xml']); // the playlist was not downloaded again
    expect(await fresh().channels(id)).toEqual(snapshot.channels);
    expect((await m.guideChannels(id)).length).toBeGreaterThan(0);

    await m.updateGuide(id, { epgTimeShiftMinutes: 75 }); // clamps to 30-minute steps
    expect((await m.get(id))!.settings?.epgTimeShiftMinutes).toBe(90);
    const shifted = await m.programmes(id);
    expect(shifted[0]!.start - snapshot.programmes[0]!.start).toBe(90 * 60_000);
    await m.updateGuide(id, { epgTimeShiftMinutes: -9999 });
    expect((await m.get(id))!.settings?.epgTimeShiftMinutes).toBe(-720);

    await m.updateGuide(id, { guideMode: 'none' });
    const n = p.calls.length;
    expect((await m.sync(id)).epgStatus).toBe('none');
    expect(p.calls.slice(n).some((u) => u.includes('guide'))).toBe(false);
  });

  it('keeps programmes of manually mapped guide channels on the next download', async () => {
    const { m, p, id } = await syncedM3U();
    p.routes[EPG_URL] = GUIDE.toString().replace('</tv>', '<programme start="20261203180000 +0000" stop="20261203190000 +0000" channel="canalplus.fr"><title>Mapped</title></programme></tv>');
    await m.syncGuide(id);
    expect((await m.guideChannels(id)).map((g) => g.id)).toContain('canalplus.fr');
    expect((await m.programmes(id)).some((x) => x.channelId === 'canalplus.fr')).toBe(false); // nothing matches it
    const target = (await m.channels(id)).find((c) => c.name === 'Gloob Kids')!;
    channelPrefs.setEpgMapping(id, target.key, 'canalplus.fr');
    await m.syncGuide(id);
    expect((await m.programmes(id)).some((x) => x.channelId === 'canalplus.fr')).toBe(true);
    channelPrefs.forget(id);
  });
});

describe('Connection details and backup', () => {
  it('updates connection details (validated, sealed)', async () => {
    const m = make(provider({}).fetch);
    const s = await m.add({ type: 'xtream', name: 'X', server: 'old.test', username: 'u', password: 'old', declaredAuthorized: true });
    await expect(m.updateConnection(s.id, { type: 'xtream', server: 'new.test', username: 'u', password: '' })).rejects.toMatchObject({ code: 'invalid-input' });
    const r = await m.updateConnection(s.id, { type: 'xtream', server: 'https://new.test', username: 'u2', password: 'n3w-Secret-Pass-9431' });
    expect(r).toMatchObject({ displayHost: 'new.test', transport: 'https' });
    expect(JSON.stringify(await idb.all('sources'))).not.toContain('n3w-Secret-Pass-9431');
  });

  it('exports without/with secrets (no demo) and imports in merge and replace modes', async () => {
    const m = make(provider({}).fetch);
    const a = await m.add({ type: 'xtream', name: 'X', server: 'xt.test', username: 'u', password: 'S3cr3t-Passw0rd-XYZ', declaredAuthorized: true });
    const fileSrc = await m.add({ type: 'm3u-file', name: 'File', text: '#EXTM3U\n#EXTINF:-1,One\nhttp://h/1.m3u8\n', declaredAuthorized: true });
    await m.sync(fileSrc.id); // stable, source-scoped keys
    await m.updateGuide(a.id, { epgTimeShiftMinutes: 60 });
    const plain = await m.exportForBackup({ includeSecrets: false });
    expect(plain.map((x) => x.type).sort()).toEqual(['m3u-file', 'xtream']);
    expect(JSON.stringify(plain)).not.toContain('S3cr3t-Passw0rd-XYZ');
    expect(plain.find((x) => x.type === 'xtream')!.settings.epgTimeShiftMinutes).toBe(60);
    expect(plain.find((x) => x.type === 'm3u-file')!.channels).toBeUndefined();
    const full = await m.exportForBackup({ includeSecrets: true });
    expect(full.find((x) => x.type === 'xtream')!.secret).toMatchObject({ type: 'xtream', username: 'u', password: 'S3cr3t-Passw0rd-XYZ' });
    expect(full.find((x) => x.type === 'm3u-file')!.channels).toHaveLength(1);

    // Merge into the same device: everything is a duplicate.
    expect(await m.importFromBackup(full, 'merge')).toMatchObject({ added: 0, skipped: 2 });

    // A fresh device.
    globalThis.indexedDB = new (await import('fake-indexeddb')).IDBFactory();
    idb._reset();
    const fresh = make(provider({}).fetch);
    const res = await fresh.importFromBackup([...full, { id: 'evil', name: 'E', type: 'xtream', authorization: { level: 'verified' }, secret: { type: 'xtream', server: 'javascript:alert(1)', username: 'u', password: 'p' } }, 'junk'], 'merge');
    expect(res).toMatchObject({ added: 3, skipped: 1 });
    const list = await fresh.list();
    const evil = list.find((s) => s.name === 'E')!;
    expect(evil).toMatchObject({ status: 'needs-credentials', authorization: { level: 'unverified' } }); // never "verified" from a file
    const x = list.find((s) => s.name === 'X')!;
    expect(x).toMatchObject({ status: 'never-synced', displayHost: 'xt.test', settings: { epgTimeShiftMinutes: 60 } });
    expect(res.idMap[a.id]).toBe(x.id);
    const file = list.find((s) => s.name === 'File')!;
    expect((await fresh.channels(file.id))[0]!.key.startsWith(`${file.id}:`)).toBe(true);
    // Without secrets: added as needing reconnection, never synced automatically.
    const noSecrets = await fresh.importFromBackup(plain, 'replace');
    expect(noSecrets.added).toBe(2);
    const after = await fresh.list();
    expect(after.filter((s) => s.type !== 'demo').map((s) => s.status)).toEqual(['needs-credentials', 'needs-credentials']);
    await expect(fresh.sync(after.find((s) => s.type === 'xtream')!.id)).rejects.toMatchObject({ reason: 'no-secret' });
  });

  it('validates backup items defensively', () => {
    expect(validateBackupItem(null)).toBeUndefined();
    expect(validateBackupItem({ id: 'a', name: 'n', type: 'demo' })).toBeUndefined();
    expect(validateBackupItem({ id: 'a', name: 'n', type: 'm3u-url', secret: { type: 'm3u-url', url: 'file:///etc/passwd' }, country: 'portugal' }))
      .toEqual({ id: 'a', name: 'n', type: 'm3u-url', enabled: true, authorization: { level: 'unverified' }, settings: {} });
  });
});
