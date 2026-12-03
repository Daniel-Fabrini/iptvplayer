import { describe, expect, it, vi } from 'vitest';
import { buildPlayRequest, handleSystemBack, nativeFetch, type NexusAndroidBridge } from './bridge';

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

  it('maps native errors to TypeError like fetch()', async () => {
    const f = (async () => new Response('', { status: 502, headers: { 'X-Nexus-Error': 'UnknownHostException' } })) as unknown as typeof fetch;
    await expect(nativeFetch(bridge, f)!('https://nope.invalid/')).rejects.toBeInstanceOf(TypeError);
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
