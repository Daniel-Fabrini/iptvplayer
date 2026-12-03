import { describe, expect, it } from 'vitest';
import { channelLanguage, claimedQuality, collapseDuplicates, findDuplicates, normalizeLanguage, type Channel } from '../src';

const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: '', group: 'G', url: `https://x/${key}.m3u8`, ...extra });

describe('language', () => {
  it('normalises tvg-language values', () => {
    expect(normalizeLanguage('Portuguese')).toBe('pt');
    expect(normalizeLanguage('por')).toBe('pt');
    expect(normalizeLanguage('EN;pt')).toBe('en');
    expect(normalizeLanguage('Klingon')).toBeUndefined();
    expect(normalizeLanguage(undefined)).toBeUndefined();
  });
  it('prefers the explicit attribute and marks country inference', () => {
    expect(channelLanguage({ attrs: { 'tvg-language': 'French' }, country: 'PT' })).toEqual({ code: 'fr', inferred: false });
    expect(channelLanguage({ country: 'BR' })).toEqual({ code: 'pt', inferred: true });
    expect(channelLanguage({})).toBeUndefined();
  });
});

describe('duplicates', () => {
  const list = [
    ch('a', 'PT: RTP 1 HD', { country: 'PT', number: 3 }),
    ch('b', 'RTP1 FHD', { country: 'PT', number: 10 }),
    ch('c', 'RTP 1', { country: 'BR' }),
    ch('d', 'BBC One', { epgId: 'bbc1.uk' }),
    ch('e', 'BBC 1 London', { epgId: 'BBC1.uk' }),
  ];
  it('groups by tvg-id and by normalised name within a country', () => {
    const groups = findDuplicates(list);
    expect(groups).toHaveLength(2);
    const rtp = groups.find((g) => g.id.startsWith('name:PT'))!;
    expect(rtp.primary.key).toBe('b'); // FHD beats HD
    expect(rtp.alternates.map((c) => c.key)).toEqual(['a']);
  });
  it('collapses duplicates keeping fallbacks', () => {
    const out = collapseDuplicates(list);
    expect(out.map((c) => c.key)).toEqual(['b', 'c', 'd']);
    expect(out[0]!.alternates).toEqual(['a']);
  });
  it('reads quality claims from names without inventing them', () => {
    expect(claimedQuality('Sport 4K').label).toBe('4K');
    expect(claimedQuality('News').label).toBeUndefined();
  });
});
