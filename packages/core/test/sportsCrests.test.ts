import { describe, expect, it, vi } from 'vitest';
import { CREST_TTL, crestCacheKey, crestNameKey, pickCrest, resolveCrests, wikidataCrests, type CrestCache, type JsonFetch } from '../src';

/** A Wikidata item as wbgetentities returns it (only what the matcher reads). */
const item = (opts: { p31: string[]; labels?: string[]; aliases?: string[]; logo?: string; links?: number }) => ({
  claims: {
    P31: opts.p31.map((id) => ({ mainsnak: { datavalue: { value: { id } } } })),
    ...(opts.logo ? { P154: [{ mainsnak: { datavalue: { value: opts.logo } } }] } : {}),
  },
  labels: Object.fromEntries((opts.labels ?? []).map((v, i) => [`l${i}`, { value: v }])),
  aliases: { en: (opts.aliases ?? []).map((v) => ({ value: v })) },
  sitelinks: Object.fromEntries(Array.from({ length: opts.links ?? 1 }, (_, i) => [`w${i}`, {}])),
});
const CLUB = 'Q476028', NATIONAL = 'Q6979593', BASKET_TEAM = 'Q13393265', LEAGUE = 'Q15991303', HUMAN = 'Q5', CITY = 'Q515';

describe('crestNameKey', () => {
  it('tolerates case, accents, punctuation and club words for teams; editions for competitions', () => {
    expect(crestNameKey('team', 'FC Porto')).toBe('porto');
    expect(crestNameKey('team', 'F.C. Porto')).toBe('porto');
    expect(crestNameKey('team', 'S.L. Benfica')).toBe('benfica');
    expect(crestNameKey('team', 'Benfica SAD')).toBe('benfica');
    expect(crestNameKey('team', 'Atlético')).toBe('atletico');
    expect(crestNameKey('competition', 'Liga Portugal 2025 26')).toBe('liga portugal');
    expect(crestNameKey('competition', 'Ligue 1')).toBe('ligue 1');
    expect(crestCacheKey({ sport: 'football', kind: 'team', name: 'Mock FC Aurora' })).toBe('football:team:mock aurora');
  });
});

describe('pickCrest (conservative)', () => {
  const q = { sport: 'football' as const, kind: 'team' as const, name: 'FC Porto' };

  it('exact label (club words tolerated) + an allowed class → the P154 logo as a Commons thumbnail', () => {
    const url = pickCrest(q, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], logo: 'FC Porto.svg' }) });
    expect(url).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\/.+\/FC_Porto\.svg\/250px-FC_Porto\.svg\.png$/);
    expect(pickCrest({ ...q, name: 'Porto' }, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], logo: 'FC Porto.svg' }) })).toBeDefined();
  });

  it('an alias counts as a name', () => {
    expect(pickCrest({ ...q, name: 'Dragões' }, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], aliases: ['Dragões'], logo: 'x.svg' }) })).toBeDefined();
  });

  it('rejects an entity of another class (P31), or whose names differ', () => {
    expect(pickCrest(q, ['Q2'], { Q2: item({ p31: [CITY], labels: ['Porto'], logo: 'x.svg' }) })).toBeUndefined();
    expect(pickCrest(q, ['Q3'], { Q3: item({ p31: [HUMAN], labels: ['FC Porto'], logo: 'x.svg' }) })).toBeUndefined();
    expect(pickCrest(q, ['Q4'], { Q4: item({ p31: [CLUB], labels: ['FC Porto B'], logo: 'x.svg' }) })).toBeUndefined();
    // A basketball team is not accepted for a football lookup, and the other way round.
    expect(pickCrest(q, ['Q5'], { Q5: item({ p31: [BASKET_TEAM], labels: ['FC Porto'], logo: 'x.svg' }) })).toBeUndefined();
    expect(pickCrest({ sport: 'basketball', kind: 'team', name: 'FC Porto' }, ['Q5'], { Q5: item({ p31: [BASKET_TEAM], labels: ['FC Porto'], logo: 'x.svg' }) })).toBeDefined();
  });

  it('competitions need a competition class', () => {
    const cq = { sport: 'football' as const, kind: 'competition' as const, name: 'Liga Portugal' };
    expect(pickCrest(cq, ['Q6'], { Q6: item({ p31: [LEAGUE], labels: ['Liga Portugal'], logo: 'l.png' }) })).toBeDefined();
    expect(pickCrest(cq, ['Q6'], { Q6: item({ p31: [CLUB], labels: ['Liga Portugal'], logo: 'l.png' }) })).toBeUndefined();
  });

  it('two candidates: the one with clearly more sitelinks wins, otherwise nothing (initials)', () => {
    const ents = {
      A: item({ p31: [NATIONAL], labels: ['Portugal'], logo: 'a.svg', links: 120 }),
      B: item({ p31: [CLUB], labels: ['Portugal'], logo: 'b.svg', links: 10 }),
      C: item({ p31: [CLUB], labels: ['Portugal'], logo: 'c.svg', links: 80 }),
    };
    expect(pickCrest({ ...q, name: 'Portugal' }, ['A', 'B'], ents)).toContain('/A.svg/'); // Commons file names start upper-case
    expect(pickCrest({ ...q, name: 'Portugal' }, ['A', 'C'], ents)).toBeUndefined();
  });

  it('a confident match without a free logo gives no crest', () => {
    expect(pickCrest(q, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'] }) })).toBeUndefined();
  });
});

