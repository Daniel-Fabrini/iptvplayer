import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Opener, b64urlDecode, b64urlEncode, confirmCode, deriveKey, seal } from './crypto';
import { buildPairUrl, parsePairLocation, parsePayload, summaryHost, validateForm, type FormInput } from './protocol';
import { PairingController, parseStart, resultKeyOf, type PairingBridge } from './tvPairing';
import { PairClient } from './phone/client';
import { phoneLocale, phoneT, PHONE_STRINGS } from './phone/strings';
import { qrPath } from './QrCode';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { SourceError, type FetchLike } from '@nexus/core';

const SECRET = new Uint8Array(32).map((_, i) => i);
const SID = 'AAAAAAAAAAAAAAAAAAAAAA';
const PLAYLIST = readFileSync(join(__dirname, '../../../../packages/core/fixtures/provider-playlist.m3u'), 'utf8');

describe('pairing crypto (same module as the phone page)', () => {
  it('matches the vector hard-coded in the Kotlin test (PairingCryptoTest.decryptsVectorFromJavaScript)', () => {
    const key = deriveKey(SECRET, SID);
    expect(b64urlEncode(key)).toBe('QbPbtiFMZVhLTXJW4J088XSNfe7blA5e5UnjOUTQ62g');
    expect(confirmCode(SECRET, SID)).toBe('9898');
    const nonce = new Uint8Array(12).map((_, i) => 0xa0 + i);
    const m = seal(key, SID, 7, { t: 'config', p: { type: 'm3u-url', name: 'Teste', url: 'http://example.com/list.m3u' } }, nonce);
    expect(m).toEqual({ v: 1, c: 7, n: 'oKGio6Slpqeoqaqr', ct: '1bg-M93S8lF7pUHpCzHCn6wr13LgVAri5wI2h4vVzE12w4fRcbrL5wRM0k4ppaZH1fV4buKGiO9Jz0kzeEIvaZ4SQKxdvqRSH7ixUi8jFisD85eMGSg3qWHP0Ayb_9ZBXGb2k1kmG7A' });
  });

  it('round-trips and rejects tampering, replay, nonce reuse and a wrong session', () => {
    const key = deriveKey(SECRET, SID);
    const opener = new Opener(key, SID);
    const a = seal(key, SID, 1, { t: 'hello' });
    expect(opener.open(a)).toEqual({ t: 'hello' });
    expect(() => opener.open(a)).toThrow('replay');
    const b = seal(key, SID, 2, { t: 'x' });
    const tampered = { ...b, ct: b.ct.slice(0, 4) + (b.ct[4] === 'A' ? 'B' : 'A') + b.ct.slice(5) };
    expect(() => opener.open(tampered)).toThrow();
    expect(() => opener.open({ ...b, c: 3 })).toThrow(); // counter is authenticated
    expect(() => new Opener(deriveKey(SECRET, 'BAAAAAAAAAAAAAAAAAAAAA'), 'BAAAAAAAAAAAAAAAAAAAAA').open(b)).toThrow();
    expect(opener.open(b)).toEqual({ t: 'x' });
    expect(() => opener.open(seal(key, SID, 9, {}, b64urlDecode(b.n)))).toThrow('replay'); // nonce seen before
  });

  it('base64url is strict', () => {
    expect(b64urlDecode(b64urlEncode(SECRET))).toEqual(SECRET);
    expect(() => b64urlDecode('ab+c')).toThrow();
    expect(() => deriveKey(new Uint8Array(16), SID)).toThrow();
  });
});

