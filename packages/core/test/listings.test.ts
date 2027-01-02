import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LISTING_SOURCES, broadcasterChannels, broadcasterKey, buildBroadcasterIndex, findListingGame, listingFixtures, mergeListingRows, parseListing,
  parseOndeDa, parseTrivela, splitGame, type BroadcastChannel, type FdEventLike, type ListingRow,
} from '../src';

/**
 * Trimmed copies of the two public listings of 2 January 2027 (a few rows / JSON-LD items each: times, competitions,
 * teams and broadcasters only). The whole pages can be checked too: LISTINGS_FULL_TRIVELA / LISTINGS_FULL_ONDEDA = path.
 */
const read = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const trivela = read('trivela-today.html');
const ondeda = read('ondeda.html');
const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-01-02T13:00:00Z'); // 10:00 in Brasília, 13:00 in Lisbon
const MIN = 60_000, H = 60 * MIN;

describe('Trivela (Brazil)', () => {
  const rows = parseTrivela(trivela, NOW);
  const game = (home: string) => rows.find((r) => r.home === home)!;

  it('reads every game of the table: Brasília time as UTC, competition, teams, broadcasters', () => {
    expect(rows).toHaveLength(10);
    expect(game('Brighton')).toEqual({
      source: 'trivela', kickoff: at('2027-01-02T12:30:00Z'), competition: 'Premier League', home: 'Brighton', away: 'Manchester United',
      broadcasters: ['ESPN', 'Disney+'],
    });
    expect(game('Arsenal')).toMatchObject({ kickoff: at('2027-01-02T15:00:00Z'), broadcasters: ['CazéTV', 'Disney+ Premium'], free: true });
    expect(game('Sporting')).toMatchObject({ kickoff: at('2027-01-02T20:30:00Z'), competition: 'Liga Portugal', away: 'Santa Clara', broadcasters: ['ESPN', 'Disney+'] });
    expect(game('Al Qadsiah')).toMatchObject({ competition: 'Campeonato Saudita', broadcasters: ['Band', 'Canal GOAT', 'BandSports'], free: true });
    expect(game('Torino').broadcasters).toEqual(['ESPN 2', 'Disney+']);
    expect(game('Brentford').broadcasters).toEqual(['ESPN 4', 'Disney+']);
    expect(game('Nottingham').broadcasters).toEqual(['YouTube ESPN Brasil', 'Disney+ Premium']);
    expect(game('América')).toMatchObject({ away: 'Athletic/MG', competition: 'Copinha', broadcasters: ['YouTube (Paulistão)'] });
    // In kick-off order.
    expect(rows.map((r) => r.kickoff)).toEqual([...rows.map((r) => r.kickoff)].sort((a, b) => a - b));
  });

  it('keeps the women\'s marker "(F)" as a flag, off the names', () => {
    expect(game('Canberra United')).toMatchObject({ away: 'Melbourne Victory', women: true, competition: 'Australiano Feminino', kickoff: at('2027-01-02T06:00:00Z') });
    expect(rows.filter((r) => r.women)).toHaveLength(1);
  });

  it('only for the listing\'s own day in Brasília', () => {
    expect(parseTrivela(trivela, at('2027-01-03T02:59:00Z'))).toHaveLength(10); // 23:59 on the 2nd in Brasília
    expect(parseTrivela(trivela, at('2027-01-03T03:00:00Z'))).toEqual([]); // midnight in Brasília: yesterday's page
    expect(parseTrivela(trivela, at('2027-01-02T02:00:00Z'))).toEqual([]);
  });

  it('gives nothing when the page changed (no table, no date, no rows), never junk', () => {
    expect(parseTrivela('', NOW)).toEqual([]);
    expect(parseTrivela('<html><body><p>Brighton x Manchester United 09h30 ESPN</p></body></html>', NOW)).toEqual([]);
    expect(parseTrivela(trivela.replace(/tvs-tbl/g, 'other-table'), NOW)).toEqual([]);
    expect(parseTrivela(trivela.replace(/\(02\/01\/2027\)/, ''), NOW)).toEqual([]);
    // A row without a time, a game or a broadcaster is left out; the others stay.
    const broken = trivela.replace('<span class="tvs-hr">09h30</span>', '<span class="tvs-hr">logo</span>')
      .replace('>Torino x Venezia<', '>Torino e Venezia<').replace('<span class="tvs-tg">DAZN</span>', '');
    expect(parseTrivela(broken, NOW).map((r) => r.home)).not.toEqual(expect.arrayContaining(['Brighton', 'Torino', 'Eibar']));
    expect(parseTrivela(broken, NOW)).toHaveLength(7);
  });

  const full = process.env.LISTINGS_FULL_TRIVELA;
  it.skipIf(!full || !existsSync(full))('the whole page of 2 January 2027: 37 games', () => {
    const all = parseTrivela(readFileSync(full!, 'utf8'), NOW);
    expect(all).toHaveLength(37);
    expect(all.find((r) => r.home === 'Brighton')).toMatchObject({ kickoff: at('2027-01-02T12:30:00Z'), broadcasters: ['ESPN', 'Disney+'] });
  });
});

