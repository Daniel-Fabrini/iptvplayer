import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREST_TTL, _resetWikidataLabels, crestCacheKey, crestNameKey, pickCrest, pickTeamSport, resolveCrests, resolveTeamSports, teamNameKey, teamSearchNames,
  wikidataCrests, wikidataTeamSports, type CrestCache, type JsonFetch,
} from '../src';

beforeEach(() => _resetWikidataLabels());

/** A Wikidata item as wbgetentities returns it (only what the matcher reads). */
const item = (opts: { p31: string[]; p641?: string[]; labels?: string[]; aliases?: string[]; logo?: string; icon?: string; arms?: string; links?: number }) => ({
  claims: {
    P31: opts.p31.map((id) => ({ mainsnak: { datavalue: { value: { id } } } })),
    ...(opts.p641 ? { P641: opts.p641.map((id) => ({ mainsnak: { datavalue: { value: { id } } } })) } : {}),
    ...(opts.logo ? { P154: [{ mainsnak: { datavalue: { value: opts.logo } } }] } : {}),
    ...(opts.icon ? { P8972: [{ mainsnak: { datavalue: { value: opts.icon } } }] } : {}),
    ...(opts.arms ? { P94: [{ mainsnak: { datavalue: { value: opts.arms } } }] } : {}),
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

  it('two teams of that name: nothing (initials), however prominent one of them is; competitions may dominate', () => {
    const ents = {
      A: item({ p31: [NATIONAL], labels: ['Portugal'], logo: 'a.svg', links: 120 }),
      B: item({ p31: [CLUB], labels: ['Portugal'], logo: 'b.svg', links: 10 }),
    };
    expect(pickCrest({ ...q, name: 'Portugal' }, ['A', 'B'], ents)).toBeUndefined();
    expect(pickCrest({ ...q, name: 'Portugal' }, ['A'], ents)).toContain('/A.svg/'); // Commons file names start upper-case
    const cq = { sport: 'football' as const, kind: 'competition' as const, name: 'Taça Mock' };
    const comps = { L1: item({ p31: [LEAGUE], labels: ['Taça Mock'], logo: 'l1.svg', links: 60 }), L2: item({ p31: [LEAGUE], labels: ['Taça Mock'], logo: 'l2.svg', links: 4 }) };
    expect(pickCrest(cq, ['L1', 'L2'], comps)).toContain('/L1.svg/');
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

/**
 * Classes and sports that are not built in are read from Wikidata's English labels. In these tests their ids are
 * invented placeholders ("C_VOLLEY_CLUB"…): what matters is the label the mocked wbgetentities returns for them.
 */
const LABELS: Record<string, string> = {
  C_VOLLEY_CLUB: 'volleyball club', C_FUTSAL_CLUB: 'futsal club', C_HANDBALL_TEAM: 'handball team', C_MULTI: 'multi-sport club', C_HOCKEY: 'ice hockey team',
  C_FAN_CLUB: 'fan club', C_VOLLEY_LEAGUE: 'volleyball league', S_FOOTBALL: 'association football', S_FUTSAL: 'futsal', S_VOLLEY: 'volleyball',
  S_BASKET: 'basketball', S_BEACH: 'beach volleyball', S_TENNIS: 'tennis',
};
const labelEntities = (ids: string[]) => ({ entities: Object.fromEntries(ids.map((id) => [id, { labels: LABELS[id] ? { en: { value: LABELS[id] } } : {} }])) });
const idsOf = (url: string) => decodeURIComponent(url.match(/ids=([^&]+)/)?.[1] ?? '').split('|');
/** A mocked Wikidata: search hits by term, entities by id, English labels for class / sport ids. */
function wikidata(hits: Record<string, { id: string; label: string }[]>, entities: Record<string, ReturnType<typeof item>>) {
  return vi.fn<JsonFetch>(async (url) => {
    if (url.includes('wbsearchentities')) {
      const term = decodeURIComponent(url.match(/search=([^&]+)/)?.[1] ?? '');
      return { search: (hits[term] ?? []).map((h) => ({ id: h.id, label: h.label, match: { text: h.label } })) };
    }
    if (url.includes('props=labels&')) return labelEntities(idsOf(url));
    return { entities: Object.fromEntries(idsOf(url).filter((id) => entities[id]).map((id) => [id, entities[id]])) };
  });
}

describe('team names: one key for the spellings guides use', () => {
  it('Brazilian state suffixes, demonyms and short forms', () => {
    const same = (a: string, b: string) => expect(teamNameKey(a), `${a} = ${b}`).toBe(teamNameKey(b));
    same('Atlético-MG', 'Atlético Mineiro');
    same('Atlético (MG)', 'Clube Atlético Mineiro');
    same('Atletico/MG', 'Atl. Mineiro');
    same('Atlético MG', 'Atlético-MG');
    same('Athletico-PR', 'Athletico Paranaense');
    same('Atlético-PR', 'Club Athletico Paranaense');
    same('América-MG', 'América Mineiro');
    same('São Paulo FC', 'São Paulo');
    same('Man. City', 'Manchester City F.C.');
    same('Man Utd', 'Manchester United');
    same('PSG', 'Paris Saint-Germain');
    same('Paris SG', 'Paris Saint-Germain F.C.');
    same('Sporting CP', 'Sporting');
    same('Clube de Regatas do Flamengo', 'Flamengo');
    same('Sociedade Esportiva Palmeiras', 'Palmeiras');
    same('Esporte Clube Bahia', 'Bahia');
    same('Botafogo SAF', 'Botafogo');
    same('FC St. Pauli', 'St Pauli');
    expect(teamNameKey('Atlético-MG')).toBe('atletico mg');
    // Different teams stay different.
    expect(teamNameKey('Atlético-GO')).not.toBe(teamNameKey('Atlético-MG'));
    expect(teamNameKey('Atlético-MG')).not.toBe(teamNameKey('Atlético'));
    expect(teamNameKey('Inter')).not.toBe(teamNameKey('Internacional'));
    expect(teamNameKey('FC Porto B')).not.toBe(teamNameKey('FC Porto'));
    expect(teamNameKey('Paulista')).toBe('paulista'); // a club's name, not a state
    expect(teamNameKey('Fluminense')).toBe('fluminense');
  });

  it('long forms to search when the guide uses a short one (only text from the guide)', () => {
    expect(teamSearchNames('Atlético-MG')).toEqual(['Atlético Mineiro']);
    expect(teamSearchNames('Athletico-PR')).toEqual(['Athletico Paranaense']);
    expect(teamSearchNames('Man. City')).toEqual(['Manchester City']);
    expect(teamSearchNames('Man Utd')).toEqual(['Manchester United']);
    expect(teamSearchNames('PSG')).toEqual(['Paris Saint-Germain']);
    expect(teamSearchNames('Atl. Mineiro')).toEqual(['Atlético Mineiro']);
    expect(teamSearchNames('Flamengo')).toEqual([]);
  });
});

describe('crests of every team sport (classes and sports by their English labels)', () => {
  it('a volleyball club for a volleyball lookup; not for football, and a football club not for volleyball', async () => {
    const get = wikidata({ 'Praia Clube': [{ id: 'Q10', label: 'Praia Clube' }] }, { Q10: item({ p31: ['C_VOLLEY_CLUB'], labels: ['Praia Clube'], logo: 'Praia Clube.svg' }) });
    const out = await wikidataCrests(get, [{ sport: 'volleyball', kind: 'team', name: 'Praia Clube' }, { sport: 'football', kind: 'team', name: 'Praia Clube' }]);
    expect(out.get('volleyball:team:praia')).toContain('Praia_Clube.svg');
    expect(out.get('football:team:praia')).toBeUndefined();
    // The label lookup asked only for the unknown class, in English, with the same header.
    const labelCall = get.mock.calls.find(([u]) => u.includes('props=labels&'));
    expect(labelCall![0]).toContain('languages=en');
    expect(idsOf(labelCall![0])).toEqual(['C_VOLLEY_CLUB']);
    expect(labelCall![1]?.headers?.['Api-User-Agent']).toBeTruthy();
  });

  it('the sport may come from P641 on a sports club; a club of another sport is refused; a multi-sport club fits any section', async () => {
    const labels = new Map(Object.entries({ ...LABELS, Q847017: 'sports club' }).map(([k, v]) => [k, v.toLowerCase()]));
    const futsal = { sport: 'futsal' as const, kind: 'team' as const, name: 'Magnus' };
    expect(pickCrest(futsal, ['A'], { A: item({ p31: ['Q847017'], p641: ['S_FUTSAL'], labels: ['Magnus Futsal'], aliases: ['Magnus'], logo: 'm.svg' }) }, labels)).toBeDefined();
    expect(pickCrest(futsal, ['B'], { B: item({ p31: ['Q847017'], p641: ['S_BASKET'], labels: ['Magnus'], logo: 'm.svg' }) }, labels)).toBeUndefined();
    expect(pickCrest(futsal, ['C'], { C: item({ p31: ['C_MULTI'], p641: ['S_FOOTBALL'], labels: ['Magnus'], logo: 'm.svg' }) }, labels)).toBeDefined();
    // Not a team at all ("fan club"): refused.
    expect(pickCrest(futsal, ['D'], { D: item({ p31: ['C_FAN_CLUB'], labels: ['Magnus'], logo: 'm.svg' }) }, labels)).toBeUndefined();
    // Competitions of a sport.
    expect(pickCrest({ sport: 'volleyball', kind: 'competition', name: 'Superliga Feminina' }, ['L'], { L: item({ p31: ['C_VOLLEY_LEAGUE'], labels: ['Superliga Feminina'], logo: 'l.svg' }) }, labels)).toBeDefined();
    expect(pickCrest({ sport: 'football', kind: 'competition', name: 'Superliga Feminina' }, ['L'], { L: item({ p31: ['C_VOLLEY_LEAGUE'], labels: ['Superliga Feminina'], logo: 'l.svg' }) }, labels)).toBeUndefined();
  });

  it('logo image first, then small logo or icon, then coat of arms image', () => {
    const q = { sport: 'football' as const, kind: 'team' as const, name: 'FC Porto' };
    expect(pickCrest(q, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], logo: 'Logo.svg', icon: 'Icon.svg', arms: 'Arms.svg' }) })).toContain('/Logo.svg/');
    expect(pickCrest(q, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], icon: 'Icon.svg', arms: 'Arms.svg' }) })).toContain('/Icon.svg/');
    expect(pickCrest(q, ['Q1'], { Q1: item({ p31: [CLUB], labels: ['FC Porto'], arms: 'Arms.svg' }) })).toContain('/Arms.svg/');
  });

  it('a short spelling is searched in its long form when it finds nothing ("Atlético-MG" → "Atlético Mineiro")', async () => {
    const get = wikidata({ 'Atlético Mineiro': [{ id: 'Q7', label: 'Clube Atlético Mineiro' }] }, { Q7: item({ p31: [CLUB], labels: ['Clube Atlético Mineiro'], aliases: ['Atlético Mineiro'], logo: 'CAM.svg' }) });
    const out = await wikidataCrests(get, [{ sport: 'football', kind: 'team', name: 'Atlético-MG' }]);
    expect(out.get('football:team:atletico mg')).toContain('CAM.svg');
    const searches = get.mock.calls.map(([u]) => u).filter((u) => u.includes('wbsearchentities')).map((u) => decodeURIComponent(u.match(/search=([^&]+)/)![1]!));
    expect(searches[0]).toBe('Atlético-MG');
    expect(searches).toContain('Atlético Mineiro');
  });

  it('a failed label lookup is not cached as "no crest"', async () => {
    const store = new Map<string, { v?: string; t: number }>();
    const cache: CrestCache = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } };
    const get = vi.fn<JsonFetch>(async (url) => {
      if (url.includes('wbsearchentities')) return { search: [{ id: 'Q10', label: 'Praia Clube', match: { text: 'Praia Clube' } }] };
      if (url.includes('props=labels&')) throw new Error('HTTP 429');
      return { entities: { Q10: item({ p31: ['C_VOLLEY_CLUB'], labels: ['Praia Clube'], logo: 'p.svg' }) } };
    });
    const out = await resolveCrests([{ sport: 'volleyball', kind: 'team', name: 'Praia Clube' }], { get, cache, now: 1 });
    expect(out.has('volleyball:team:praia')).toBe(false);
    expect(store.size).toBe(0);
  });
});

