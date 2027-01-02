import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPlayRequest, handleSystemBack, MAX_VARIANTS, installSystemBack, MAX_PROGRAMMES, nativeFailureKind, nativeFetch, prewarmStream, receiveNativePlayerPref, receiveNativeProgress, syncNativeLocale, type NexusAndroidBridge } from './bridge';
import { library } from '../state/library';
import { playerPrefs } from '../state/playerPrefs';
import { localeStore } from '../i18n';

const items = Array.from({ length: 1000 }, (_, i) => ({ key: `k${i}`, title: `C${i}`, url: `https://x/${i}.m3u8`, number: i + 1 }));

const bridge: NexusAndroidBridge = { play: vi.fn(), version: () => 'test' };

describe('native bridge', () => {

  it('limits the play request to a window around the current channel', () => {
    const r = buildPlayRequest(items, 'k500', { live: true }, 10);
    expect(r.items).toHaveLength(21);
    expect(r.items[r.index]!.key).toBe('k500');
    const first = buildPlayRequest(items, 'k0', { live: true, hints: { 'http-user-agent': 'UA' } }, 10);
    expect(first.index).toBe(0);
    expect(first.items).toHaveLength(11);
    expect(first.userAgent).toBe('UA');
  });

  it('adds logo, programmes, prefs and locale without adding items', () => {
    const programmes = Array.from({ length: 9 }, (_, i) => ({ title: `P${i}`, start: i * 10, stop: i * 10 + 10 }));
    const list = [
      { key: 'a', title: 'A', url: 'https://x/a', number: 1, logo: 'https://x/a.png', epgId: 'a.tv' },
      { key: 'b', title: 'B', url: 'https://x/b', logo: 'javascript:alert(1)' },
    ];
    const r = buildPlayRequest(list, 'a', {
      live: true, locale: 'pt-PT', autoNext: false,
      prefs: { headers: {}, decoder: 'auto', subtitles: true, aspect: 'fit', numberTimeoutMs: 2000, externalPlayer: 'ask' },
      guide: (it) => (it.epgId ? [{ title: '', start: 0, stop: 5 }, ...programmes] : undefined),
    });
    expect(r.items.map((i) => i.key)).toEqual(['a', 'b']);
    expect(r.items[0]!.logo).toBe('https://x/a.png');
    expect(r.items[0]!.programmes).toHaveLength(MAX_PROGRAMMES);
    expect(r.items[0]!.programmes![0]!.title).toBe('P0');
    expect(r.items[1]).toEqual({ key: 'b', title: 'B', url: 'https://x/b', number: undefined });
    expect(r).toMatchObject({ locale: 'pt-PT', autoNext: false, prefs: { numberTimeoutMs: 2000 } });
    expect(JSON.stringify(r)).not.toContain('epgId');
  });

  it('returns undefined without the Android shell', () => {
    expect(nativeFetch(undefined)).toBeUndefined();
  });

  it('routes requests through the shell’s same-origin endpoint', async () => {
    const seen: string[] = [];
    const f = (async (input: string) => { seen.push(input); return new Response('#EXTM3U'); }) as unknown as typeof fetch;
    const res = await nativeFetch(bridge, f)!('https://example.test/list.m3u?u=a&p=b');
    expect(seen).toEqual(['/__nexus/fetch?url=https%3A%2F%2Fexample.test%2Flist.m3u%3Fu%3Da%26p%3Db']);
    expect(await res.text()).toBe('#EXTM3U');
  });

  it('maps native errors to TypeError like fetch(), keeping the real cause', async () => {
    const f = (async () => new Response('', { status: 502, headers: { 'X-Nexus-Error': 'UnknownHostException' } })) as unknown as typeof fetch;
    await expect(nativeFetch(bridge, f)!('https://nope.invalid/')).rejects.toBeInstanceOf(TypeError);
    await expect(nativeFetch(bridge, f)!('https://nope.invalid/')).rejects.toMatchObject({ failure: 'dns' });
    expect(nativeFailureKind('SSLHandshakeException')).toBe('tls');
    expect(nativeFailureKind('CertPathValidatorException')).toBe('tls');
    expect(nativeFailureKind('ConnectException')).toBe('refused');
    expect(nativeFailureKind('SocketTimeoutException')).toBe('timeout');
    expect(nativeFailureKind('IOException')).toBe('other');
  });

  it('an unknown-host failure on Android explains the address, never CORS', async () => {
    const { fetchBytes } = await import('@nexus/core');
    const { describeSourceError, sourceErrorAdvice } = await import('../sources/text');
    const f = (async () => new Response('', { status: 502, headers: { 'X-Nexus-Error': 'UnknownHostException' } })) as unknown as typeof fetch;
    const e = await fetchBytes('https://typo.example/player_api.php?username=u&password=p', { fetch: nativeFetch(bridge, f) }).catch((x: unknown) => x);
    expect(describeSourceError(e)).toBe('The server address was not found: “typo.example” does not exist on the internet.');
    expect(sourceErrorAdvice(e)).toMatch(/exactly as your provider sent it/);
    expect(`${describeSourceError(e)} ${sourceErrorAdvice(e)}`).not.toMatch(/CORS|browser/i);
  });

  it('passes HTTP errors through so they map to auth/http errors', async () => {
    const f = (async () => new Response('', { status: 401 })) as unknown as typeof fetch;
    expect((await nativeFetch(bridge, f)!('https://x/')).status).toBe(401);
  });
});