describe('Onde Dá? (Portugal)', () => {
  const rows = parseOndeDa(ondeda);
  const game = (home: string) => rows.find((r) => r.home === home)!;

  it('reads the JSON-LD games: UTC kick-off, competition, teams, channels', () => {
    expect(rows).toHaveLength(8);
    expect(game('Sporting')).toEqual({
      source: 'ondeda', kickoff: at('2027-01-02T20:30:00Z'), competition: 'Liga Portugal', home: 'Sporting', away: 'Santa Clara', broadcasters: ['SPORT TV1'],
    });
    expect(game('Arsenal')).toMatchObject({ kickoff: at('2027-01-02T15:00:00Z'), broadcasters: ['DAZN 1'] });
    expect(game('Lecce').broadcasters).toEqual(['SPORT TV 3']);
    expect(game('Lille').broadcasters).toEqual(['Sport TV6']);
  });

  it('splits a list of channels ("BTV, Canal 11") and marks women\'s and youth games by their names', () => {
    expect(game('Benfica Women')).toMatchObject({ away: 'Vitoria Guimaraes Women', broadcasters: ['BTV', 'Canal 11'], women: true, kickoff: at('2027-01-03T18:30:00Z') });
    expect(game('Estoril U23')).toMatchObject({ broadcasters: ['Canal 11'], competition: 'Liga Next Gen U23' });
    expect(game('Estoril U23').women).toBeUndefined();
  });

  it('gives nothing for a page without usable JSON-LD; skips events without a zoned time, teams, channel or football', () => {
    expect(parseOndeDa('<html></html>')).toEqual([]);
    expect(parseOndeDa('<script type="application/ld+json">{not json</script>')).toEqual([]);
    const one = (e: Record<string, unknown>) => parseOndeDa(`<script type="application/ld+json">${JSON.stringify({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: { '@type': 'SportsEvent', ...e } }] })}</script>`);
    const base = { name: 'Porto vs Benfica', startDate: '2027-01-05T20:15:00Z', homeTeam: { name: 'Porto' }, awayTeam: { name: 'Benfica' }, potentialAction: { '@type': 'WatchAction', target: 'SPORT TV1' } };
    expect(one(base)).toHaveLength(1);
    expect(one({ ...base, startDate: '2027-01-05T20:15:00' })).toEqual([]);
    expect(one({ ...base, potentialAction: { target: '' } })).toEqual([]);
    expect(one({ ...base, sport: 'http://en.wikipedia.org/wiki/Basketball' })).toEqual([]);
    expect(one({ ...base, homeTeam: undefined, awayTeam: undefined })[0]).toMatchObject({ home: 'Porto', away: 'Benfica' });
    expect(one({ ...base, potentialAction: [{ target: ['DAZN 1', 'DAZN 2'] }] })[0]!.broadcasters).toEqual(['DAZN 1', 'DAZN 2']);
    expect(one({ ...base, homeTeam: { name: '<b>x</b>' }, awayTeam: { name: 'B' } })).toEqual([]);
    expect(parseListing('ondeda', ondeda, NOW)).toHaveLength(8);
  });

  const full = process.env.LISTINGS_FULL_ONDEDA;
  it.skipIf(!full || !existsSync(full))('the whole page: 78 games', () => {
    expect(parseOndeDa(readFileSync(full!, 'utf8'))).toHaveLength(78);
  });
});

