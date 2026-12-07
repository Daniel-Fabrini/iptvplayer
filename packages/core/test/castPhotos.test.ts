import { describe, expect, it, vi } from 'vitest';
import { commonsThumb, creditPeople, initials, md5, parseNames, resolveCastPhotos, type PhotoCache } from '../src/castPhotos';

const memCache = (): PhotoCache & { m: Map<string, { v?: string; t: number }> } => {
  const m = new Map<string, { v?: string; t: number }>();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
};
const claim = (id: string) => ({ mainsnak: { datavalue: { value: { id } } } });

function wikidata(people: Record<string, { id: string; human?: boolean; occ?: string; file?: string; label?: string }>) {
  return vi.fn(async (url: string, _init?: unknown) => {
    const u = new URL(url);
    if (u.searchParams.get('action') === 'query') return { query: { pages: [] } };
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
    expect(p!.image).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/2/26/Wagner_Moura_2019.jpg/200px-Wagner_Moura_2019.jpg');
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
    expect(again[0]!.image).toContain('W.jpg');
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
    expect(p!.image).toContain('W.jpg');
  });
});

describe('commons thumbnails', () => {
  it('md5 known vectors', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('The quick brown fox jumps over the lazy dog')).toBe('9e107d9d372bb6826bd81d3542a419d6');
    expect(md5('Example.jpg')).toBe('a91fe217e45a700fc2dab0cc476f01c7');
  });
  it('builds direct upload.wikimedia.org paths', () => {
    expect(commonsThumb('Example.jpg')).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/200px-Example.jpg');
    expect(commonsThumb('example.svg')).toMatch(/\/thumb\/.\/..\/Example\.svg\/200px-Example\.svg\.png$/);
    expect(commonsThumb('A b.tif')).toMatch(/\/A_b\.tif\/lossy-page1-200px-A_b\.tif\.jpg$/);
    expect(commonsThumb('A.webp')).toMatch(/\/A\.webp\/200px-A\.webp$/);
    expect(commonsThumb('José (1990).jpg')).toContain('/Jos%C3%A9_(1990).jpg/200px-Jos%C3%A9_(1990).jpg');
  });
});

describe('batched Wikidata lookup', () => {
  const names = Array.from({ length: 15 }, (_, i) => `Pessoa ${String.fromCharCode(65 + i)}`);
  const people = Object.fromEntries(names.map((n, i) => [n, { id: `Q${i + 1}`, file: `${n}.jpg` }]));
  it('15 names -> 15 searches + 1 wbgetentities, progressive updates', async () => {
    const get = wikidata(people);
    const updates: number[] = [];
    const out = await resolveCastPhotos(names.map((name) => ({ name, role: 'cast' as const })), { title: 'x', series: false, lang: 'en', get, cache: memCache(), onUpdate: (p) => updates.push(p.filter((x) => x.image).length) });
    const urls = get.mock.calls.map((c) => new URL(c[0] as string).searchParams.get('action'));
    expect(urls.filter((a) => a === 'wbsearchentities')).toHaveLength(15);
    expect(urls.filter((a) => a === 'wbgetentities')).toHaveLength(1);
    expect(out.every((p) => p.image)).toBe(true);
    expect(updates.at(-1)).toBe(15);
  });
  it('latency: 300 ms per request, all 15 photos in ~2 round trips', async () => {
    vi.useFakeTimers();
    const inner = wikidata(people);
    const get = vi.fn((url: string, init?: unknown) => new Promise((r) => setTimeout(() => r(inner(url, init)), 300)));
    const p = resolveCastPhotos(names.map((name) => ({ name, role: 'cast' as const })), { title: 'x', series: false, lang: 'en', get, cache: memCache(), now: 0 });
    let t = 0; let done = false; void p.then(() => { done = true; });
    while (!done) { await vi.advanceTimersByTimeAsync(50); t += 50; }
    vi.useRealTimers();
    // Nothing on Wikipedia: 1 query (300 ms) + 15 searches at 6 in parallel = 3 waves (900 ms) + 1 get (300 ms). Before: (search+get) x 15 / 2 = ~4.8 s.
    expect(t).toBeLessThanOrEqual(1650);
    console.log(`[castPhotos] time-to-all-photos (15 names, 300 ms/request, mocked): ${t} ms`);
  });
});

