import { NetworkFailure, parseXtreamLink, SourceError, XtreamClient, fetchBytes, toSourceError, withRetry, xtreamApiUrl, xtreamLiveUrl, xtreamM3UUrl, type FetchLike } from '../src';

const respond = (body: BodyInit | null, init?: ResponseInit): FetchLike => async () => new Response(body, init);
const err = (p: Promise<unknown>) => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => e as SourceError);

describe('fetchBytes error taxonomy', () => {
  it.each([
    [401, 'auth', 'http-auth'],
    [403, 'auth', 'http-auth'],
    [404, 'not-found', 'http-not-found'],
    [410, 'not-found', 'http-not-found'],
    [500, 'server', 'http-server'],
    [503, 'server', 'http-server'],
    [429, 'server', 'http-server'],
    [418, 'unknown', 'http-other'],
  ])('HTTP %i → %s', async (status, code, reason) => {
    const e = await err(fetchBytes('http://p.test/x', { fetch: respond('no', { status }) }));
    expect(e).toBeInstanceOf(SourceError);
    expect(e).toMatchObject({ code, reason, status, params: { status } });
    expect(e.message).not.toContain('p.test');
  });

  it('marks network and server failures as transient, the rest not', async () => {
    const net = await err(fetchBytes('http://p.test/x', { fetch: () => Promise.reject(new TypeError('Failed to fetch')) }));
    expect(net).toMatchObject({ code: 'network', reason: 'unreachable', transient: true });
    expect((await err(fetchBytes('http://p.test/x', { fetch: respond('', { status: 502 }) }))).transient).toBe(true);
    expect((await err(fetchBytes('http://p.test/x', { fetch: respond('', { status: 401 }) }))).transient).toBe(false);
  });

  it('times out while waiting for headers', async () => {
    const hang: FetchLike = (_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const e = await err(fetchBytes('http://p.test/x', { fetch: hang, timeoutMs: 20 }));
    expect(e).toMatchObject({ kind: 'timeout', code: 'network', reason: 'timeout' });
  });

  it('times out while the body is still downloading (slow provider)', async () => {
    const slowBody: FetchLike = async (_u, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('#EXTM3U\n'));
          init?.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(stream);
    };
    const e = await err(fetchBytes('http://p.test/x', { fetch: slowBody, timeoutMs: 30 }));
    expect(e).toMatchObject({ code: 'network', reason: 'timeout' });
  });

  it('cancels with the caller signal (before and during the request)', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    expect(await err(fetchBytes('http://p.test/x', { fetch: respond('x'), signal: ctrl.signal }))).toMatchObject({ code: 'cancelled' });
    const c2 = new AbortController();
    const hang: FetchLike = (_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    const p = err(fetchBytes('http://p.test/x', { fetch: hang, signal: c2.signal }));
    c2.abort();
    expect(await p).toMatchObject({ code: 'cancelled', transient: false });
  });

  it('follows redirects transparently, and reports an unfollowable redirect as a server problem', async () => {
    // The platform fetch follows redirects; the final response is what we see.
    const followed: FetchLike = async () => Object.defineProperty(new Response('#EXTM3U'), 'redirected', { value: true });
    expect(new TextDecoder().decode(await fetchBytes('http://p.test/x', { fetch: followed }))).toBe('#EXTM3U');
    const raw = await err(fetchBytes('http://p.test/x', { fetch: respond(null, { status: 302, headers: { location: 'http://elsewhere/' } }) }));
    expect(raw).toMatchObject({ code: 'server', reason: 'http-redirect', status: 302 });
  });

  it('wraps unknown errors and abort errors', () => {
    expect(toSourceError(new Error('boom'))).toMatchObject({ code: 'unknown', message: 'boom' });
    expect(toSourceError(new DOMException('x', 'AbortError'))).toMatchObject({ code: 'cancelled' });
    expect(new SourceError('invalid', 'x').toInfo()).toEqual({ code: 'invalid-playlist', reason: 'unexpected-response', message: 'x' });
  });
});

describe('withRetry', () => {
  it('retries transient errors with exponential backoff, then gives up', async () => {
    const waits: number[] = [];
    let calls = 0;
    const e = await err(withRetry(async () => { calls++; throw new SourceError('http', '503', 503); }, { attempts: 3, baseDelayMs: 100, wait: async (ms) => { waits.push(ms); } }));
    expect(e.code).toBe('server');
    expect(calls).toBe(3);
    expect(waits).toEqual([100, 200]);
  });

  it('does not retry auth or invalid answers, and succeeds after a transient failure', async () => {
    let calls = 0;
    await err(withRetry(async () => { calls++; throw new SourceError('auth', 'no', 401); }, { wait: async () => {} }));
    expect(calls).toBe(1);
    let n = 0;
    expect(await withRetry(async () => { if (n++ === 0) throw new SourceError('network', 'x'); return 'ok'; }, { wait: async () => {} })).toBe('ok');
  });
});