describe('the sport of a team (to tell which sport a match is)', () => {
  const labels = new Map(Object.entries({ ...LABELS, Q476028: 'association football club', Q13393265: 'basketball team', Q847017: 'sports club' }));

  it('one club of one sport with that name: that sport', () => {
    expect(pickTeamSport('Praia Clube', ['A'], { A: item({ p31: ['C_VOLLEY_CLUB'], labels: ['Praia Clube'] }) }, labels)).toBe('volleyball');
    expect(pickTeamSport('Suzano', ['A'], { A: item({ p31: ['C_VOLLEY_CLUB'], p641: ['S_VOLLEY'], labels: ['Suzano Vôlei'], aliases: ['Suzano'] }) }, labels)).toBe('volleyball');
  });

  it('nothing when the name is ambiguous across sports, a multi-sport or generic club, or not a team sport', () => {
    // "Flamengo": a football club and a basketball team of that name.
    expect(pickTeamSport('Flamengo', ['F', 'B'], { F: item({ p31: [CLUB], labels: ['Flamengo'] }), B: item({ p31: [BASKET_TEAM], labels: ['Flamengo'] }) }, labels)).toBeNull();
    expect(pickTeamSport('Benfica', ['M'], { M: item({ p31: ['C_MULTI'], labels: ['Benfica'] }) }, labels)).toBeNull();
    expect(pickTeamSport('Pinheiros', ['G'], { G: item({ p31: ['Q847017'], labels: ['Pinheiros'] }) }, labels)).toBeNull();
    // A football club that also names futsal: two sports.
    expect(pickTeamSport('Magnus', ['T'], { T: item({ p31: [CLUB], p641: ['S_FUTSAL'], labels: ['Magnus'] }) }, labels)).toBeNull();
    // Beach volleyball pairs are not a team sport here.
    expect(pickTeamSport('Dupla', ['P'], { P: item({ p31: ['Q12973014'], p641: ['S_BEACH'], labels: ['Dupla'] }) }, labels)).toBeNull();
    // A city of that name is not a team.
    expect(pickTeamSport('Suzano', ['C'], { C: item({ p31: [CITY], labels: ['Suzano'] }) }, labels)).toBeNull();
  });

  it('batched, only team names sent, cached 30 days; failures not cached', async () => {
    const get = wikidata(
      { 'Praia Clube': [{ id: 'Q10', label: 'Praia Clube' }], Minas: [{ id: 'Q11', label: 'Minas' }] },
      { Q10: item({ p31: ['C_VOLLEY_CLUB'], labels: ['Praia Clube'] }), Q11: item({ p31: ['C_MULTI'], labels: ['Minas'] }) },
    );
    const out = await wikidataTeamSports(get, ['Praia Clube', 'Minas']);
    expect(out.get('praia')).toBe('volleyball');
    expect(out.get('minas')).toBeNull();
    for (const [url] of get.mock.calls.filter(([u]) => u.includes('wbsearchentities'))) expect(decodeURIComponent(url)).toMatch(/search=(Praia Clube|Minas)$/);

    const store = new Map<string, { v?: string; t: number }>();
    const cache: CrestCache = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); } };
    const res = await resolveTeamSports(['Praia Clube', 'Minas'], { get, cache, now: 5 });
    expect(res.get('praia')).toBe('volleyball');
    expect(res.has('minas')).toBe(false);
    expect(store.get('sport:praia')).toEqual({ v: 'volleyball', t: 5 });
    expect(store.get('sport:minas')).toEqual({ v: undefined, t: 5 });
    const calls = get.mock.calls.length;
    expect((await resolveTeamSports(['Praia Clube'], { get, cache, now: 5 + CREST_TTL - 1 })).get('praia')).toBe('volleyball');
    expect(get.mock.calls.length).toBe(calls); // from the cache
    const failing = vi.fn<JsonFetch>(async () => { throw new Error('offline'); });
    expect((await resolveTeamSports(['Suzano'], { get: failing, cache, now: 5 })).size).toBe(0);
    expect(store.has('sport:suzano')).toBe(false);
  });
});

