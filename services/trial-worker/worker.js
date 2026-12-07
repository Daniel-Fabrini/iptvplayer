// NEXUS trial worker: remembers the first time each (anonymous) device was seen, so reinstalling the app
// does not restart the free trial. Stores only `${channel}:${sha256-hex}` -> first-seen ms. No IP, no PII.

const APP = 'app.nexus.player';
const CHANNELS = new Set(['closed', 'production']);
const DEVICE_RE = /^[0-9a-f]{64}$/;
const MAX_BODY = 512;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** Strict validation: exactly {device, app, channel}, nothing else. Returns null when invalid. */
export function parseRequest(text) {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const keys = Object.keys(o);
  if (keys.length !== 3 || !keys.every((k) => k === 'device' || k === 'app' || k === 'channel')) return null;
  if (typeof o.device !== 'string' || !DEVICE_RE.test(o.device)) return null;
  if (o.app !== APP) return null;
  if (typeof o.channel !== 'string' || !CHANNELS.has(o.channel)) return null;
  return { device: o.device, channel: o.channel };
}

async function readCapped(request) {
  const declared = Number(request.headers.get('content-length') || '0');
  if (declared > MAX_BODY) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { try { await reader.cancel(); } catch { /* ignore */ } return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(all);
}

export async function handle(request, env, now = Date.now()) {
  const { pathname } = new URL(request.url);
  if (pathname === '/v1/health') {
    if (request.method !== 'GET') return json({ error: 'method' }, 405);
    return json({ ok: true });
  }
  if (pathname !== '/v1/first-seen') return json({ error: 'not_found' }, 404);
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const ct = request.headers.get('content-type') || '';
  if (!ct.toLowerCase().startsWith('application/json')) return json({ error: 'content_type' }, 415);
  const text = await readCapped(request);
  if (text === null) return json({ error: 'too_large' }, 413);
  const req = parseRequest(text);
  if (!req) return json({ error: 'bad_request' }, 400);

  const key = `${req.channel}:${req.device}`;
  const stored = Number(await env.TRIAL.get(key));
  if (Number.isFinite(stored) && stored > 0) return json({ firstSeen: stored, created: false, now });
  await env.TRIAL.put(key, String(now));
  return json({ firstSeen: now, created: true, now });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); } catch { return json({ error: 'internal' }, 500); }
  },
};
