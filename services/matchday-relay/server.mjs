// NEXUS Matchday relay: a small caching proxy in front of football-data.org v4.
// Node 20+, no dependencies. See README.md and docs/matchday.md ("Relay contract").
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const UPSTREAM = 'https://api.football-data.org'; // paths already start with /v4
const TIMEOUT_MS = 10_000;
const MAX_ENTRIES = 500;
const LIVE = new Set(['IN_PLAY', 'PAUSED', 'EXTRA_TIME', 'PENALTY_SHOOTOUT']);
const DONE = new Set(['FINISHED', 'AWARDED', 'CANCELLED']);
const STATUSES = new Set(['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'EXTRA_TIME', 'PENALTY_SHOOTOUT',
  'FINISHED', 'SUSPENDED', 'POSTPONED', 'CANCELLED', 'AWARDED', 'LIVE']);
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VALIDATORS = {
  date: (v) => DATE.test(v),
  dateFrom: (v) => DATE.test(v),
  dateTo: (v) => DATE.test(v),
  status: (v) => v.split(',').every((s) => STATUSES.has(s)),
  competitions: (v) => /^[A-Za-z0-9]{1,10}(,[A-Za-z0-9]{1,10}){0,49}$/.test(v),
  ids: (v) => /^\d{1,10}(,\d{1,10}){0,99}$/.test(v),
};

export function ttlFor(body) {
  const list = Array.isArray(body?.matches) ? body.matches : body && body.status ? [body] : [];
  const st = list.map((m) => m?.status);
  if (st.some((s) => LIVE.has(s))) return 20_000;
  if (st.length > 0 && st.every((s) => DONE.has(s))) return 3_600_000;
  return 300_000;
}

export function createRelay({
  token, fetch: fetchImpl = globalThis.fetch, now = Date.now,
  allowedOrigins = [], budgetPerMinute = 9, timeoutMs = TIMEOUT_MS, log = () => {},
} = {}) {
  if (!token) throw new Error('FOOTBALL_DATA_TOKEN is required');
  const origins = new Set(allowedOrigins);
  const cache = new Map(); // key -> { status, body, expires }
  const inflight = new Map(); // key -> Promise<result>
  let calls = []; // upstream call timestamps (rolling minute)

  function takeBudget() {
    const t = now();
    calls = calls.filter((c) => t - c < 60_000);
    if (calls.length >= budgetPerMinute) return Math.ceil((60_000 - (t - calls[0])) / 1000) || 1;
    calls.push(t);
    return 0;
  }

  function send(req, res, status, body, extra = {}) {
    const headers = { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin', ...extra };
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
    res.writeHead(status, headers);
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  }

  function fromCache(entry, kind) {
    const remaining = Math.max(0, Math.ceil((entry.expires - now()) / 1000));
    return { status: entry.status, body: entry.body,
      headers: { 'X-Relay-Cache': kind, 'Cache-Control': `public, max-age=${remaining}` } };
  }

  async function upstream(key) {
    const wait = takeBudget();
    if (wait) return { overBudget: true, retryAfter: wait };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let r;
    try {
      r = await fetchImpl(UPSTREAM + key, { headers: { 'X-Auth-Token': token }, signal: ac.signal });
    } catch (e) {
      return { failed: true, timeout: e?.name === 'AbortError' || e?.name === 'TimeoutError' };
    } finally { clearTimeout(timer); }
    if (r.status === 429) {
      const ra = Number(r.headers?.get?.('retry-after')) || 60;
      return { overBudget: true, retryAfter: ra };
    }
    if (r.status === 401 || r.status === 403) {
      log(`upstream auth error ${r.status} for ${key.split('?')[0]}`);
      return { status: 502, body: JSON.stringify({ error: 'Upstream rejected the relay credentials' }) };
    }
    const text = await r.text();
    if (r.status >= 500) return { failed: true };
    if (r.status !== 200) return { status: r.status, body: text };
    let parsed;
    try { parsed = JSON.parse(text); } catch { return { failed: true }; }
    const entry = { status: 200, body: text, expires: now() + ttlFor(parsed) };
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
    return { entry };
  }

  async function resolve(key) {
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return fromCache(hit, 'hit');
    let p = inflight.get(key);
    if (!p) {
      p = upstream(key).finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    const out = await p;
    if (out.entry) return fromCache(out.entry, 'miss');
    const stale = cache.get(key);
    if (out.overBudget || out.failed) {
      if (stale) return { ...fromCache(stale, 'stale'), headers: { 'X-Relay-Cache': 'stale', 'Cache-Control': 'public, max-age=0' } };
      if (out.overBudget) return { status: 503, body: JSON.stringify({ error: 'Upstream budget exhausted, retry later' }),
        headers: { 'Retry-After': String(out.retryAfter), 'X-Relay-Cache': 'miss', 'Cache-Control': 'no-store' } };
      return { status: out.timeout ? 504 : 502, body: JSON.stringify({ error: out.timeout ? 'Upstream timeout' : 'Upstream unavailable' }),
        headers: { 'X-Relay-Cache': 'miss', 'Cache-Control': 'no-store' } };
    }
    return { status: out.status, body: out.body, headers: { 'X-Relay-Cache': 'miss', 'Cache-Control': 'no-store' } };
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://relay.local');
      const path = url.pathname;
      const known = path === '/healthz' || path === '/v4/matches' || /^\/v4\/matches\/\d+$/.test(path);
      if (!known) return send(req, res, 404, { error: 'Not found' });
      if (req.method === 'OPTIONS') {
        const origin = req.headers.origin;
        if (!origin || !origins.has(origin)) { res.writeHead(403, { Vary: 'Origin' }); return res.end(); }
        res.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' });
        return res.end();
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, { error: 'Method not allowed' }, { Allow: 'GET, OPTIONS' });
      if (path === '/healthz') return send(req, res, 200, { ok: true }, { 'Cache-Control': 'no-store' });

      let key = path;
      if (path === '/v4/matches') {
        const params = [];
        for (const name of Object.keys(VALIDATORS)) {
          const values = url.searchParams.getAll(name);
          if (values.length > 1) return send(req, res, 400, { error: `Duplicate parameter: ${name}` });
          if (values.length === 0) continue;
          if (!VALIDATORS[name](values[0])) return send(req, res, 400, { error: `Invalid parameter: ${name}` });
          params.push([name, values[0]]);
        }
        params.sort((a, b) => (a[0] < b[0] ? -1 : 1));
        if (params.length) key += '?' + new URLSearchParams(params).toString();
      }
      const out = await resolve(key);
      return send(req, res, out.status, out.body, out.headers);
    } catch (e) {
      log(`internal error: ${e?.message}`);
      if (!res.headersSent) send(req, res, 500, { error: 'Internal error' });
    }
  };
}

export function main(env = process.env) {
  const token = env.FOOTBALL_DATA_TOKEN;
  if (!token) {
    console.error('FOOTBALL_DATA_TOKEN is not set; refusing to start.');
    process.exit(1);
  }
  const allowedOrigins = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const budgetPerMinute = Number(env.BUDGET_PER_MINUTE) || 9;
  const port = Number(env.PORT) || 8787;
  const handler = createRelay({ token, allowedOrigins, budgetPerMinute, log: (m) => console.log(m) });
  const server = http.createServer(handler);
  server.listen(port, () => console.log(`matchday-relay listening on :${port}`));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