describe('splitGame', () => {
  it('reads "A x B" and "A vs B"; the women\'s marker goes to a flag', () => {
    expect(splitGame('Brighton x Manchester United')).toEqual({ home: 'Brighton', away: 'Manchester United', women: false });
    expect(splitGame('Sporting vs Santa Clara')).toEqual({ home: 'Sporting', away: 'Santa Clara', women: false });
    expect(splitGame('Springers United x Federal United (F)')).toEqual({ home: 'Springers United', away: 'Federal United', women: true });
    expect(splitGame('Atlético/MG x Ponte Preta')).toMatchObject({ home: 'Atlético/MG' });
    expect(splitGame('Brighton - Manchester United')).toBeUndefined();
    expect(splitGame('x')).toBeUndefined();
  });
});

describe('broadcaster names', () => {
  const k = (n: string) => broadcasterKey(n)?.key;
  it('ignore case, spaces, accents, quality and copy markers', () => {
    expect(k('SPORT TV1')).toBe('sporttv|1');
    for (const n of ['Sport TV 1', 'SPORT TV 1 HD', 'PT | SPORT TV 1 FHD', '[PT] Sport TV 1 ²', 'SPORTTV 1 4K', 'Sport.TV 1 HEVC']) expect(k(n), n).toBe('sporttv|1');
    expect(k('Sport TV6')).toBe(k('SPORT TV 6 HD'));
    expect(k('CazéTV')).toBe(k('CAZE TV FHD'));
    expect(k('ESPN')).toBe(k('ESPN HD'));
    expect(k('ESPN 2')).toBe(k('ESPN2 FHD'));
    expect(k('Disney+')).toBe('disneyplus|');
    expect(k('Canal 11')).toBe(k('CANAL 11 HD'));
  });
  it('keep numbers apart: "ESPN" ≠ "ESPN 2", "SPORT TV1" ≠ "SPORT TV2", "DAZN 1" ≠ "DAZN"; SporTV is not Sport TV', () => {
    expect(k('ESPN')).not.toBe(k('ESPN 2'));
    expect(k('ESPN 2')).not.toBe(k('ESPN 4'));
    expect(k('SPORT TV1')).not.toBe(k('SPORT TV2'));
    expect(k('DAZN 1')).not.toBe(k('DAZN'));
    expect(k('Disney+')).not.toBe(k('Disney+ Premium'));
    expect(k('SporTV')).not.toBe(k('Sport TV'));
    // "²" is a provider's copy of the same channel, not channel 2.
    expect(k('ESPN²')).toBe(k('ESPN'));
  });
  it('return the country a name writes', () => {
    expect(broadcasterKey('ESPN BR')).toEqual({ key: 'espn|', country: 'BR' });
    expect(broadcasterKey('ESPN Brasil HD')).toEqual({ key: 'espn|', country: 'BR' });
    expect(broadcasterKey('US: ESPN')).toEqual({ key: 'espn|', country: 'US' });
    expect(broadcasterKey('ESPN (US)')).toEqual({ key: 'espn|', country: 'US' });
    expect(broadcasterKey('PT | SPORT TV 1')).toEqual({ key: 'sporttv|1', country: 'PT' });
    expect(broadcasterKey('Canal GOL Brasil')).toEqual({ key: 'canalgol|', country: 'BR' });
    expect(broadcasterKey('ESPN')).toEqual({ key: 'espn|' });
  });
});

