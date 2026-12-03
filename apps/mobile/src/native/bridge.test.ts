import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPlayRequest, nativeFetch, type NexusAndroidBridge } from './bridge';

const items = Array.from({ length: 1000 }, (_, i) => ({ key: `k${i}`, title: `C${i}`, url: `https://x/${i}.m3u8`, number: i + 1 }));

describe('native bridge', () => {
  afterEach(() => { delete window.__nexusNative; });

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

  it('round-trips a request through the shell callback', async () => {
    const bridge: NexusAndroidBridge = {
      play: vi.fn(), version: () => 'test',
      httpGet: (id) => setTimeout(() => window.__nexusNative!.resolve(id, 200, btoa('#EXTM3U'), null)),
    };
    const res = await nativeFetch(bridge)!('https://example.test/list.m3u');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('#EXTM3U');
  });

  it('maps native errors to TypeError like fetch()', async () => {
    const bridge: NexusAndroidBridge = {
      play: vi.fn(), version: () => 'test',
      httpGet: (id) => setTimeout(() => window.__nexusNative!.resolve(id, 0, null, 'UnknownHostException')),
    };
    await expect(nativeFetch(bridge)!('https://nope.invalid/')).rejects.toBeInstanceOf(TypeError);
  });
});