describe('pairing URL', () => {
  const k = b64urlEncode(SECRET);
  it('carries the secret only in the fragment', () => {
    const url = buildPairUrl('192.168.1.20', 50123, SID, k);
    expect(url).toBe(`http://192.168.1.20:50123/p/${SID}/#k=${k}`);
    const u = new URL(url);
    expect(u.pathname + u.search).not.toContain(k);
    expect(parsePairLocation(u.pathname, u.hash)).toEqual({ sessionId: SID, secret: k });
    expect(() => buildPairUrl('evil.com', 1, SID, k)).toThrow();
    expect(() => buildPairUrl('10.0.0.1', 1, 'short', k)).toThrow();
  });
  it('rejects incomplete locations', () => {
    expect(parsePairLocation(`/p/${SID}/`, '')).toBeUndefined();
    expect(parsePairLocation('/p/x/', `#k=${k}`)).toBeUndefined();
  });
  it('parseStart only accepts a URL consistent with the session', () => {
    const url = buildPairUrl('10.0.0.5', 50000, SID, k);
    expect(parseStart(JSON.stringify({ sessionId: SID, url, ip: '10.0.0.5', port: 50000, expiresAt: 1 }))).toMatchObject({ sessionId: SID });
    expect(parseStart(JSON.stringify({ sessionId: SID, url: url.replace('10.0.0.5', '10.0.0.6'), ip: '10.0.0.5', port: 50000, expiresAt: 1 }))).toBe('other');
    expect(parseStart(JSON.stringify({ sessionId: SID, url: url.replace('#k=', '?k='), ip: '10.0.0.5', port: 50000, expiresAt: 1 }))).toBe('other');
    expect(parseStart('{"error":"no-ipv4"}')).toBe('no-ipv4');
    expect(parseStart('nope')).toBe('other');
  });
  it('renders a QR code', () => {
    expect(qrPath(buildPairUrl('10.0.0.5', 50000, SID, k)).size).toBeGreaterThan(20);
  });
});

describe('phone form validation', () => {
  const base: FormInput = { type: 'xtream', name: '', server: '', username: '', password: '', url: '' };
  it('requires the Xtream fields and a valid server', () => {
    expect(validateForm(base)).toEqual({ ok: false, errors: { server: 'required', username: 'required', password: 'required' } });
    expect(validateForm({ ...base, server: 'not a url', username: 'u', password: 'p' })).toEqual({ ok: false, errors: { server: 'url' } });
    expect(validateForm({ ...base, server: 'ftp://x', username: 'u', password: 'p' })).toEqual({ ok: false, errors: { server: 'url' } });
    expect(validateForm({ ...base, server: 'provider.example:8080', username: ' u ', password: 'p' }))
      .toEqual({ ok: true, payload: { type: 'xtream', name: 'A minha lista', server: 'provider.example:8080', username: 'u', password: 'p' } });
  });
  it('requires an http(s) M3U URL', () => {
    const m3u = { ...base, type: 'm3u-url' as const };
    expect(validateForm(m3u)).toEqual({ ok: false, errors: { url: 'required' } });
    expect(validateForm({ ...m3u, url: 'provider/list.m3u' })).toEqual({ ok: false, errors: { url: 'url' } });
    expect(validateForm({ ...m3u, url: `https://x/${'a'.repeat(2100)}` })).toEqual({ ok: false, errors: { url: 'tooLong' } });
    expect(validateForm({ ...m3u, name: 'Sala', url: 'https://x.test/l.m3u' })).toEqual({ ok: true, payload: { type: 'm3u-url', name: 'Sala', url: 'https://x.test/l.m3u' } });
  });
  it('TV re-validation drops unknown fields; summary shows the host only', () => {
    const p = parsePayload({ type: 'xtream', name: 'X', server: 'http://user:pw@prov.test:8080/path?q=1', username: 'u', password: 'secret', extra: 1 });
    expect(p).toBeDefined();
    expect(p && 'extra' in p).toBe(false);
    expect(summaryHost(p!)).toBe('prov.test:8080');
    expect(parsePayload({ type: 'other' })).toBeUndefined();
    expect(parsePayload(null)).toBeUndefined();
  });
  it('phone page language follows the browser (pt-PT default)', () => {
    expect(phoneLocale(['pt-BR'])).toBe('pt-BR');
    expect(phoneLocale(['fr-FR'])).toBe('pt-PT');
    expect(phoneLocale(['en-GB'])).toBe('en');
    expect(phoneT('pt-PT')('send')).toBe('ENVIAR PARA A TELEVISÃO');
    expect(phoneT('pt-PT')('confirmText', { code: '1234' })).toContain('1234');
    for (const d of Object.values(PHONE_STRINGS)) expect(Object.keys(d).sort()).toEqual(Object.keys(PHONE_STRINGS['pt-PT']).sort());
  });
});

/** Fake TV server speaking the protocol (what PairingServer.kt does), for the phone client. */
function fakeTv() {
  const opener = new Opener(deriveKey(SECRET, SID), SID);
  let state = 'waiting';
  const received: unknown[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(`/p/${SID}/`, '');
    if (path === 'status') return Response.json({ state, ...(state === 'done' ? { result: 'ok' } : {}) });
    try {
      const msg = opener.open<{ t: string; p?: unknown }>(JSON.parse(String(init?.body)));
      if (path === 'hello' && msg.t === 'hello') { state = 'connected'; return Response.json({ state }); }
      if (path === 'submit' && msg.t === 'config') { received.push(msg.p); state = 'received'; return Response.json({ state }); }
    } catch { /* rejected */ }
    return new Response(null, { status: 403 });
  });
  return { f, received, finish: () => { state = 'done'; } };
}

