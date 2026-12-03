import { describe, it, expect } from 'vitest';
import { createRelay } from '../server.mjs';

const TOKEN = 'secret-token-123';

function setup(opts = {}) {
  let t = 1_000_000;
  const calls = [];
  let responder = opts.responder || (() => ({ status: 200, body: { matches: [{ id: 1, status: 'TIMED' }] } }));
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const r = await responder(url, init);
    if (r instanceof Error) throw r;
    return {
      status: r.status,
      headers: { get: (h) => (r.headers || {})[h.toLowerCase()] ?? null },
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    };
  };
  const relay = createRelay({ token: TOKEN, fetch, now: () => t, allowedOrigins: ['https://app.example'], ...opts.relay });
  async function req(url, { method = 'GET', origin } = {}) {
    const res = { status: 0, headers: {}, body: '' };
    await relay({ url, method, headers: origin ? { origin } : {} }, {
      headersSent: false,
      writeHead(s, h) { res.status = s; res.headers = h || {}; this.headersSent = true; },
      end(b) { res.body = b ?? ''; },
    });
    res.json = res.body ? JSON.parse(res.body) : null;
    return res;
  }
  return { req, calls, advance: (ms) => { t += ms; }, setResponder: (f) => { responder = f; } };
}

describe('routing', () => {
  it('healthz without upstream', async () => {
    const s = setup();
    const r = await s.req('/healthz');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
    expect(s.calls.length).toBe(0);
  });
  it('404s and 405s', async () => {
    const s = setup();
    expect((await s.req('/v4/teams')).status).toBe(404);
    expect((await s.req('/v4/matches/abc')).status).toBe(404);
    expect((await s.req('/')).status).toBe(404);
    expect((await s.req('/v4/matches', { method: 'POST' })).status).toBe(405);
    expect(s.calls.length).toBe(0);
  });
  it('single match by id', async () => {
    const s = setup({ responder: () => ({ status: 200, body: { id: 42, status: 'FINISHED' } }) });
    const r = await s.req('/v4/matches/42');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ id: 42, status: 'FINISHED' });
    expect(s.calls[0].url).toBe('https://api.football-data.org/v4/matches/42');
    expect(s.calls[0].init.headers['X-Auth-Token']).toBe(TOKEN);
    expect(r.headers['Cache-Control']).toBe('public, max-age=3600');
  });
});

describe('params', () => {
  it('rejects invalid values', async () => {
    const s = setup();
    for (const q of ['date=2024-13-01', 'dateFrom=yesterday', 'status=FOO', 'competitions=PL;DROP', 'ids=1,a', 'date=2024-01-01&date=2024-01-02']) {
      const r = await s.req('/v4/matches?' + q);
      expect(r.status, q).toBe(400);
      expect(r.json.error).toBeTruthy();
    }
    expect(s.calls.length).toBe(0);
  });
  it('forwards only allow-listed params, sorted', async () => {
    const s = setup();
    const r = await s.req('/v4/matches?status=IN_PLAY,PAUSED&limit=5&date=2024-05-01&competitions=PL,CL&ids=1,2&token=x');
    expect(r.status).toBe(200);
    expect(s.calls[0].url).toBe('https://api.football-data.org/v4/matches?competitions=PL%2CCL&date=2024-05-01&ids=1%2C2&status=IN_PLAY%2CPAUSED');
  });
});

describe('cache', () => {
  const ttlCase = async (statuses, ttl) => {
    const s = setup({ responder: () => ({ status: 200, body: { matches: statuses.map((st, i) => ({ id: i, status: st })) } }) });
    const a = await s.req('/v4/matches?date=2024-05-01');
    expect(a.headers['X-Relay-Cache']).toBe('miss');
    expect(a.headers['Cache-Control']).toBe(`public, max-age=${ttl}`);
    s.advance(ttl * 1000 - 1000);
    const b = await s.req('/v4/matches?date=2024-05-01');
    expect(b.headers['X-Relay-Cache']).toBe('hit');
    expect(b.headers['Cache-Control']).toBe('public, max-age=1');
    expect(b.body).toBe(a.body);
    s.advance(1000);
    const c = await s.req('/v4/matches?date=2024-05-01');
    expect(c.headers['X-Relay-Cache']).toBe('miss');
    expect(s.calls.length).toBe(2);
  };
  it('live -> 20 s', () => ttlCase(['FINISHED', 'IN_PLAY', 'TIMED'], 20));
  it('penalty shootout counts as live', () => ttlCase(['PENALTY_SHOOTOUT'], 20));
  it('all finished -> 1 h', () => ttlCase(['FINISHED', 'AWARDED', 'CANCELLED'], 3600));
  it('otherwise -> 5 min', () => ttlCase(['FINISHED', 'TIMED'], 300));
  it('empty list -> 5 min', () => ttlCase([], 300));
  it('key normalizes param order', async () => {
    const s = setup();
    await s.req('/v4/matches?date=2024-05-01&status=TIMED');
    const r = await s.req('/v4/matches?status=TIMED&date=2024-05-01&x=1');
    expect(r.headers['X-Relay-Cache']).toBe('hit');
    expect(s.calls.length).toBe(1);
  });
  it('coalesces concurrent identical requests', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const s = setup({ responder: async () => { await gate; return { status: 200, body: { matches: [] } }; } });
    const ps = [1, 2, 3].map(() => s.req('/v4/matches?date=2024-05-01'));
    release();
    const rs = await Promise.all(ps);
    expect(s.calls.length).toBe(1);
    rs.forEach((r) => expect(r.status).toBe(200));
  });
});

