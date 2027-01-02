import { describe, it, expect } from 'vitest';
import { RATE_LIMIT, handle, parseRequest, resetRateLimit } from '../worker.js';

const kv = () => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; };
const dev = 'a'.repeat(64);
const post = (body, headers = { 'content-type': 'application/json' }) =>
  new Request('https://w.test/v1/first-seen', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const ok = { device: dev, app: 'app.nexus.player', channel: 'production' };

describe('trial worker', () => {
  beforeEach(() => resetRateLimit());
  it('rate-limits one address per window (in memory, IP never stored), others unaffected', async () => {
    const env = { TRIAL: kv() };
    const from = (ip) => new Request('https://w.test/v1/first-seen', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(ok) });
    for (let i = 0; i < RATE_LIMIT; i++) expect((await handle(from('1.2.3.4'), env, 1000)).status).toBe(200);
    expect((await handle(from('1.2.3.4'), env, 1000)).status).toBe(429);
    expect((await handle(from('5.6.7.8'), env, 1000)).status).toBe(200);
    expect((await handle(from('1.2.3.4'), env, 1000 + 60_000)).status).toBe(200);
    expect([...env.TRIAL.m.keys()].join()).not.toContain('1.2.3.4');
  });
  it('health', async () => {
    const r = await handle(new Request('https://w.test/v1/health'), { TRIAL: kv() });
    expect(await r.json()).toEqual({ ok: true });
  });
  it('stores first seen once and never moves it', async () => {
    const env = { TRIAL: kv() };
    const a = await (await handle(post(ok), env, 1000)).json();
    expect(a).toEqual({ firstSeen: 1000, created: true, now: 1000 });
    const b = await (await handle(post(ok), env, 5000)).json();
    expect(b).toEqual({ firstSeen: 1000, created: false, now: 5000 });
    expect([...env.TRIAL.m.keys()]).toEqual([`production:${dev}`]);
  });
  it('keeps channels apart', async () => {
    const env = { TRIAL: kv() };
    await handle(post(ok), env, 1000);
    const c = await (await handle(post({ ...ok, channel: 'closed' }), env, 2000)).json();
    expect(c.created).toBe(true);
  });
  it('rejects bad input', async () => {
    const env = { TRIAL: kv() };
    for (const b of [{ ...ok, device: 'A'.repeat(64) }, { ...ok, device: dev.slice(1) }, { ...ok, app: 'x' }, { ...ok, channel: 'beta' },
      { ...ok, firstSeen: 1 }, [ok], 'nope', null]) {
      expect((await handle(post(b), env)).status).toBe(400);
    }
    expect(env.TRIAL.m.size).toBe(0);
    expect(parseRequest(JSON.stringify(ok))).toEqual({ device: dev, channel: 'production' });
  });
  it('method, path, type and size limits', async () => {
    const env = { TRIAL: kv() };
    expect((await handle(new Request('https://w.test/v1/first-seen'), env)).status).toBe(405);
    expect((await handle(new Request('https://w.test/v1/health', { method: 'POST' }), env)).status).toBe(405);
    expect((await handle(new Request('https://w.test/x'), env)).status).toBe(404);
    expect((await handle(post(ok, { 'content-type': 'text/plain' }), env)).status).toBe(415);
    expect((await handle(post({ ...ok, pad: 'x'.repeat(2000) }), env)).status).toBe(413);
  });
});