describe('phone client', () => {
  it('hello, submit and status with sealed bodies and increasing counters', async () => {
    const tv = fakeTv();
    let t = 1000;
    const c = new PairClient(SID, b64urlEncode(SECRET), `/p/${SID}`, tv.f as unknown as typeof fetch, () => t);
    expect(c.code).toBe('9898');
    expect(await c.hello()).toEqual({ ok: true, status: { state: 'connected' } });
    t = 500; // clock went backwards: counter still increases
    expect((await c.submit({ type: 'm3u-url', name: 'L', url: 'https://x.test/l.m3u' })).ok).toBe(true);
    expect(tv.received).toEqual([{ type: 'm3u-url', name: 'L', url: 'https://x.test/l.m3u' }]);
    for (const call of tv.f.mock.calls) expect(String(call[1]?.body ?? '')).not.toContain('x.test'); // never in clear text
    tv.finish();
    expect(await c.status()).toEqual({ ok: true, status: { state: 'done', result: 'ok' } });
  });
  it('maps network drops and closed sessions', async () => {
    const offline = new PairClient(SID, b64urlEncode(SECRET), '', (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch);
    expect(await offline.hello()).toEqual({ ok: false, reason: 'offline' });
    const gone = new PairClient(SID, b64urlEncode(SECRET), '', (async () => new Response(null, { status: 410 })) as typeof fetch);
    expect(await gone.submit({ type: 'm3u-url', name: 'L', url: 'https://x' })).toEqual({ ok: false, reason: 'gone' });
    const wrong = new PairClient(SID, b64urlEncode(new Uint8Array(32)), '', fakeTv().f as unknown as typeof fetch);
    expect(await wrong.hello()).toEqual({ ok: false, reason: 'rejected' });
  });
});

function fakeBridge(expiresAt = 10_000) {
  const url = buildPairUrl('192.168.1.20', 50123, SID, b64urlEncode(SECRET));
  const results: [string, boolean, string][] = [];
  const bridge: PairingBridge & { stops: number } = {
    stops: 0,
    pairingStart: () => JSON.stringify({ sessionId: SID, url, ip: '192.168.1.20', port: 50123, expiresAt, ssidAvailable: false }),
    pairingStop() { this.stops++; return true; },
    pairingResult: (s, ok, k) => { results.push([s, ok, k]); return true; },
  };
  return { bridge, results };
}

const managerWith = (fetch: FetchLike) => new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j), timeoutMs: 200, guideTimeoutMs: 200 });

