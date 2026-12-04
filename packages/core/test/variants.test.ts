import { describe, expect, it } from 'vitest';
import { collapseVariants, groupVariants, variantBaseName, variantIndex, variantQuality, type Channel } from '../src';

const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: '', group: 'G', url: `http://x/${key}`, country: 'PT', ...extra });

describe('variantBaseName', () => {
  it('strips quality tokens, codecs, country prefixes and duplicate markers', () => {
    const same = ['RTP 1 HD', 'PT | RTP 1 FHD', 'PT: RTP1 4K', 'RTP 1 ²', 'RTP 1 (2)', 'RTP 1 H265', 'RTP 1 HEVC 1080p', '[PT] RTP 1 720p', 'RTP 1 UHD'];
    for (const n of same) expect(variantBaseName(n)).toBe('rtp1');
  });
  it('keeps channel numbers that are part of the name', () => {
    expect(variantBaseName('RTP 2 HD')).toBe('rtp2');
    expect(variantBaseName('RTP 2')).not.toBe(variantBaseName('RTP 1'));
  });
  it('returns empty for names made only of tokens', () => {
    expect(variantBaseName('HD')).toBe('');
    expect(variantBaseName('  ')).toBe('');
  });
});

describe('variantQuality', () => {
  it('ranks 4K > UHD > FHD > HD > SD > unknown', () => {
    const r = ['X 4K', 'X UHD', 'X FHD', 'X HD', 'X SD', 'X'].map((n) => variantQuality(n).rank);
    expect(r).toEqual([5, 4, 3, 2, 1, 0]);
    expect(variantQuality('X 1080p').quality).toBe('FHD');
    expect(variantQuality('X 720p').quality).toBe('HD');
    expect(variantQuality('HDTV').rank).toBe(0);
  });
});

describe('groupVariants', () => {
  const list = [
    ch('a', 'RTP 1 SD'), ch('b', 'PT | RTP 1 FHD'), ch('c', 'RTP 1 HD'), ch('d', 'RTP 2 HD'),
    ch('e', 'RTP 1 HD', { country: 'BR' }), ch('f', 'SIC ²'), ch('g', 'SIC'),
  ];
  it('groups variants of the same channel per country and picks the best quality', () => {
    const groups = groupVariants(list);
    expect(groups).toHaveLength(2);
    const rtp = groups.find((g) => g.variants.some((c) => c.key === 'a'))!;
    expect(rtp.variants.map((c) => c.key)).toEqual(['b', 'c', 'a']);
    expect(rtp.preferred.key).toBe('b');
    expect(rtp.id).toBe('PT|rtp1');
  });
  it('honours the user preference and falls back when the chosen channel is gone', () => {
    expect(groupVariants(list, { preferred: { 'PT|rtp1': 'a' } })[0]!.preferred.key).toBe('a');
    expect(groupVariants(list, { preferred: { 'PT|rtp1': 'zzz' } })[0]!.preferred.key).toBe('b');
  });
  it('split channels stand alone', () => {
    const g = groupVariants(list, { split: ['a'] }).find((x) => x.id === 'PT|rtp1')!;
    expect(g.variants.map((c) => c.key)).toEqual(['b', 'c']);
    expect(groupVariants(list, { split: new Set(['f']) }).some((x) => x.id === 'PT|sic')).toBe(false);
  });
  it('joins different names that share a tvg-id in the same country', () => {
    const g = groupVariants([ch('x', 'Sport TV 1', { epgId: 'sporttv1.pt' }), ch('y', 'SPORT.TV1 HD', { epgId: 'SportTV1.pt' }), ch('z', 'Other', { epgId: 'sporttv1.pt', country: 'ES' })]);
    expect(g).toHaveLength(1);
    expect(g[0]!.variants.map((c) => c.key)).toEqual(['y', 'x']);
  });
  it('collapseVariants keeps one per group with alternates, never mutating', () => {
    const groups = groupVariants(list);
    const out = collapseVariants(list, groups);
    expect(out.map((c) => c.key)).toEqual(['b', 'd', 'e', 'f']);
    expect(out[0]!.alternates).toEqual(['c', 'a']);
    expect(list).toHaveLength(7);
    expect(variantIndex(groups).get('a')?.preferred.key).toBe('b');
  });
});