describe('a listing\'s broadcasters among the viewer\'s channels', () => {
  const ch = (key: string, name: string, country?: string): BroadcastChannel => ({ key, name, ...(country ? { country } : {}) });
  // A typical Brazilian list (country from its groups) and a Portuguese one, plus a US ESPN.
  const list = [
    ch('espn', 'ESPN HD', 'BR'), ch('espn-fhd', 'ESPN FHD', 'BR'), ch('espn2', 'ESPN 2 HD', 'BR'), ch('espn4', 'ESPN 4', 'BR'), ch('sportv', 'SporTV', 'BR'),
    ch('premiere', 'Premiere Clubes', 'BR'), ch('espn-us', 'US: ESPN'), ch('stv1', 'SPORT TV 1 HD', 'PT'), ch('stv3', 'PT | SPORT TV 3'),
    ch('dazn1', 'DAZN 1 FHD', 'PT'), ch('btv', 'BTV', 'PT'), ch('c11', 'CANAL 11', 'PT'), ch('stv6', 'Sport TV 6'),
  ];
  const index = buildBroadcasterIndex(list);
  const keys = (b: string, source: 'trivela' | 'ondeda') => broadcasterChannels(index, b, LISTING_SOURCES[source].country).map((c) => c.key);

  it('same name and number, every quality version, the listing\'s country first', () => {
    expect(keys('ESPN', 'trivela')).toEqual(['espn', 'espn-fhd']); // not ESPN US, not ESPN 2
    expect(keys('ESPN 2', 'trivela')).toEqual(['espn2']);
    expect(keys('ESPN 4', 'trivela')).toEqual(['espn4']);
    expect(keys('SPORT TV1', 'ondeda')).toEqual(['stv1']);
    expect(keys('SPORT TV 3', 'ondeda')).toEqual(['stv3']);
    expect(keys('Sport TV6', 'ondeda')).toEqual(['stv6']); // no country known: still that channel
    expect(keys('DAZN 1', 'ondeda')).toEqual(['dazn1']);
    expect(keys('BTV', 'ondeda')).toEqual(['btv']);
    expect(keys('Canal 11', 'ondeda')).toEqual(['c11']);
  });

  it('nothing for a broadcaster the list has no channel for, or only another country\'s', () => {
    expect(keys('Disney+', 'trivela')).toEqual([]);
    expect(keys('YouTube (Paulistão)', 'trivela')).toEqual([]);
    expect(keys('DAZN', 'trivela')).toEqual([]); // DAZN 1 is another channel
    expect(keys('Premiere', 'trivela')).toEqual([]); // "Premiere Clubes" is not a generic "Premiere"
    expect(keys('SPORT TV2', 'ondeda')).toEqual([]);
    // A Portuguese viewer without a Brazilian ESPN: the US one is not it.
    const pt = buildBroadcasterIndex([ch('espn-us', 'US: ESPN'), ch('stv1', 'SPORT TV 1', 'PT')]);
    expect(broadcasterChannels(pt, 'ESPN', 'BR')).toEqual([]);
  });
});

describe('both listings merged', () => {
  const games = mergeListingRows([...parseTrivela(trivela, NOW), ...parseOndeDa(ondeda)]);
  const game = (home: string) => games.find((g) => g.home === home)!;
  it('the same game from both sources is one game with every broadcaster and its source', () => {
    expect(game('Sporting')).toMatchObject({
      kickoff: at('2027-01-02T20:30:00Z'), sources: ['trivela', 'ondeda'],
      broadcasters: [{ name: 'ESPN', source: 'trivela' }, { name: 'Disney+', source: 'trivela' }, { name: 'SPORT TV1', source: 'ondeda' }],
    });
    expect(game('Arsenal').sources).toEqual(['trivela', 'ondeda']);
    expect(game('Torino').broadcasters.map((b) => b.name)).toEqual(['ESPN 2', 'Disney+', 'SPORT TV4']);
    expect(games.filter((g) => g.home === 'Sporting' && g.kickoff === at('2027-01-02T20:30:00Z'))).toHaveLength(1);
  });
  it('different times or a women\'s game stay apart', () => {
    const r = (home: string, kickoff: number, extra: Partial<ListingRow> = {}): ListingRow => ({ source: 'ondeda', kickoff, home, away: 'Benfica', broadcasters: ['SPORT TV1'], ...extra });
    expect(mergeListingRows([r('Porto', at('2027-01-05T20:15:00Z')), r('Porto', at('2027-01-05T22:15:00Z'))])).toHaveLength(2);
    expect(mergeListingRows([r('Porto', at('2027-01-05T20:15:00Z')), r('Porto', at('2027-01-05T20:15:00Z'), { women: true, source: 'trivela' })])).toHaveLength(2);
    expect(mergeListingRows([r('FC Porto', at('2027-01-05T20:15:00Z')), r('Porto', at('2027-01-05T20:30:00Z'), { source: 'trivela', broadcasters: ['ESPN'] })])).toHaveLength(1);
  });
});

