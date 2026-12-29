import { describe, expect, it } from 'vitest';
import { VARIANT_AUTO_SWITCH_MS, collapseVariants, defaultVariant, distinctVariants, groupVariants, nextVariantToTry, variantFallbackOrder, variantBaseName, variantIndex, variantLabel, variantLabels, variantQuality, variantView, type Channel } from '../src';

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
  it('groups variants of the same channel per country, best quality first, and opens HD by default', () => {
    const groups = groupVariants(list);
    expect(groups).toHaveLength(2);
    const rtp = groups.find((g) => g.variants.some((c) => c.key === 'a'))!;
    expect(rtp.variants.map((c) => c.key)).toEqual(['b', 'c', 'a']);
    expect(rtp.preferred.key).toBe('c');
    expect(groups.find((g) => g.id === 'PT|sic')!.preferred.key).toBe('g'); // the plain name before its "²" copy
    expect(rtp.id).toBe('PT|rtp1');
  });
  it('honours the user preference and falls back when the chosen channel is gone', () => {
    expect(groupVariants(list, { preferred: { 'PT|rtp1': 'a' } })[0]!.preferred.key).toBe('a');
    expect(groupVariants(list, { preferred: { 'PT|rtp1': 'b' } })[0]!.preferred.key).toBe('b');
    expect(groupVariants(list, { preferred: { 'PT|rtp1': 'zzz' } })[0]!.preferred.key).toBe('c');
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
    expect(out.map((c) => c.key)).toEqual(['c', 'd', 'e', 'g']);
    expect(out[0]!.alternates).toEqual(['b', 'a']);
    expect(list).toHaveLength(7);
    expect(variantIndex(groups).get('a')?.preferred.key).toBe('c');
  });
  it('collapseVariants shows the version being played for its group, at the place of its first version', () => {
    const groups = groupVariants(list);
    const out = collapseVariants(list, groups, 'a');
    expect(out.map((c) => c.key)).toEqual(['a', 'd', 'e', 'g']);
    expect(out[0]!.alternates).toEqual(['b', 'c']);
  });
  it('joins exact copies (same address) only when asked', () => {
    const copies = [ch('x', 'Canal Um', { url: 'http://h/1' }), ch('y', 'Mirror', { url: 'http://h/1' }), ch('z', 'Other', { url: 'http://h/2' })];
    expect(groupVariants(copies)).toHaveLength(0);
    expect(groupVariants(copies, { sameUrl: true })[0]!.variants.map((c) => c.key)).toEqual(['x', 'y']);
  });
});

describe('variant labels', () => {
  const alt = (n: number) => `Alternative ${n}`;
  it('reads the claimed quality and the provider copy number', () => {
    expect(variantLabel('ESPN FHD²')).toEqual({ quality: 'FHD', copy: 2 });
    expect(variantLabel('ESPN HD')).toEqual({ quality: 'HD' });
    expect(variantLabel('CNN (3)')).toEqual({ copy: 3 });
    expect(variantLabel('CNN')).toEqual({});
  });
  it('gives every version a short label that can be told apart', () => {
    const names = ['ESPN 4K', 'ESPN FHD', 'ESPN FHD²', 'ESPN HD', 'ESPN SD', 'ESPN', 'ESPN ²', 'ESPN HD'].map((name) => ({ name }));
    expect(variantLabels(names, alt)).toEqual(['4K', 'FHD', 'FHD²', 'HD', 'SD', 'Alternative 1', 'Alternative 2', 'HD · Alternative 2']);
    expect(variantLabels([{ name: 'CNN ²' }, { name: 'CNN' }, { name: 'CNN' }], alt)).toEqual(['Alternative 2', 'Alternative 1', 'Alternative 3']);
  });
  it('leaves out a copy with the same address as an earlier version', () => {
    const v = [ch('a', 'X FHD', { url: 'http://h/1' }), ch('b', 'X FHD', { url: 'http://h/1 ' }), ch('c', 'X HD', { url: 'http://h/2' })];
    expect(distinctVariants(v).map((c) => c.key)).toEqual(['a', 'c']);
  });
});