describe('Wikipedia fast path', () => {
  type P = { id?: string; to?: string; norm?: string; disamb?: boolean; thumb?: string; human?: boolean; occ?: string; label?: string; alias?: string; file?: string };
  function wiki(pages: Record<string, P>, search: Record<string, string> = {}) {
    return vi.fn(async (url: string, _init?: unknown) => {
      const u = new URL(url);
      const a = u.searchParams.get('action');
      if (a === 'query') {
        const titles = u.searchParams.get('titles')!.split('|');
        const normalized: { from: string; to: string }[] = []; const redirects: { from: string; to: string }[] = []; const out: unknown[] = [];
        for (const t of titles) {
          const p = pages[t];
          if (!p) { out.push({ title: t, missing: true }); continue; }
          let title = t;
          if (p.norm) { normalized.push({ from: t, to: p.norm }); title = p.norm; }
          if (p.to) { redirects.push({ from: title, to: p.to }); title = p.to; }
          out.push({ title, pageprops: { ...(p.id ? { wikibase_item: p.id } : {}), ...(p.disamb ? { disambiguation: '' } : {}) }, ...(p.thumb ? { thumbnail: { source: p.thumb } } : {}) });
        }
        return { query: { normalized, redirects, pages: out } };
      }
      if (a === 'wbsearchentities') {
        const id = search[u.searchParams.get('search')!];
        return { search: id ? [{ id, label: u.searchParams.get('search') }] : [] };
      }
      const entities: Record<string, unknown> = {};
      const byId = new Map<string, [string, P]>();
      for (const [n, p] of Object.entries(pages)) if (p.id) byId.set(p.id, [n, p]);
      for (const [n, id] of Object.entries(search)) if (!byId.has(id)) byId.set(id, [n, { id, file: `${n}.jpg` }]);
      for (const id of u.searchParams.get('ids')!.split('|')) {
        const [n, p] = byId.get(id) ?? [];
        if (!p) continue;
        entities[id] = { labels: { en: { value: p.label ?? n } }, aliases: p.alias ? { en: [{ value: p.alias }] } : {}, claims: { P31: [claim(p.human === false ? 'Q5398426' : 'Q5')], P106: [claim(p.occ ?? 'Q33999')], ...(p.file ? { P18: [{ mainsnak: { datavalue: { value: p.file } } }] } : {}) } };
      }
      return { entities };
    });
  }
  const names = Array.from({ length: 15 }, (_, i) => `Pessoa ${String.fromCharCode(65 + i)}`);
  const all = Object.fromEntries(names.map((n, i) => [n, { id: `Q${i + 1}`, thumb: `https://upload.wikimedia.org/x/${i}.jpg` }]));
  const run = (get: ReturnType<typeof wiki> | ((u: string, i?: unknown) => Promise<unknown>), ns: string[], lang = 'en') =>
    resolveCastPhotos(ns.map((name) => ({ name, role: 'cast' as const })), { title: 'x', series: false, lang, get, cache: memCache(), now: 0 });

  it('15 names, all resolve -> exactly 2 fetches', async () => {
    const get = wiki(all);
    const out = await run(get, names);
    expect(get).toHaveBeenCalledTimes(2);
    expect(out.map((p) => p.image)).toEqual(names.map((_, i) => `https://upload.wikimedia.org/x/${i}.jpg`));
    expect(new URL(get.mock.calls[0]![0] as string).host).toBe('en.wikipedia.org');
  });
  it('non-en locale queries en + locale in parallel (still 2 round trips)', async () => {
    const get = wiki(all);
    await run(get, names, 'pt');
    const hosts = get.mock.calls.map((c) => new URL(c[0] as string).host);
    expect(hosts.slice(0, 2).sort()).toEqual(['en.wikipedia.org', 'pt.wikipedia.org']);
    expect(hosts.filter((h) => h === 'www.wikidata.org')).toHaveLength(1);
  });
  it('rejects disambiguation, non-humans, other occupations and other labels', async () => {
    const get = wiki({ A: { id: 'Q1', disamb: true, thumb: 'a' }, B: { id: 'Q2', human: false, thumb: 'b' }, C: { id: 'Q3', occ: 'Q937857', thumb: 'c' }, D: { id: 'Q4', label: 'D Junior', thumb: 'd' } });
    const out = await run(get, ['A', 'B', 'C', 'D']);
    expect(out.map((p) => p.image)).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('maps normalised and redirected titles back; alias match; P18 when no page image', async () => {
    const get = wiki({ 'zé Ninguém': { id: 'Q1', norm: 'Zé Ninguém', thumb: 'https://u/z.jpg' }, 'Bob X': { id: 'Q2', to: 'Robert X', label: 'Robert X', alias: 'Bob X', file: 'Robert X.jpg' } });
    const out = await run(get, ['zé Ninguém', 'Bob X']);
    expect(out[0]!.image).toBe('https://u/z.jpg');
    expect(out[1]!.image).toBe(commonsThumb('Robert X.jpg'));
  });
  it('unresolved names fall back to the Wikidata search, photos stream in', async () => {
    const get = wiki({ A: { id: 'Q1', thumb: 'https://u/a.jpg' }, B: { id: 'Q2', disamb: true } }, { B: 'Q9' });
    const updates: (string | undefined)[][] = [];
    const out = await resolveCastPhotos(['A', 'B'].map((name) => ({ name, role: 'cast' as const })), { title: 'x', series: false, lang: 'en', get, cache: memCache(), onUpdate: (p) => updates.push(p.map((x) => x.image)) });
    expect(out.map((p) => p.image)).toEqual(['https://u/a.jpg', commonsThumb('B.jpg')]);
    expect(updates.some((u) => u[0] && !u[1])).toBe(true);
    const searches = get.mock.calls.filter((c) => (c[0] as string).includes('wbsearchentities')).map((c) => new URL(c[0] as string).searchParams.get('search'));
    expect(searches).toEqual(['B']);
  });
  it('latency: 300 ms per request, all known photos in ~2 round trips', async () => {
    vi.useFakeTimers();
    const inner = wiki(all);
    const get = vi.fn((url: string, init?: unknown) => new Promise((r) => setTimeout(() => r(inner(url, init)), 300)));
    const p = run(get, names, 'pt');
    let t = 0; let done = false; void p.then(() => { done = true; });
    while (!done) { await vi.advanceTimersByTimeAsync(50); t += 50; }
    vi.useRealTimers();
    expect(t).toBeLessThanOrEqual(700);
    console.log(`[castPhotos] fast path time-to-all-photos (15 names, 300 ms/request, mocked): ${t} ms`);
  });
});