describe('a guide\'s event and the listings\' games', () => {
  const games = mergeListingRows([...parseTrivela(trivela, NOW), ...parseOndeDa(ondeda)]);
  const fixtures = listingFixtures(games);
  const ev = (participants: [string, string], start: number, extra: Partial<FdEventLike & { guessedSport?: boolean }> = {}) =>
    ({ participants, start, sport: 'football', discipline: 'football', ...extra });
  const found = (e: FdEventLike & { guessedSport?: boolean }) => { const i = findListingGame(e, fixtures); return i === undefined ? undefined : games[i]; };
  const kick = at('2027-01-02T12:30:00Z');

  it('both teams agree and the kick-off is from 45 min before to 3 h after the guide\'s start', () => {
    expect(found(ev(['Brighton', 'Manchester United'], kick))?.home).toBe('Brighton');
    expect(found(ev(['Brighton & Hove Albion', 'Man. United'], kick - 30 * MIN))?.home).toBe('Brighton'); // the build-up first
    expect(found(ev(['Manchester United', 'Brighton'], kick))?.home).toBe('Brighton'); // either order
    expect(found(ev(['Brighton', 'Manchester United'], kick - 3 * H))?.home).toBe('Brighton');
    expect(found(ev(['Brighton', 'Manchester United'], kick - 3 * H - MIN))).toBeUndefined();
    expect(found(ev(['Brighton', 'Manchester United'], kick + 40 * MIN))?.home).toBe('Brighton');
    expect(found(ev(['Brighton', 'Manchester United'], kick + 50 * MIN))).toBeUndefined();
    expect(found(ev(['Brighton', 'Chelsea'], kick))).toBeUndefined();
  });

  it('football only (or a sport nobody named), never a replay', () => {
    expect(found(ev(['Brighton', 'Manchester United'], kick, { replay: 'replay' }))).toBeUndefined();
    expect(found(ev(['Brighton', 'Manchester United'], kick, { sport: 'basketball', discipline: 'basketball' }))).toBeUndefined();
    expect(found(ev(['Brighton', 'Manchester United'], kick, { sport: 'other', discipline: 'other', guessedSport: true }))?.home).toBe('Brighton');
    expect(found(ev(['Brighton', 'Manchester United'], kick, { sport: 'other', discipline: 'futsal' }))).toBeUndefined();
  });

  it('a women\'s game only matches a women\'s game', () => {
    const canberra = at('2027-01-02T06:00:00Z');
    expect(found(ev(['Canberra United', 'Melbourne Victory'], canberra))).toBeUndefined();
    expect(found(ev(['Canberra United', 'Melbourne Victory'], canberra, { competition: 'A-League Women' }))?.home).toBe('Canberra United');
    expect(found(ev(['Benfica', 'Vitória SC'], at('2027-01-03T18:30:00Z'), { competition: 'Liga BPI Feminina' }))?.home).toBe('Benfica Women');
    expect(found(ev(['Benfica', 'Vitória SC'], at('2027-01-03T18:30:00Z')))).toBeUndefined();
    expect(found(ev(['Estoril U23', 'Felgueiras U23'], at('2027-01-06T11:00:00Z')))?.home).toBe('Estoril U23');
    expect(found(ev(['Estoril', 'Felgueiras'], at('2027-01-06T11:00:00Z')))).toBeUndefined();
  });
});
