import {
  REDACTED, channelStats, classifyStreamBytes, diagnose, mapConcurrent, measureLatency, median, probeStream, redactText, redactUrl, sampleChannels,
  type Channel, type FetchLike, type ProbeResult,
} from '../src';

describe('redaction', () => {
  const secrets = ['jsmith', 'hunter2'];

  it('hides query values, user-info and Xtream credential path segments', () => {
    expect(redactUrl('http://xt.test:8080/player_api.php?username=jsmith&password=hunter2&action=get_live_streams', { secrets }))
      .toBe(`http://xt.test:8080/player_api.php?username=${REDACTED}&password=${REDACTED}&action=${REDACTED}`);
    expect(redactUrl('http://xt.test/live/jsmith/hunter2/101.m3u8')).toBe(`http://xt.test/live/${REDACTED}/${REDACTED}/101.m3u8`);
    expect(redactUrl('http://jsmith:hunter2@cdn.test/a.m3u8?token=abc#frag')).toBe(`http://${REDACTED}@cdn.test/a.m3u8?token=${REDACTED}#${REDACTED}`);
    // Usernames in other path shapes ("/{user}/{pass}/{id}") are hidden when they are known secrets.
    expect(redactUrl('http://xt.test/jsmith/hunter2/55', { secrets })).toBe(`http://xt.test/${REDACTED}/${REDACTED}/55`);
  });

  it('optionally hides the host', () => {
    expect(redactUrl('https://provider.example:8443/get.php?u=1', { hideHost: true })).toBe(`https://${REDACTED}/get.php?u=${REDACTED}`);
  });

  it('redacts URLs and literal (and URL-encoded) secrets in free text', () => {
    const text = 'Login as jsmith failed for http://h.test/get.php?username=jsmith&password=p%40ss and p@ss';
    const out = redactText(text, { secrets: ['jsmith', 'p@ss'] });
    expect(out).not.toMatch(/jsmith|p@ss|p%40ss/);
    expect(out).toContain('http://h.test/get.php?username=•••&password=•••');
  });

  it('leaves non-URLs intact except secrets', () => {
    expect(redactUrl('not a url with hunter2', { secrets })).toBe(`not a url with ${REDACTED}`);
  });
});

const ch = (i: number, group: string, url = `http://h.test/${i}.m3u8`): Channel => ({ key: `k${i}`, epgId: '', name: `C ${i}`, group, url });

describe('playlist statistics and sampling', () => {
  it('counts invalid URLs, unsupported schemes and duplicates', () => {
    const list = [ch(1, 'A'), ch(2, 'A', 'rtmp://h/live'), ch(3, 'A', 'udp://@239.0.0.1:1234'), ch(4, 'B', 'not a url'), { ...ch(5, 'A'), name: 'C 1' }, ch(6, 'B', 'http://h.test/1.m3u8')];
    expect(channelStats(list)).toEqual({ total: 6, withoutHttpUrl: 3, unsupportedScheme: 2, duplicates: 2, groups: 2 });
  });

  it('samples at most 20 channels, stratified across groups, deterministically', () => {
    const list = [...Array.from({ length: 100 }, (_, i) => ch(i, 'Big')), ...Array.from({ length: 3 }, (_, i) => ch(100 + i, 'Small')), ch(200, 'Tiny')];
    const s = sampleChannels(list);
    expect(s).toHaveLength(20);
    expect(new Set(s.map((x) => x.group))).toEqual(new Set(['Big', 'Small', 'Tiny']));
    expect(s.filter((x) => x.group === 'Small')).toHaveLength(3);
    expect(sampleChannels(list)).toEqual(s);
    expect(sampleChannels(list.slice(0, 5))).toHaveLength(5);
  });

  it('runs work with bounded concurrency', async () => {
    let inFlight = 0, peak = 0;
    const out = await mapConcurrent(Array.from({ length: 12 }, (_, i) => i), 4, async (i) => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      return i * 2;
    });
    expect(peak).toBe(4);
    expect(out).toEqual(Array.from({ length: 12 }, (_, i) => i * 2));
  });
});