describe('variantView', () => {
  const all = [ch('a', 'RTP 1 SD'), ch('b', 'PT | RTP 1 FHD'), ch('c', 'RTP 1 HD'), ch('d', 'RTP 2 HD'), ch('f', 'SIC ²'), ch('g', 'SIC')];
  const groups = groupVariants(all);
  it('lists each channel once, with the preferred version, and maps keys to the listed one', () => {
    const v = variantView(all, groups, { preferred: { 'PT|rtp1': 'c' } });
    expect(v.list.map((c) => c.key)).toEqual(['c', 'd', 'g']);
    expect(v.groupOf('a')?.variants.map((c) => c.key)).toEqual(['b', 'c', 'a']);
    expect(v.groupOf('a')?.preferred.key).toBe('c');
    expect(v.shownKey('b')).toBe('c');
    expect(v.shownKey('d')).toBe('d');
    expect(v.mapKeys(['a', 'd', 'b', 'f'])).toEqual(['c', 'd', 'g']);
    // A remembered choice wins over HD.
    const chosen = variantView(all, groups, { preferred: { 'PT|rtp1': 'b' } });
    expect(chosen.list.map((c) => c.key)).toEqual(['b', 'd', 'g']);
  });
  it('never offers a version that is not on the screen, and shows the one being played', () => {
    const shown = all.filter((c) => c.key !== 'b'); // e.g. locked or of another profile
    const v = variantView(shown, groups, { current: 'a' });
    expect(v.groupOf('c')?.variants.map((c) => c.key)).toEqual(['c', 'a']);
    expect(v.groupOf('c')?.shown.key).toBe('a');
    expect(v.groupOf('c')?.preferred.key).toBe('c');
    expect(v.list.map((c) => c.key)).toEqual(['a', 'd', 'g']);
    // A group left with one version on screen is no group.
    const single = variantView(all.filter((c) => c.key !== 'g'), groups);
    expect(single.groupOf('f')).toBeUndefined();
  });
});

describe('defaultVariant (never chosen: HD, then the viewer moves up)', () => {
  const pick = (...names: string[]) => defaultVariant(names.map((n, i) => ch(String(i), n))).name;
  it('opens HD when there is one, even next to FHD and 4K', () => {
    expect(pick('ESPN 4K', 'ESPN FHD', 'ESPN HD', 'ESPN SD')).toBe('ESPN HD');
  });
  it('falls back to FHD, then SD, then UHD / 4K, then an unlabelled version', () => {
    expect(pick('ESPN 4K', 'ESPN FHD', 'ESPN SD')).toBe('ESPN FHD');
    expect(pick('ESPN 4K', 'ESPN SD')).toBe('ESPN SD');
    expect(pick('ESPN 4K', 'ESPN UHD')).toBe('ESPN UHD');
    expect(pick('ESPN ²', 'ESPN')).toBe('ESPN');
  });
  it('prefers the plain name over its copy ("HD" before "HD²")', () => {
    expect(pick('ESPN HD²', 'ESPN HD', 'ESPN FHD')).toBe('ESPN HD');
    expect(pick('ESPN HD (2)', 'ESPN FHD')).toBe('ESPN HD (2)');
  });
});

describe('automatic switch when a version does not start (VARIANT_AUTO_SWITCH_MS)', () => {
  it('opens the versions in the default order: HD, its copy, FHD, SD, UHD / 4K, unlabelled', () => {
    const v = ['ESPN 4K', 'ESPN FHD', 'ESPN FHD²', 'ESPN HD²', 'ESPN HD', 'ESPN SD', 'ESPN'].map((n, i) => ch(String(i), n));
    expect(variantFallbackOrder(v).map((c) => c.name)).toEqual(['ESPN HD', 'ESPN HD²', 'ESPN FHD', 'ESPN FHD²', 'ESPN SD', 'ESPN 4K', 'ESPN']);
    expect(VARIANT_AUTO_SWITCH_MS).toBe(10_000);
  });
  it('tries each version once, from the one that failed, then stops', () => {
    const order = ['hd', 'fhd', 'sd', '4k'];
    expect(nextVariantToTry(order, 'hd', new Set(['hd']))).toBe('fhd');
    expect(nextVariantToTry(order, 'fhd', new Set(['hd', 'fhd']))).toBe('sd');
    // From a remembered version (FHD): the next ones, wrapping round to HD.
    expect(nextVariantToTry(order, '4k', new Set(['fhd', 'sd', '4k']))).toBe('hd');
    expect(nextVariantToTry(order, 'sd', new Set(order))).toBeUndefined();
    expect(nextVariantToTry(['only'], 'only', new Set())).toBeUndefined();
  });
});