describe('Android Back button', () => {
  it('closes the top-most open sheet through its cancel handler, else reports unhandled', () => {
    document.body.innerHTML = '<dialog id="a" open></dialog><dialog id="b" open></dialog>';
    const b = document.getElementById('b') as HTMLDialogElement;
    const onCancel = vi.fn((e: Event) => { e.preventDefault(); b.removeAttribute('open'); });
    b.addEventListener('cancel', onCancel);
    expect(handleSystemBack()).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.getElementById('a')!.hasAttribute('open')).toBe(true);
    document.body.innerHTML = '';
    expect(handleSystemBack()).toBe(false);
  });
});

describe('native player hand-backs', () => {
  afterEach(() => { delete window.NexusAndroid; playerPrefs.reset(); localeStore.set('en'); });

  it('saves VOD progress reported by the native player, ignoring malformed input', () => {
    expect(receiveNativeProgress(JSON.stringify({ key: 'mv-1', positionMs: 600_000, durationMs: 3_600_000 }))).toBe(true);
    expect(library.get().progress['mv-1']).toMatchObject({ position: 600, duration: 3600 });
    for (const bad of ['nope', '{}', JSON.stringify({ key: 'mv-2', positionMs: -1, durationMs: 10 }), JSON.stringify({ key: 3, positionMs: 1, durationMs: 10 })]) {
      expect(receiveNativeProgress(bad)).toBe(false);
    }
    expect(library.get().progress['mv-2']).toBeUndefined();
  });

  it('accepts only the external-player "don\u2019t ask again" choice from the native player', () => {
    expect(receiveNativePlayerPref(JSON.stringify({ key: 'externalPlayer', value: 'direct' }))).toBe(true);
    expect(playerPrefs.get().externalPlayer).toBe('direct');
    expect(receiveNativePlayerPref(JSON.stringify({ key: 'userAgent', value: 'x' }))).toBe(false);
    expect(receiveNativePlayerPref(JSON.stringify({ key: 'externalPlayer', value: 'off' }))).toBe(false);
    expect(playerPrefs.get().userAgent).toBe('');
  });

  it('keeps the native player language in step with the app', () => {
    const setLocale = vi.fn(() => true);
    const stop = syncNativeLocale({ play: vi.fn(), version: () => 't', setLocale });
    expect(setLocale).toHaveBeenLastCalledWith('en');
    localeStore.set('pt-BR');
    expect(setLocale).toHaveBeenLastCalledWith('pt-BR');
    stop();
    localeStore.set('pt-PT');
    expect(setLocale).toHaveBeenCalledTimes(2);
  });

  it('installs the hooks at startup', () => {
    installSystemBack();
    expect(typeof window.__nexusBack).toBe('function');
    window.__nexusProgress!(JSON.stringify({ key: 'mv-3', positionMs: 120_000, durationMs: 1_000_000 }));
    expect(library.get().progress['mv-3']?.position).toBe(120);
  });
});

describe('the versions sent with a channel (device test: ESPN 4 without "Quality")', () => {
  it('keeps the channel\'s own version when it has more than MAX_VARIANTS, the others first in the default order', () => {
    const variants = Array.from({ length: 20 }, (_, i) => ({ key: `v${i}`, title: `V${i}`, url: `http://h/v${i}`, label: `L${i}` }));
    const order = variants.map((v) => v.key).reverse(); // v19 first
    const r = buildPlayRequest([{ key: 'v3', title: 'V3', url: 'http://h/v3' }], 'v3', { live: true, variants: () => ({ group: 'g', variants, order }) });
    const sent = r.items[0]!.variants!.map((v) => v.key);
    expect(sent).toHaveLength(MAX_VARIANTS);
    expect(sent).toContain('v3');
    expect(sent).toContain('v19');
    expect(sent).not.toContain('v0'); // last in the default order: left out
    expect(r.items[0]!.variantGroup).toBe('g');
  });
});

describe('prewarmStream', () => {
  it('asks the shell for http(s) addresses only and never throws', () => {
    const prewarm = vi.fn((_k: string, _u: string) => true);
    const bridge: NexusAndroidBridge = { play: () => true, version: () => 't', prewarm };
    expect(prewarmStream('c1', 'http://h/live/u/p/1.m3u8', bridge)).toBe(true);
    expect(prewarm).toHaveBeenCalledWith('c1', 'http://h/live/u/p/1.m3u8');
    expect(prewarmStream('c2', 'rtmp://h/x', bridge)).toBe(false);
    expect(prewarmStream('c3', undefined, bridge)).toBe(false);
    expect(prewarmStream('c4', 'http://h/x', { play: () => true, version: () => 'old' })).toBe(false);
    expect(prewarmStream('c5', 'http://h/x', { play: () => true, version: () => 't', prewarm: () => { throw new Error('x'); } })).toBe(false);
    expect(prewarmStream('c6', 'http://h/x', undefined)).toBe(false);
  });
});