describe('stream probes (fake fetch)', () => {
  const ts = new Uint8Array(376); ts[0] = 0x47; ts[188] = 0x47;

  it('classifies content by its first bytes', () => {
    expect(classifyStreamBytes(new TextEncoder().encode('﻿#EXTM3U\n#EXT-X-VERSION:3'))).toBe('hls');
    expect(classifyStreamBytes(ts)).toBe('ts');
    expect(classifyStreamBytes(new TextEncoder().encode('FLV\x01'))).toBe('other-media');
    expect(classifyStreamBytes(new TextEncoder().encode('<html>blocked</html>'), 'text/html')).toBe('unknown');
  });

  it('maps statuses and errors, sends a Range header and never reads the whole stream', async () => {
    const seen: (Record<string, string> | undefined)[] = [];
    let pulled = 0;
    const endless: FetchLike = async (_u, init) => {
      seen.push(init?.headers);
      return new Response(new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(ts); } }), { status: 206, headers: { 'content-type': 'video/mp2t' } });
    };
    expect(await probeStream('http://h.test/1.ts', { fetch: endless })).toMatchObject({ outcome: 'ts', status: 206, contentType: 'video/mp2t' });
    expect(seen[0]).toEqual({ Range: 'bytes=0-2047' });
    expect(pulled).toBeLessThan(10);
    const status = (s: number): FetchLike => async () => new Response('x', { status: s });
    expect((await probeStream('http://h/x', { fetch: status(403) })).outcome).toBe('auth');
    expect((await probeStream('http://h/x', { fetch: status(404) })).outcome).toBe('not-found');
    expect((await probeStream('http://h/x', { fetch: status(502) })).outcome).toBe('server');
    expect((await probeStream('http://h/x', { fetch: async () => new Response('<html>') })).outcome).toBe('unknown-content');
    expect((await probeStream('http://h/x', { fetch: () => Promise.reject(new TypeError('Failed')) })).outcome).toBe('network');
    const hang: FetchLike = (_u, init) => new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('a', 'AbortError'))));
    expect((await probeStream('http://h/x', { fetch: hang, timeoutMs: 10 })).outcome).toBe('timeout');
    expect((await probeStream('rtmp://h/live', { fetch: status(200) })).outcome).toBe('unsupported-scheme');
  });

  it('cancels', async () => {
    const ctrl = new AbortController();
    const hang: FetchLike = (_u, init) => new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('a', 'AbortError'))));
    const p = probeStream('http://h/x', { fetch: hang, signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('measures latency as the median of 3 answers', async () => {
    let t = 0;
    const times = [120, 40, 80];
    let i = 0;
    const f: FetchLike = async () => { t += times[i++]!; return new Response('', { status: 404 }); };
    const r = await measureLatency('http://h/', { fetch: f, now: () => t });
    expect(r).toMatchObject({ medianMs: 80, samples: [120, 40, 80], status: 404 });
    const down = await measureLatency('http://h/', { fetch: () => Promise.reject(new TypeError('x')) });
    expect(down).toMatchObject({ samples: [], error: 'network' });
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('verdict', () => {
  const ok = (n: number, outcome: ProbeResult['outcome'] = 'hls') => Array.from({ length: n }, () => ({ outcome }));

  it('everything fine → no verdicts', () => {
    expect(diagnose({ server: { reachable: true }, login: { ok: true }, playlist: { ok: true }, probes: ok(10), epg: { reachable: true, matched: 5, matchedWithNow: 5, matchedPercent: 90 } })).toEqual([]);
  });

  it('device offline, or every request unanswered → connectivity, nothing else', () => {
    expect(diagnose({ deviceOffline: true, server: { reachable: false } })).toEqual([{ category: 'connectivity', code: 'device-offline', severity: 'error' }]);
    expect(diagnose({ server: { reachable: false, error: 'network' }, playlist: { ok: false, error: 'network' } }))
      .toEqual([{ category: 'connectivity', code: 'all-requests-failed', severity: 'error' }]);
  });

  it('server errors are the provider’s, never the player’s', () => {
    const v = diagnose({ server: { reachable: true }, playlist: { ok: true }, probes: [...ok(4, 'server'), ...ok(2, 'not-found'), ...ok(4)] });
    expect(v).toEqual([{ category: 'provider', code: 'streams-failing', severity: 'error', params: { count: 6, total: 10 } }]);
    expect(v.some((x) => x.category === 'player')).toBe(false);
    expect(diagnose({ server: { reachable: true }, playlist: { ok: false, error: 'server' } })[0]).toMatchObject({ category: 'provider', code: 'server-error' });
    expect(diagnose({ server: { reachable: true }, playlist: { ok: false, error: 'not-found' } })[0]).toMatchObject({ category: 'provider', code: 'server-not-found' });
  });

  it('authentication: rejected credentials, expired account, connection limit', () => {
    expect(diagnose({ server: { reachable: true }, login: { ok: false, error: 'auth' } })).toEqual([{ category: 'auth', code: 'credentials-rejected', severity: 'error' }]);
    expect(diagnose({ server: { reachable: true }, login: { ok: false, error: 'expired' } })[0]!.code).toBe('account-expired');
    const v = diagnose({ server: { reachable: true }, login: { ok: true, activeConnections: 1, maxConnections: 1 }, probes: ok(3, 'auth') });
    expect(v[0]).toMatchObject({ category: 'auth', code: 'connection-limit' });
    expect(diagnose({ server: { reachable: true }, login: { ok: true, activeConnections: 0, maxConnections: 2 }, probes: ok(3, 'auth') })[0]).toMatchObject({ category: 'provider', code: 'streams-denied' });
  });

  it('playlist problems: not a playlist, empty, invalid URLs, duplicates, low guide match', () => {
    expect(diagnose({ server: { reachable: true }, playlist: { ok: false, error: 'invalid-playlist' } })[0]).toMatchObject({ category: 'playlist', code: 'not-a-playlist' });
    expect(diagnose({ server: { reachable: true }, playlist: { ok: false, error: 'empty' } })[0]).toMatchObject({ category: 'playlist', code: 'playlist-empty' });
    const v = diagnose({ server: { reachable: true }, playlist: { ok: true }, stats: { total: 10, withoutHttpUrl: 3, unsupportedScheme: 1, duplicates: 2, groups: 1 }, probes: ok(5), epg: { reachable: true, matchedPercent: 20, matched: 2, matchedWithNow: 2 } });
    expect(v.map((x) => [x.category, x.code])).toEqual([
      ['playlist', 'invalid-urls'], ['player', 'unsupported-scheme'], ['playlist', 'duplicates'], ['playlist', 'epg-low-match'],
    ]);
  });

  it('player/format: only when the server answered with something not recognised', () => {
    const v = diagnose({ server: { reachable: true }, playlist: { ok: true }, probes: [...ok(8), ...ok(2, 'unknown-content')] });
    expect(v).toEqual([{ category: 'player', code: 'unknown-content', severity: 'warning', params: { count: 2, total: 10 } }]);
  });

  it('inconclusive when streams get no answer while the server does, or nothing could be tested', () => {
    expect(diagnose({ server: { reachable: true }, playlist: { ok: true }, probes: ok(5, 'network') })[0]).toMatchObject({ category: 'inconclusive', code: 'streams-unreachable', severity: 'error' });
    expect(diagnose({ server: { reachable: true }, playlist: { ok: true }, probes: ok(3, 'unsupported-scheme') })).toContainEqual({ category: 'inconclusive', code: 'no-streams-tested', severity: 'info' });
  });

  it('guide: unreachable (provider) and no current programmes (time-zone suspicion)', () => {
    expect(diagnose({ server: { reachable: true }, playlist: { ok: true }, epg: { reachable: false, error: 'server' } })[0]).toMatchObject({ category: 'provider', code: 'epg-unreachable' });
    expect(diagnose({ server: { reachable: true }, playlist: { ok: true }, epg: { reachable: true, matched: 10, matchedWithNow: 0, matchedPercent: 100 } })[0]).toMatchObject({ code: 'epg-no-current-programmes' });
  });
});