describe('Xtream credentials and account states', () => {
  const creds = { server: 'https://xt.test:8443/', username: 'jo ão+1', password: 'p&ss=w#rd/%?ç' };

  it('URL-encodes special characters in every URL form', () => {
    const api = new URL(xtreamApiUrl(creds, 'get_live_streams'));
    expect(api.searchParams.get('username')).toBe('jo ão+1');
    expect(api.searchParams.get('password')).toBe('p&ss=w#rd/%?ç');
    expect(api.searchParams.get('action')).toBe('get_live_streams');
    const m3u = new URL(xtreamM3UUrl(creds));
    expect(m3u.searchParams.get('password')).toBe('p&ss=w#rd/%?ç');
    const live = xtreamLiveUrl(creds, 7);
    expect(live).toBe('https://xt.test:8443/live/jo%20%C3%A3o%2B1/p%26ss%3Dw%23rd%2F%25%3F%C3%A7/7.m3u8');
    expect(new URL(live).pathname.split('/').length).toBe(5); // no extra path segments
  });

  it.each([
    ['auth=0', '{"user_info":{"auth":0}}', 'auth', 'credentials-rejected'],
    ['status Expired', '{"user_info":{"username":"u","auth":1,"status":"Expired","exp_date":null}}', 'expired', 'account-status'],
    ['status Banned', '{"user_info":{"username":"u","auth":1,"status":"Banned"}}', 'expired', 'account-status'],
    ['exp_date in the past', '{"user_info":{"username":"u","auth":1,"status":"Active","exp_date":"1700000000"}}', 'expired', 'account-expired'],
    ['garbage body', '\u0000\u0001garbage', 'invalid-playlist', 'not-xtream'],
    ['HTML login page', '<!doctype html><title>Login</title>', 'invalid-playlist', 'not-xtream'],
  ])('login: %s → %s', async (_l, body, code, reason) => {
    const e = await err(new XtreamClient(creds, { fetch: respond(body), now: () => Date.parse('2026-12-03T00:00:00Z') }).login());
    expect(e).toMatchObject({ code, reason });
  });

  it('keeps the server time zone from the login answer', async () => {
    const body = '{"user_info":{"username":"u","auth":1,"status":"Active","exp_date":null,"allowed_output_formats":["m3u8"]},"server_info":{"timezone":"America/Sao_Paulo"}}';
    expect((await new XtreamClient(creds, { fetch: respond(body) }).login()).timezone).toBe('America/Sao_Paulo');
  });
});

describe('native network failures (Android shell)', () => {
  const throwing = (f: NetworkFailure): FetchLike => async () => { throw f; };
  it('names the real cause instead of the browser CORS guess, without credentials', async () => {
    const dns = await err(fetchBytes('https://typo.example/player_api.php?username=u&password=secret', { fetch: throwing(new NetworkFailure('dns')) }));
    expect(dns).toMatchObject({ code: 'network', reason: 'dns', params: { host: 'typo.example' } });
    expect(JSON.stringify(dns.toInfo())).not.toContain('secret');
    expect((await err(fetchBytes('https://x/', { fetch: throwing(new NetworkFailure('tls')) }))).reason).toBe('tls');
    expect((await err(fetchBytes('https://x/', { fetch: throwing(new NetworkFailure('refused')) }))).reason).toBe('refused');
    expect((await err(fetchBytes('https://x/', { fetch: throwing(new NetworkFailure('timeout')) }))).code).toBe('network');
    expect((await err(fetchBytes('https://x/', { fetch: throwing(new NetworkFailure('timeout')) }))).reason).toBe('timeout');
    expect((await err(fetchBytes('https://x/', { fetch: throwing(new NetworkFailure('other')) }))).reason).toBe('no-answer');
    // A plain browser TypeError is still ambiguous (CORS or network).
    expect((await err(fetchBytes('https://x/', { fetch: async () => { throw new TypeError('Failed to fetch'); } }))).reason).toBe('unreachable');
  });
});

describe('parseXtreamLink', () => {
  it('extracts server, username and password from provider links', () => {
    expect(parseXtreamLink('http://tv.example:8080/get.php?username=ana&password=p%40ss&type=m3u_plus&output=ts'))
      .toEqual({ server: 'http://tv.example:8080', username: 'ana', password: 'p@ss' });
    expect(parseXtreamLink(' https://tv.example/panel/player_api.php?username=a&password=b '))
      .toEqual({ server: 'https://tv.example/panel', username: 'a', password: 'b' });
    expect(parseXtreamLink('tv.example:8000/get.php?username=a&password=b')).toEqual({ server: 'http://tv.example:8000', username: 'a', password: 'b' });
    expect(parseXtreamLink('http://tv.example:8080/live/ana/secret/123.ts')).toEqual({ server: 'http://tv.example:8080', username: 'ana', password: 'secret' });
  });
  it('ignores plain addresses and ordinary playlists', () => {
    expect(parseXtreamLink('http://tv.example:8080')).toBeUndefined();
    expect(parseXtreamLink('https://lists.example/my.m3u')).toBeUndefined();
    expect(parseXtreamLink('http://x/get.php?username=a')).toBeUndefined();
    expect(parseXtreamLink('')).toBeUndefined();
  });
});

describe('M3U entries without #EXTINF', () => {
  it('never use the stream URL (with credentials) as the channel name or key', async () => {
    const { parseM3U, normalizeChannels } = await import('../src');
    const { channels: raw } = parseM3U('#EXTM3U\nhttp://tv.example:8080/live/ana/s3cret/123.ts?token=abc\n');
    const [c] = normalizeChannels(raw, { sourceId: 'src-1' });
    expect(c!.name).toBe('123.ts');
    expect(JSON.stringify({ name: c!.name, key: c!.key })).not.toMatch(/s3cret|ana|token/);
  });
});
