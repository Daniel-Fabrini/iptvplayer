import { describe, expect, it } from 'vitest';
import { parseM3U, parseM3UAsync } from '../src/m3u';

const big = (n: number) => '#EXTM3U url-tvg="http://g/x.xml" catchup="shift"\n' + Array.from({ length: n }, (_, i) => `#EXTINF:-1 tvg-id="c${i}" group-title="G${i % 7}",Ch ${i}\n#EXTVLCOPT:http-user-agent=UA\nhttp://h/${i % 50}.m3u8`).join('\n');

describe('parseM3UAsync (background refresh without jank)', () => {
  it('gives the same result as parseM3U, including stable duplicate keys', async () => {
    const text = big(3000);
    let yields = 0;
    const a = await parseM3UAsync(text, { chunk: 500, yieldFn: async () => { yields++; } });
    expect(a).toEqual(parseM3U(text));
    expect(yields).toBeGreaterThan(10);
    expect(new Set(a.channels.map((c) => c.key)).size).toBe(3000);
  });

  it('never yields for small playlists, and stops when aborted', async () => {
    let yields = 0;
    await parseM3UAsync(big(10), { yieldFn: async () => { yields++; } });
    expect(yields).toBe(0);
    const ctrl = new AbortController();
    await expect(parseM3UAsync(big(3000), { chunk: 100, signal: ctrl.signal, yieldFn: async () => { ctrl.abort(); } })).rejects.toBeDefined();
  });
});