describe('namesakes (device report: "Santos vs Botafogo" showed Botafogo-SP\'s crest for Botafogo RJ)', () => {
  // Countries are read from P17's English label; these ids are placeholders whose labels the test provides.
  const labels = new Map(Object.entries({ Q476028: 'association football club', BR: 'brazil', PT: 'portugal', UY: 'uruguay', CO: 'colombia', MX: 'mexico', ES: 'spain', IT: 'italy', US: 'united states' }));
  const club = (o: { labels: string[]; aliases?: string[]; country: string; links: number; logo?: string }) => {
    const e = item({ p31: [CLUB], labels: o.labels, aliases: o.aliases, logo: o.logo, links: o.links });
    return { ...e, claims: { ...e.claims, P17: [{ mainsnak: { datavalue: { value: { id: o.country } } } }] } };
  };
  const q = (name: string, country?: string) => ({ sport: 'football' as const, kind: 'team' as const, name, ...(country ? { country } : {}) });

  it('"Botafogo de Futebol e Regatas" and "Botafogo Futebol Clube" are both "Botafogo": the famous one without a free image never loses to the small one with one', () => {
    expect(teamNameKey('Botafogo de Futebol e Regatas')).toBe('botafogo');
    const ents = {
      RJ: club({ labels: ['Botafogo de Futebol e Regatas'], country: 'BR', links: 90 }),
      SP: club({ labels: ['Botafogo Futebol Clube'], country: 'BR', links: 12, logo: 'Botafogo SP.svg' }),
    };
    expect(pickCrest(q('Botafogo'), ['RJ', 'SP'], ents, labels)).toBeUndefined();
    expect(pickCrest(q('Botafogo', 'BR'), ['RJ', 'SP'], ents, labels)).toBeUndefined(); // both Brazilian: initials
    expect(pickCrest(q('Botafogo'), ['RJ'], ents, labels)).toBeUndefined(); // the right club has no free image: initials
  });

  it('Nacional (PT / URU), Sporting (CP / Gijón), Inter / Internacional: only the competition\'s country picks one', () => {
    const ents = {
      NPT: club({ labels: ['C.D. Nacional'], country: 'PT', links: 40, logo: 'Nacional PT.svg' }),
      NUY: club({ labels: ['Club Nacional de Football'], country: 'UY', links: 70, logo: 'Nacional UY.svg' }),
      SCP: club({ labels: ['Sporting CP'], country: 'PT', links: 110, logo: 'Sporting CP.svg' }),
      SGI: club({ labels: ['Real Sporting de Gijón'], aliases: ['Sporting de Gijón'], country: 'ES', links: 55, logo: 'Gijon.svg' }),
      INT: club({ labels: ['Sport Club Internacional'], aliases: ['Internacional', 'Inter'], country: 'BR', links: 80 }),
      IMI: club({ labels: ['Inter Milan'], aliases: ['Inter', 'Internazionale'], country: 'IT', links: 150, logo: 'Inter.svg' }),
    };
    expect(pickCrest(q('Nacional'), ['NPT', 'NUY'], ents, labels)).toBeUndefined();
    expect(pickCrest(q('Nacional', 'PT'), ['NPT', 'NUY'], ents, labels)).toContain('Nacional_PT.svg');
    expect(pickCrest(q('Nacional', 'UY'), ['NPT', 'NUY'], ents, labels)).toContain('Nacional_UY.svg');
    // "Sporting de Gijón" is a longer form of "Sporting", half as prominent: in the way without context.
    expect(pickCrest(q('Sporting'), ['SCP'], ents, labels, 250, ['SGI'])).toBeUndefined();
    expect(pickCrest(q('Sporting', 'PT'), ['SCP'], ents, labels, 250, ['SGI'])).toContain('Sporting_CP.svg');
    expect(pickCrest(q('Inter'), ['INT', 'IMI'], ents, labels)).toBeUndefined();
    expect(pickCrest(q('Inter', 'IT'), ['INT', 'IMI'], ents, labels)).toContain('Inter.svg');
    expect(pickCrest(q('Internacional', 'BR'), ['INT'], ents, labels)).toBeUndefined(); // the right one has no free image
  });

  it('América / Atlético: a unique exact name does not win over more prominent clubs whose names are longer forms of it', () => {
    const ents = {
      MEX: club({ labels: ['Club América'], country: 'MX', links: 60, logo: 'America MX.svg' }),
      AMG: club({ labels: ['América Futebol Clube (MG)'], aliases: ['América Mineiro'], country: 'BR', links: 30 }),
      ARJ: club({ labels: ['America Football Club (RJ)'], country: 'BR', links: 15 }),
      ATL: club({ labels: ['Atlético'], country: 'ES', links: 3, logo: 'Atletico small.svg' }),
      CAM: club({ labels: ['Clube Atlético Mineiro'], aliases: ['Atlético Mineiro'], country: 'BR', links: 80 }),
      CAP: club({ labels: ['Club Athletico Paranaense'], country: 'BR', links: 60 }),
      ACG: club({ labels: ['Atlético Clube Goianiense'], country: 'BR', links: 30 }),
    };
    expect(pickCrest(q('América'), ['MEX'], ents, labels, 250, ['AMG', 'ARJ'])).toBeUndefined();
    expect(pickCrest(q('América', 'BR'), ['MEX'], ents, labels, 250, ['AMG', 'ARJ'])).toBeUndefined();
    expect(pickCrest(q('América', 'MX'), ['MEX'], ents, labels, 250, ['AMG', 'ARJ'])).toContain('America_MX.svg');
    expect(pickCrest(q('Atlético'), ['ATL'], ents, labels, 250, ['CAM', 'CAP', 'ACG'])).toBeUndefined();
    // "Atlético-MG" is Atlético Mineiro, not the other Atléticos.
    expect(teamNameKey('Atlético-MG')).toBe(teamNameKey('Clube Atlético Mineiro'));
    expect(teamNameKey('Atlético-MG')).not.toBe(teamNameKey('Club Athletico Paranaense'));
  });

  it('the team → sport lookup counts every namesake too', () => {
    const tl = new Map([...labels, ['Q13393265', 'basketball team']]);
    const ents = { F: club({ labels: ['Flamengo'], country: 'BR', links: 100 }), B: item({ p31: ['Q13393265'], labels: ['Flamengo Basketball'], links: 20 }) };
    expect(pickTeamSport('Flamengo', ['F'], ents, tl)).toBe('football');
    expect(pickTeamSport('Flamengo', ['F'], ents, tl, ['B'])).toBeNull(); // a basketball team with a longer form of the name
  });
});