describe('TV pairing controller', () => {
  it('waiting → connected → received → validating → done; adds a NEW source and keeps existing ones', async () => {
    const m = managerWith(async (u) => (u.startsWith('https://prov.test/') ? new Response(PLAYLIST) : new Response('x', { status: 404 })));
    const existing = await m.add({ type: 'm3u-url', name: 'Existing', url: 'https://old.test/l.m3u', declaredAuthorized: true });
    const { bridge, results } = fakeBridge();
    const c = new PairingController({ bridge, manager: m, now: () => 0 });
    c.start();
    expect(c.get().step).toBe('waiting');
    expect(c.handle({ type: 'connected', sessionId: 'other-session-id-xxxxx', code: '1234' })).toBe(false); // another session
    expect(c.handle({ type: 'payload', sessionId: SID, payload: {} })).toBe(false); // not connected yet
    c.handle({ type: 'connected', sessionId: SID, code: '9898' });
    expect(c.get()).toMatchObject({ step: 'connected', code: '9898' });
    c.handle({ type: 'payload', sessionId: SID, payload: { type: 'm3u-url', name: 'From phone', url: 'https://prov.test/list.m3u' } });
    expect(c.get()).toMatchObject({ step: 'received', summary: { type: 'm3u-url', name: 'From phone', host: 'prov.test' } });
    await c.confirm(false); // the declaration is required
    expect(c.get().step).toBe('received');
    await c.confirm(true);
    const s = c.get();
    expect(s.step).toBe('done');
    expect(results).toEqual([[SID, true, 'ok']]);
    const all = await m.list();
    expect(all.map((r) => r.name)).toEqual(expect.arrayContaining(['Existing', 'From phone']));
    expect((await m.get(existing.id))?.name).toBe('Existing');
    const added = all.find((r) => r.name === 'From phone')!;
    expect(added.status).toBe('ok');
    expect(JSON.stringify(added)).not.toContain('prov.test/list.m3u'); // only the sealed secret holds the URL
  });

  it('invalid credentials: removes the new source, reports "auth" and waits for a corrected configuration', async () => {
    const m = managerWith(async () => new Response('denied', { status: 401 }));
    const { bridge, results } = fakeBridge();
    const c = new PairingController({ bridge, manager: m, now: () => 0 });
    c.start();
    c.handle({ type: 'connected', sessionId: SID, code: '9898' });
    c.handle({ type: 'payload', sessionId: SID, payload: { type: 'xtream', name: 'X', server: 'http://prov.test', username: 'u', password: 'bad' } });
    await c.confirm(true);
    expect(c.get()).toMatchObject({ step: 'failed', result: 'auth' });
    expect(results).toEqual([[SID, false, 'auth']]);
    expect((await m.list()).filter((r) => r.type !== 'demo')).toEqual([]);
    // The phone corrects and sends again: same session, the code is kept.
    c.handle({ type: 'payload', sessionId: SID, payload: { type: 'xtream', name: 'X', server: 'http://prov.test', username: 'u', password: 'good' } });
    expect(c.get()).toMatchObject({ step: 'received', code: '9898' });
  });

  it('refusing on the TV tells the phone; an invalid payload is reported', () => {
    const { bridge, results } = fakeBridge();
    const c = new PairingController({ bridge, manager: managerWith(async () => new Response('')), now: () => 0 });
    c.start();
    c.handle({ type: 'connected', sessionId: SID, code: '9898' });
    c.handle({ type: 'payload', sessionId: SID, payload: { type: 'm3u-url', name: 'L', url: 'https://x.test/l' } });
    c.reject();
    expect(c.get().step).toBe('connected');
    expect(c.handle({ type: 'payload', sessionId: SID, payload: { type: 'm3u-url', url: 'javascript:alert(1)' } })).toBe(false);
    expect(results).toEqual([[SID, false, 'rejected'], [SID, false, 'invalid']]);
  });

  it('expiry, burn, cancel and unavailable states', () => {
    let now = 0;
    const { bridge } = fakeBridge(5000);
    const c = new PairingController({ bridge, manager: managerWith(async () => new Response('')), now: () => now });
    c.start();
    now = 5000; c.tick();
    expect(c.get().step).toBe('expired');
    expect(bridge.stops).toBeGreaterThanOrEqual(2);
    c.start();
    c.handle({ type: 'error', sessionId: SID, code: 'burned' });
    expect(c.get()).toEqual({ step: 'error', reason: 'burned' });
    c.start();
    c.stop();
    expect(c.get().step).toBe('idle');
    const none = new PairingController({ bridge: undefined, manager: managerWith(async () => new Response('')) });
    none.start();
    expect(none.get()).toEqual({ step: 'unavailable', reason: 'unsupported' });
    const noWifi = new PairingController({ bridge: { pairingStart: () => '{"error":"no-network"}' }, manager: managerWith(async () => new Response('')) });
    noWifi.start();
    expect(noWifi.get()).toEqual({ step: 'unavailable', reason: 'no-network' });
  });

  it('maps import errors to phone result keys', () => {
    expect(resultKeyOf(new SourceError('auth', 'x', 401))).toBe('auth');
    expect(resultKeyOf(new SourceError('network', 'x'))).toBe('network');
    expect(resultKeyOf(new SourceError('empty', 'x'))).toBe('empty');
    expect(resultKeyOf(new Error('?'))).toBe('other');
  });
});

describe('future remote envelope (prepared only)', () => {
  it('validates message types', async () => {
    const { parseRemoteMessage } = await import('./remote');
    expect(parseRemoteMessage({ type: 'dpad', dir: 'up' })).toEqual({ type: 'dpad', dir: 'up' });
    expect(parseRemoteMessage({ type: 'dpad', dir: 'diag' })).toBeUndefined();
    expect(parseRemoteMessage({ type: 'channel', delta: 2 })).toBeUndefined();
    expect(parseRemoteMessage({ type: 'text', text: 'a'.repeat(300) })).toBeUndefined();
    expect(parseRemoteMessage({ type: 'ok', extra: 1 })).toEqual({ type: 'ok' });
    expect(parseRemoteMessage('ok')).toBeUndefined();
  });
});