describe('wikidataCrests / resolveCrests', () => {
  const search = (hits: { id: string; label: string }[]) => ({ search: hits.map((h) => ({ id: h.id, label: h.label, match: { text: h.label } })) });

  it('searches by name, verifies with wbgetentities, sends Api-User-Agent and only the name', async () => {
    const get = vi.fn<JsonFetch>(async (url) => {
      if (url.includes('wbsearchentities')) return search([{ id: 'Q1', label: 'FC Porto' }, { id: 'Q9', label: 'Porto' }]);
      return { entities: { Q1: item({ p31: [CLUB], labels: ['FC Porto'], logo: 'FC Porto.svg' }), Q9: item({ p31: [CITY], labels: ['Porto'] }) } };
    });
    const out = await wikidataCrests(get, [{ sport: 'football', kind: 'team', name: 'FC Porto' }], 'pt');
    expect(out.get('football:team:porto')).toContain('FC_Porto.svg');
    for (const [url, init] of get.mock.calls) {
      expect(url).toMatch(/^https:\/\/www\.wikidata\.org\/w\/api\.php\?/);
      expect(init?.headers?.['Api-User-Agent']).toBeTruthy();
    }
    expect(get.mock.calls[0]![0]).toContain('search=FC%20Porto');
  });

  it('caches hits and "not found" for 30 days; failures are not cached', async () => {
    const store = new Map<string, { v?: string; t: number }>();
    const cache: CrestCache = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } };
    const now = 1_800_000_000_000;
    const get = vi.fn<JsonFetch>(async (url) => (url.includes('wbsearchentities') ? search([]) : { entities: {} }));
    const q = { sport: 'football' as const, kind: 'team' as const, name: 'Mock FC Aurora' };
    expect((await resolveCrests([q], { get, cache, now })).get('football:team:mock aurora')).toBeUndefined();
    expect(store.get('football:team:mock aurora')).toEqual({ v: undefined, t: now });
    const calls = get.mock.calls.length;
    await resolveCrests([q], { get, cache, now: now + CREST_TTL - 1 });
    expect(get.mock.calls.length).toBe(calls); // still fresh: no request
    await resolveCrests([q], { get, cache, now: now + CREST_TTL + 1 });
    expect(get.mock.calls.length).toBeGreaterThan(calls); // expired: asked again

    const failing = vi.fn<JsonFetch>(async () => { throw new Error('HTTP 429'); });
    const q2 = { sport: 'basketball' as const, kind: 'team' as const, name: 'Mock City Hoopers' };
    expect((await resolveCrests([q2], { get: failing, cache, now })).has('basketball:team:mock city hoopers')).toBe(false);
    expect(store.has('basketball:team:mock city hoopers')).toBe(false);
  });
});
