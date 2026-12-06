import { describe, expect, it, vi } from 'vitest';
import { commonsThumb, creditPeople, initials, parseNames, resolveCastPhotos, type PhotoCache } from '../src/castPhotos';

const memCache = (): PhotoCache & { m: Map<string, { v?: string; t: number }> } => {
  const m = new Map<string, { v?: string; t: number }>();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
};
const claim = (id: string) => ({ mainsnak: { datavalue: { value: { id } } } });

function wikidata(people: Record<string, { id: string; human?: boolean; occ?: string; file?: string; label?: string }>) {
  return vi.fn(async (url: string, _init?: unknown) => {
    const u = new URL(url);
    if (u.searchParams.get('action') === 'wbsearchentities') {
      const p = people[u.searchParams.get('search')!];
      return { search: p ? [{ id: p.id, label: p.label ?? u.searchParams.get('search'), match: { text: p.label ?? u.searchParams.get('search') } }] : [] };
    }
    const entities: Record<string, unknown> = {};
    for (const p of Object.values(people)) entities[p.id] = { claims: { P31: [claim(p.human === false ? 'Q5398426' : 'Q5')], P106: [claim(p.occ ?? 'Q33999')], ...(p.file ? { P18: [{ mainsnak: { datavalue: { value: p.file } } }] } : {}) } };
    return { entities };
  });
}

describe('parseNames', () => {
  it('splits comma/semicolon lists, keeps text, dedupes, limits', () => {
    expect(parseNames(' Wagner Moura;  Alice Braga , Wagner Moura, ,  Seu Jorge.')).toEqual(['Wagner Moura', 'Alice Braga', 'Seu Jorge']);
    expect(parseNames(Array.from({ length: 30 }, (_, i) => `Pessoa ${String.fromCharCode(65 + i)}`).join(', '))).toHaveLength(15);
    expect(parseNames(undefined)).toEqual([]);
    expect(parseNames('123, --')).toEqual([]);
  });
  it('directors first', () => {
    expect(creditPeople('Fernando Meirelles', 'A B, C D').map((p) => p.role)).toEqual(['director', 'cast', 'cast']);
  });
  it('initials', () => { expect(initials('Ana Maria Braga')).toBe('AB'); expect(initials('Zendaya')).toBe('Z'); expect(initials('élio')).toBe('É'); });
});

describe('resolveCastPhotos', () => {
  it('series: TVmaze match by title + year gives photo and character', async () => {
    const get = vi.fn(async (url: string, _init?: unknown) => {
      if (url.includes('/search/shows')) return [{ show: { id: 9, name: 'Dark', premiered: '2017-12-01' } }];
      if (url.includes('/shows/9/cast')) return [{ person: { name: 'Louis Hofmann', image: { medium: 'http://static.tvmaze.com/l.jpg' } }, character: { name: 'Jonas Kahnwald' } }];
      return { search: [] };
    });
    const [p] = await resolveCastPhotos([{ name: 'Louis Hofmann', role: 'cast' }], { title: 'Dark', year: 2017, series: true, get, cache: memCache() });
    expect(p!).toMatchObject({ image: 'https://static.tvmaze.com/l.jpg', character: 'Jonas Kahnwald' });
  });
  it('series: rejects a show with another year or title', async () => {
    const get = vi.fn(async (url: string, _init?: unknown) => {
      if (url.includes('/search/shows')) return [{ show: { id: 1, name: 'Dark', premiered: '2005-01-01' } }, { show: { id: 2, name: 'Dark Matter', premiered: '2017-01-01' } }];
      if (url.includes('/cast')) throw new Error('must not fetch cast');
      return { search: [] };
    });
    const [p] = await resolveCastPhotos([{ name: 'Louis Hofmann', role: 'cast' }], { title: 'Dark', year: 2017, series: true, get, cache: memCache() });
    expect(p!.image).toBeUndefined();
  });
  it('movies: Wikidata human actor with P18 -> Commons thumbnail; sends Api-User-Agent', async () => {
    const get = wikidata({ 'Wagner Moura': { id: 'Q1', file: 'Wagner Moura 2019.jpg' } });
    const [p] = await resolveCastPhotos([{ name: 'Wagner Moura', role: 'cast' }], { title: 'Tropa de Elite', series: false, get, cache: memCache() });
    expect(p!.image).toBe(commonsThumb('Wagner Moura 2019.jpg'));
    expect(p!.image).toContain('Special:FilePath/Wagner_Moura_2019.jpg?width=200');
    expect((get.mock.calls[0] as unknown[])[1]).toEqual({ headers: { 'Api-User-Agent': 'NEXUS-IPTV/1.0 (cast photos)' } });
  });
  it('rejects non-humans, other occupations and different names', async () => {
    const get = wikidata({ A: { id: 'Q1', human: false, file: 'a.jpg' }, B: { id: 'Q2', occ: 'Q937857', file: 'b.jpg' }, C: { id: 'Q3', label: 'C Junior', file: 'c.jpg' } });
    const out = await resolveCastPhotos(['A', 'B', 'C'].map((name) => ({ name, role: 'cast' as const })), { title: 'x', series: false, get, cache: memCache() });
    expect(out.map((p) => p.image)).toEqual([undefined, undefined, undefined]);
  });
  it('caches hits and misses; failures are not cached', async () => {
    const cache = memCache();
    const get = wikidata({ 'Wagner Moura': { id: 'Q1', file: 'w.jpg' } });
    const people = [{ name: 'Wagner Moura', role: 'cast' as const }, { name: 'Ninguém Conhecido', role: 'cast' as const }];
    await resolveCastPhotos(people, { title: 'x', series: false, get, cache, now: 1000 });
    const calls = get.mock.calls.length;
    const again = await resolveCastPhotos(people, { title: 'x', series: false, get, cache, now: 2000 });
    expect(get.mock.calls.length).toBe(calls);
    expect(again[0]!.image).toContain('w.jpg');
    expect(cache.m.get('wd:ninguem conhecido')).toEqual({ v: undefined, t: 1000 });
    const failing = vi.fn(async () => { throw new Error('offline'); });
    const off = memCache();
    const r = await resolveCastPhotos([{ name: 'X Y', role: 'cast' }], { title: 'x', series: false, get: failing, cache: off });
    expect(r[0]!.image).toBeUndefined();
    expect(off.m.size).toBe(0);
  });
  it('expired entries are fetched again', async () => {
    const cache = memCache();
    cache.m.set('wd:wagner moura', { v: undefined, t: 0 });
    const get = wikidata({ 'Wagner Moura': { id: 'Q1', file: 'w.jpg' } });
    const [p] = await resolveCastPhotos([{ name: 'Wagner Moura', role: 'cast' }], { title: 'x', series: false, get, cache, now: 8 * 24 * 3600_000 });
    expect(p!.image).toContain('w.jpg');
  });
});
