import { SourceError, XtreamClient, normalizeChannels, type FetchLike } from '../src';
import { fixture } from './fixtures';

const creds = { server: 'provider.test', username: 'demo', password: 'p@ss' };

function mockFetch(routes: Record<string, string | (() => Response) | Error>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const action = new URL(url).searchParams.get('action') ?? 'login';
    const r = routes[action];
    if (r instanceof Error) throw r;
    if (typeof r === 'function') return r();
    if (r === undefined) return new Response('not found', { status: 404 });
    return new Response(r, { status: 200 });
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

describe('XtreamClient', () => {
  it('logs in and reads account state', async () => {
    const f = mockFetch({ login: fixture('xtream-user.json') });
    const acc = await new XtreamClient(creds, { fetch: f }).login();
    expect(acc).toMatchObject({ username: 'demo', status: 'Active', maxConnections: 2, isTrial: false, outputFormats: ['m3u8', 'ts'] });
    expect(acc.expiresAt).toBe(4102444800 * 1000);
    expect(f.calls[0]).toBe('http://provider.test/player_api.php?username=demo&password=p%40ss');
  });

  it.each([
    ['rejected credentials', '{"user_info":{"auth":0}}', 'auth'],
    ['empty array (some panels)', '[]', 'auth'],
    ['expired account', '{"user_info":{"username":"d","auth":1,"status":"Expired","exp_date":"1"}}', 'expired'],
    ['past expiry date', '{"user_info":{"username":"d","auth":1,"status":"Active","exp_date":"1000"}}', 'expired'],
    ['html instead of json', '<html>login</html>', 'invalid'],
  ])('maps %s to a SourceError', async (_label, body, kind) => {
    const err = await new XtreamClient(creds, { fetch: mockFetch({ login: body }) }).login().catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe(kind);
  });

  it('maps network/CORS failures, HTTP errors and timeouts', async () => {
    const net = await new XtreamClient(creds, { fetch: mockFetch({ login: new TypeError('Failed to fetch') }) }).login().catch((e) => e);
    expect(net.kind).toBe('network');
    const http = await new XtreamClient(creds, { fetch: mockFetch({ login: () => new Response('', { status: 503 }) }) }).login().catch((e) => e);
    expect(http).toMatchObject({ kind: 'http', status: 503 });
    const hang: FetchLike = (_u, init) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
    const to = await new XtreamClient(creds, { fetch: hang, timeoutMs: 20 }).login().catch((e) => e);
    expect(to.kind).toBe('timeout');
  });

  it('imports live channels with categories, logos, EPG ids and HLS URLs', async () => {
    const f = mockFetch({
      login: fixture('xtream-user.json'),
      get_live_categories: fixture('xtream-live-categories.json'),
      get_live_streams: fixture('xtream-live-streams.json'),
    });
    const client = new XtreamClient(creds, { fetch: f });
    const channels = await client.liveChannels(await client.login());
    expect(channels).toHaveLength(3); // nameless stream dropped
    expect(channels[0]).toMatchObject({
      name: 'SPORT TV 1 HD', number: 1, group: 'PT | Desporto', epgId: 'SportTV1.pt',
      logo: 'https://logos.example.com/stv1.png', url: 'http://provider.test/live/demo/p%40ss/101.m3u8',
    });
    expect(channels[0]!.catchup).toMatchObject({ type: 'xtream', days: 3 });
    expect(channels[1]!.catchup).toBeUndefined();
    expect(channels[1]).toMatchObject({ number: 2, logo: undefined, epgId: '', group: 'UK | News' });
    expect(channels[2]!.group).toBe('Kids');

    const norm = normalizeChannels(channels, { sourceId: 'x1' });
    expect(norm.map((c) => c.key)).toEqual(['x1:xt:101', 'x1:xt:102', 'x1:xt:103']);
    expect(norm[0]).toMatchObject({ country: 'PT', group: 'Desporto', category: 'sports' });
  });

  it('falls back to MPEG-TS when the account does not allow HLS', async () => {
    const f = mockFetch({ get_live_categories: '[]', get_live_streams: '[{"num":1,"name":"A","stream_id":5}]' });
    const ch = await new XtreamClient(creds, { fetch: f }).liveChannels({ username: 'd', status: 'Active', isTrial: false, activeConnections: 0, maxConnections: 1, outputFormats: ['ts'] });
    expect(ch[0]!.url.endsWith('/5.ts')).toBe(true);
  });

  it('decodes base64 short EPG', async () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64');
    const f = mockFetch({ get_short_epg: JSON.stringify({ epg_listings: [{ title: b64('Jornal das 8'), description: b64('Notícias'), start_timestamp: '1764784800', stop_timestamp: '1764788400' }] }) });
    const epg = await new XtreamClient(creds, { fetch: f }).shortEpg(101);
    expect(epg[0]).toEqual({ title: 'Jornal das 8', description: 'Notícias', start: 1764784800000, stop: 1764788400000 });
  });
});