describe('budget and errors', () => {
  it('over budget -> stale, else 503 with Retry-After', async () => {
    const s = setup({ relay: { budgetPerMinute: 2 } });
    await s.req('/v4/matches?date=2024-05-01');
    await s.req('/v4/matches?date=2024-05-02');
    s.advance(301_000); // entries expired and the rolling minute has passed
    await s.req('/v4/matches?date=2024-05-03');
    await s.req('/v4/matches?date=2024-05-04');
    const stale = await s.req('/v4/matches?date=2024-05-01');
    expect(stale.status).toBe(200);
    expect(stale.headers['X-Relay-Cache']).toBe('stale');
    const none = await s.req('/v4/matches?date=2024-05-09');
    expect(none.status).toBe(503);
    expect(Number(none.headers['Retry-After'])).toBeGreaterThan(0);
    expect(s.calls.length).toBe(4);
    s.advance(60_000);
    expect((await s.req('/v4/matches?date=2024-05-09')).status).toBe(200);
  });
  it('upstream 429 -> 503 with Retry-After', async () => {
    const s = setup({ responder: () => ({ status: 429, body: { message: 'slow down' }, headers: { 'retry-after': '30' } }) });
    const r = await s.req('/v4/matches');
    expect(r.status).toBe(503);
    expect(r.headers['Retry-After']).toBe('30');
  });
  it('upstream 401/403 -> 502 without leaking', async () => {
    for (const status of [401, 403]) {
      const s = setup({ responder: () => ({ status, body: { message: `Your API token ${TOKEN} is invalid` } }) });
      const r = await s.req('/v4/matches');
      expect(r.status).toBe(502);
      expect(r.body).not.toContain(TOKEN);
      expect(r.body).not.toMatch(/token/i);
    }
  });
  it('passes other 4xx through unchanged', async () => {
    const s = setup({ responder: () => ({ status: 404, body: { message: 'not found' } }) });
    const r = await s.req('/v4/matches/999');
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ message: 'not found' });
  });
  it('timeout -> 504, or stale when cached', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const s = setup();
    await s.req('/v4/matches?date=2024-05-01');
    s.advance(400_000);
    s.setResponder(() => abort);
    expect((await s.req('/v4/matches?date=2024-05-01')).headers['X-Relay-Cache']).toBe('stale');
    expect((await s.req('/v4/matches?date=2024-05-02')).status).toBe(504);
  });
  it('real timeout aborts the fetch', async () => {
    const s = setup({ relay: { timeoutMs: 20 }, responder: (u, init) => new Promise((_, rej) =>
      init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))) });
    expect((await s.req('/v4/matches')).status).toBe(504);
  });
});

describe('CORS', () => {
  it('allowed origin', async () => {
    const s = setup();
    const r = await s.req('/healthz', { origin: 'https://app.example' });
    expect(r.headers['Access-Control-Allow-Origin']).toBe('https://app.example');
    expect(r.headers.Vary).toBe('Origin');
    const p = await s.req('/v4/matches', { method: 'OPTIONS', origin: 'https://app.example' });
    expect(p.status).toBe(204);
    expect(p.headers['Access-Control-Allow-Methods']).toContain('GET');
  });
  it('denied origin', async () => {
    const s = setup();
    const r = await s.req('/healthz', { origin: 'https://evil.example' });
    expect(r.headers['Access-Control-Allow-Origin']).toBeUndefined();
    const p = await s.req('/v4/matches', { method: 'OPTIONS', origin: 'https://app.example.evil' });
    expect(p.status).toBe(403);
    expect(p.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });
});

describe('startup', () => {
  it('requires a token', () => {
    expect(() => createRelay({ fetch: async () => {} })).toThrow();
  });
});
