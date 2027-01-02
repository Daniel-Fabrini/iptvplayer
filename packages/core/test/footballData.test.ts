import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FD_ATTRIBUTION, FD_ZONES, buildFdTeamIndex, fdDateRange, fdIndexCrests, fdIndexTeam, fdInternationalCode, fdSeasonLabel, fdSideAgreement, fdStandingOf,
  fdState, fdTableColumns, fdZone, fdZonesOf, findFdMatch, formatFdScore, parseFdMatch, parseFdMatches, parseFdScorers, parseFdStandings, parseFdTeams,
  type FdEventLike, type FdMatch,
} from '../src';

/** Trimmed copies of real answers of the free plan (January 2027): no key, no account, no referees / odds / squads. */
const load = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const matches = parseFdMatches(load('football-data-matches.json'));
const H = 3_600_000;
const at = (iso: string) => Date.parse(iso);
const byTeams = (home: string) => matches.find((m) => m.home.shortName === home)!;

describe('football-data matches', () => {
  it('reads the real answer: teams, kick-off, status, score, competition', () => {
    expect(matches).toHaveLength(13);
    const live = byTeams('Cagliari');
    expect(live).toMatchObject({
      id: 558473, kickoff: at('2027-01-02T11:30:00Z'), status: 'IN_PLAY', state: 'live', matchday: 17, stage: 'REGULAR_SEASON',
      competition: { code: 'SA', name: 'Serie A', emblem: 'https://crests.football-data.org/c111.png' },
      home: { id: 104, name: 'Cagliari Calcio', shortName: 'Cagliari', tla: 'CAG', crest: 'https://crests.football-data.org/104.png', country: 'IT' },
      away: { name: 'Genoa CFC', shortName: 'Genoa' },
      score: { home: 1, away: 1 },
    });
    // Not started: no score (the API sends nulls).
    expect(byTeams('Brighton Hove').score).toBeUndefined();
    expect(byTeams('Brighton Hove').state).toBe('scheduled');
    // Kick-off order.
    expect(matches.map((m) => m.kickoff)).toEqual([...matches.map((m) => m.kickoff)].sort((a, b) => a - b));
  });

  it('maps every status to the hub states', () => {
    expect(['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'FINISHED', 'AWARDED', 'POSTPONED', 'SUSPENDED', 'CANCELLED'].map((s) => fdState(s as never)))
      .toEqual(['scheduled', 'scheduled', 'live', 'halftime', 'finished', 'finished', 'postponed', 'suspended', 'cancelled']);
  });

  it('leaves out malformed matches and foreign crest hosts; keeps a penalty shoot-out apart from the score', () => {
    const base = (load('football-data-matches.json') as { matches: Record<string, unknown>[] }).matches[0]!;
    expect(parseFdMatch({ ...base, status: 'LIVE_NOW' })).toBeUndefined();
    expect(parseFdMatch({ ...base, utcDate: 'soon' })).toBeUndefined();
    expect(parseFdMatch({ ...base, homeTeam: { id: 1 } })).toBeUndefined();
    const foreign = parseFdMatch({ ...base, homeTeam: { ...(base.homeTeam as object), crest: 'https://evil.example/104.png' } })!;
    expect(foreign.home.crest).toBeUndefined();
    const shootout = parseFdMatch({
      ...base, status: 'FINISHED',
      score: { winner: 'HOME_TEAM', duration: 'PENALTY_SHOOTOUT', fullTime: { home: 5, away: 4 }, halfTime: { home: 0, away: 1 }, regularTime: { home: 1, away: 1 }, extraTime: { home: 0, away: 0 }, penalties: { home: 4, away: 3 } },
    })!;
    expect(shootout.score).toEqual({ home: 1, away: 1 });
    expect(shootout.penalties).toEqual({ home: 4, away: 3 });
    expect(formatFdScore(shootout.score!)).toBe('1–1');
    expect(parseFdMatches({ nope: true })).toEqual([]);
    expect(FD_ATTRIBUTION).toBe('Football data provided by the Football-Data.org API');
  });

  it('asks for yesterday to a week ahead in one request (dateTo is not included; at most 10 days)', () => {
    const r = fdDateRange(new Date(2027, 0, 2, 13, 0).getTime());
    expect(r).toEqual({ dateFrom: '2027-01-01', dateTo: '2027-01-10' });
    expect((Date.parse(r.dateTo) - Date.parse(r.dateFrom)) / (24 * H)).toBeLessThanOrEqual(10);
    expect(fdDateRange(new Date(2026, 11, 31, 23, 0).getTime())).toEqual({ dateFrom: '2026-12-30', dateTo: '2027-01-08' });
  });
});

describe('matching a guide listing to an official fixture', () => {
  const ev = (a: string, b: string, start: number, extra: Partial<FdEventLike> = {}): FdEventLike =>
    ({ participants: [a, b], start, sport: 'football', discipline: 'football', ...extra });

  it('the same two teams, either order, with the app\'s names and short forms', () => {
    expect(findFdMatch(ev('Cagliari', 'Genoa', at('2027-01-02T11:30:00Z')), matches)?.match.id).toBe(558473);
    // The guide names the away team first: the score is turned for it.
    const turned = findFdMatch(ev('Genoa', 'Cagliari', at('2027-01-02T11:00:00Z')), matches)!;
    expect(turned.match.id).toBe(558473);
    expect(turned.swapped).toBe(true);
    // "Man. United" = "Man United"; "Brighton" is a shorter spelling of "Brighton Hove".
    expect(findFdMatch(ev('Brighton', 'Man. United', at('2027-01-02T12:30:00Z')), matches)?.match.home.shortName).toBe('Brighton Hove');
    expect(findFdMatch(ev('Brighton & Hove Albion', 'Manchester United', at('2027-01-02T12:30:00Z')), matches)?.match.home.shortName).toBe('Brighton Hove');
    // "Sporting" = "Sporting CP" (club words); "FC Barcelona" = "Barça"'s full name.
    expect(findFdMatch(ev('Sporting', 'Santa Clara', at('2027-01-02T20:30:00Z')), matches)?.match.home.shortName).toBe('Sporting CP');
    expect(findFdMatch(ev('Espanyol', 'FC Barcelona', at('2027-01-02T20:00:00Z')), matches)?.match.away.shortName).toBe('Barça');
    expect(findFdMatch(ev('Lens', 'Paris Saint-Germain', at('2027-01-03T19:45:00Z')), matches)?.match.away.shortName).toBe('PSG');
    // "Vitória SC" is a shorter spelling of "Vitória de Guimarães" (Rio Ave, the other side, is surely the same team).
    expect(findFdMatch(ev('Vitória de Guimarães', 'Rio Ave', at('2027-01-03T20:30:00Z')), matches)?.match.home.shortName).toBe('Vitória SC');
    // Joiners do not count: "Atlético Madrid" = "Club Atlético de Madrid".
    expect(findFdMatch(ev('Rayo Vallecano', 'Atlético Madrid', at('2027-01-02T13:00:00Z')), matches)?.match.away.shortName).toBe('Atleti');
  });

  it('the app\'s crest index identity (its aliases) counts as the same team', () => {
    const e = ev('Rayo Vallecano', 'Colchoneros', at('2027-01-02T13:00:00Z'));
    expect(findFdMatch(e, matches)).toBeUndefined(); // a nickname: nothing in the names
    const sameTeam = (name: string, t: { name: string }) => name === 'Colchoneros' && t.name === 'Club Atlético de Madrid';
    expect(findFdMatch(e, matches, { sameTeam })?.match.away.shortName).toBe('Atleti');
  });

  it('within ±3 hours of the guide\'s start only: a replay days later never takes the score', () => {
    const k = at('2027-01-02T11:30:00Z');
    expect(findFdMatch(ev('Cagliari', 'Genoa', k + 2.9 * H), matches)).toBeDefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k - 2.9 * H), matches)).toBeDefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k + 3.1 * H), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k + 48 * H), matches)).toBeUndefined();
    // Marked (or inferred) replays, highlights and delayed broadcasts: never, even at the same time.
    for (const replay of ['replay', 'highlights', 'delayed']) expect(findFdMatch(ev('Cagliari', 'Genoa', k + H, { replay }), matches)).toBeUndefined();
  });

  it('an uneven window when asked (a TV listing\'s kick-off: 45 min before to 3 h after the start)', () => {
    const k = at('2027-01-02T11:30:00Z');
    const uneven = { before: 45 * 60_000, after: 3 * H };
    expect(findFdMatch(ev('Cagliari', 'Genoa', k - 2.9 * H), matches, uneven)).toBeDefined(); // kick-off 2.9 h after the start
    expect(findFdMatch(ev('Cagliari', 'Genoa', k + 40 * 60_000), matches, uneven)).toBeDefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k + 50 * 60_000), matches, uneven)).toBeUndefined();
  });

  it('is conservative: football only, first teams only, both sides needed, no guess between two fixtures', () => {
    const k = at('2027-01-02T11:30:00Z');
    expect(findFdMatch(ev('Cagliari', 'Genoa', k, { sport: 'other', discipline: 'other' }), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k, { discipline: 'futsal' }), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari Primavera', 'Genoa Primavera', k), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari', 'Genoa', k, { competition: 'Serie A Femminile' }), matches)).toBeUndefined();
    // A TV listing's women's marker ("… (F)") too.
    expect(findFdMatch(ev('Cagliari', 'Genoa', k, { rawTitle: 'Cagliari x Genoa (F)' }), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari B', 'Genoa', k), matches)).toBeUndefined();
    expect(findFdMatch(ev('Cagliari', 'Sampdoria', k), matches)).toBeUndefined();
    expect(findFdMatch({ ...ev('Cagliari', 'Genoa', k), participants: ['Cagliari'] }, matches)).toBeUndefined();
    // Two short spellings, neither side surely the team: no.
    expect(findFdMatch(ev('Brighton', 'Man', at('2027-01-02T12:30:00Z')), matches)).toBeUndefined();
    // The same pair twice in the window (a data glitch): no guess.
    const twin: FdMatch = { ...byTeams('Cagliari'), id: 1, kickoff: at('2027-01-02T12:00:00Z') };
    const twice = [...matches, twin].sort((a, b) => a.kickoff - b.kickoff);
    expect(findFdMatch(ev('Cagliari', 'Genoa', k), twice)).toBeUndefined();
  });

  it('a three-letter code counts only written as one ("COR"), and a variant is never a longer spelling', () => {
    const t = byTeams('Cagliari').home;
    expect(fdSideAgreement('CAG', t)).toBe(2);
    expect(fdSideAgreement('Cag', t)).toBe(0);
    expect(fdSideAgreement('Cagliari Calcio', t)).toBe(2);
    expect(fdSideAgreement('Cagliari U19', t)).toBe(0);
    expect(fdSideAgreement('Corinthians', { id: 1, name: 'SC Corinthians Paulista', shortName: 'Corinthians', tla: 'COR' })).toBe(2);
    expect(fdSideAgreement('COR', { id: 1, name: 'SC Corinthians Paulista', shortName: 'Corinthians', tla: 'COR' })).toBe(2);
  });
});

describe('crests of the covered leagues\' teams', () => {
  const ppl = parseFdTeams(load('football-data-teams-ppl.json'));
  const index = buildFdTeamIndex({ PPL: ppl.teams, CL: ppl.teams.filter((t) => t.shortName === 'SL Benfica' || t.shortName === 'Porto') });

  it('reads the shell\'s compact list and indexes names, short names and codes', () => {
    expect(ppl.code).toBe('PPL');
    expect(ppl.teams).toHaveLength(18);
    expect(index.size).toBe(18);
    expect(fdIndexTeam(index, 'Benfica')?.id).toBe(1903);
    expect(fdIndexTeam(index, 'SL Benfica')?.id).toBe(1903);
    expect(fdIndexTeam(index, 'Sporting Clube de Braga')?.id).toBe(5613);
    expect(fdIndexTeam(index, 'Braga')?.id).toBe(5613);
    expect(fdIndexTeam(index, 'FCP')?.id).toBe(503);
    expect(fdIndexTeam(index, 'Benfica')?.comps).toEqual(['PPL', 'CL']);
  });

  it('a crest only when the context agrees (competition country, the other side, or a covered international list)', () => {
    const e = (a: string, b: string, extra: { country?: string; competition?: string } = {}) => ({ participants: [a, b], discipline: 'football', ...extra });
    expect(fdIndexCrests(index, e('Nacional', 'Benfica'))).toEqual(['https://crests.football-data.org/5529.png', 'https://crests.football-data.org/1903.png']);
    expect(fdIndexCrests(index, e('Nacional', 'Peñarol'))).toBeUndefined(); // Uruguay: not CD Nacional
    expect(fdIndexCrests(index, e('Nacional', 'Peñarol'), (n) => (n === 'Peñarol' ? 'UY' : undefined))).toBeUndefined();
    expect(fdIndexCrests(index, e('Nacional', 'Leixões', { country: 'PT' }))).toEqual(['https://crests.football-data.org/5529.png', undefined]);
    expect(fdIndexCrests(index, e('Porto', 'Arsenal', { competition: 'UEFA Champions League' }))?.[0]).toBe('https://crests.football-data.org/503.png');
    expect(fdIndexCrests(index, e('Braga', 'Arsenal', { competition: 'Liga dos Campeões' }))).toBeUndefined(); // Braga is not in the CL list here
    expect(fdIndexCrests(index, { ...e('Nacional', 'Benfica'), discipline: 'futsal' })).toBeUndefined();
    expect(fdInternationalCode('AFC Champions League')).toBeUndefined();
    expect(fdInternationalCode('Liga dos Campeões')).toBe('CL');
  });
});

describe('standings and top scorers', () => {
  const ppl = parseFdStandings(load('football-data-standings-ppl.json'))!;
  const cl = parseFdStandings(load('football-data-standings-cl.json'))!;
  const scorers = parseFdScorers(load('football-data-scorers-ppl.json'))!;

  it('reads a league table (one table, no group from "Matchday 18") and the season', () => {
    expect(ppl.code).toBe('PPL');
    expect(ppl.tables).toHaveLength(1);
    expect(ppl.tables[0]!.group).toBeUndefined();
    expect(ppl.tables[0]!.rows).toHaveLength(18);
    expect(ppl.tables[0]!.rows.slice(0, 3).map((r) => [r.position, r.team.shortName, r.points, r.played])).toEqual([[1, 'Porto', 46, 16], [2, 'SL Benfica', 43, 16], [3, 'Sporting CP', 33, 16]]);
    expect(ppl.tables[0]!.rows[0]).toMatchObject({ won: 15, draw: 1, lost: 0, goalsFor: 41, goalsAgainst: 13, goalDifference: 28 });
    expect(ppl.tables[0]!.rows[0]!.form).toBeUndefined(); // null on the free plan
    expect(fdSeasonLabel(ppl.season)).toBe('2026/27');
    expect(fdStandingOf(ppl, 498)?.position).toBe(3);
    expect(fdStandingOf(ppl, 1)).toBeUndefined();
  });

  it('reads the Champions League\'s league phase; groups are named; home / away tables are left out; form is read', () => {
    expect(cl.tables).toHaveLength(1);
    expect(cl.tables[0]!.stage).toBe('LEAGUE_STAGE');
    expect(cl.tables[0]!.rows).toHaveLength(36);
    const grouped = parseFdStandings({
      competition: { code: 'WC', name: 'FIFA World Cup' },
      standings: ['A', 'B'].flatMap((g) => ['TOTAL', 'HOME'].map((type) => ({
        stage: 'GROUP_STAGE', type, group: `GROUP_${g}`,
        table: [{ position: 1, team: { id: g.charCodeAt(0), name: `Team ${g}` }, playedGames: 1, won: 1, draw: 0, lost: 0, points: 3, goalsFor: 2, goalsAgainst: 0, goalDifference: 2, form: 'L,W,D,W,W,W' }],
      }))),
    })!;
    expect(grouped.tables.map((t) => t.group)).toEqual(['GROUP_A', 'GROUP_B']);
    expect(grouped.tables[0]!.rows[0]!.form).toEqual(['W', 'D', 'W', 'W', 'W']);
    expect(parseFdStandings({ standings: [] })).toBeUndefined();
  });

  it('reads the top scorers with shared ranks, assists and penalties', () => {
    expect(scorers.scorers[0]).toMatchObject({ rank: 1, player: 'Vangelis Pavlidis', team: { shortName: 'SL Benfica' }, goals: 19, assists: 5, penalties: 6, played: 16 });
    expect(scorers.scorers.slice(1, 5).map((s) => [s.rank, s.goals])).toEqual([[2, 9], [2, 9], [2, 9], [2, 9]]);
    expect(scorers.scorers[2]!.penalties).toBeUndefined(); // null: not shown
    expect(scorers.scorers.find((s) => s.goals === 8)!.rank).toBe(6);
  });

  it('zones only where the format fixes them, on a table of the expected size', () => {
    const t = ppl.tables[0]!;
    expect(fdZone('PPL', t, 1)).toBeUndefined(); // European places change by season: not shown
    expect(fdZone('PPL', t, 16)).toBe('relegationPlayoff');
    expect(fdZone('PPL', t, 17)).toBe('relegation');
    expect(fdZonesOf('PPL', t)).toEqual(['relegationPlayoff', 'relegation']);
    expect(fdZone('PPL', { ...t, rows: t.rows.slice(0, 17) }, 17)).toBeUndefined(); // unexpected size: none
    expect(fdZone('PPL', { ...t, group: 'GROUP_A' }, 17)).toBeUndefined();
    const c = cl.tables[0]!;
    expect([1, 8, 9, 24, 25, 36].map((p) => fdZone('CL', c, p))).toEqual(['knockout', 'knockout', 'knockoutPlayoff', 'knockoutPlayoff', 'eliminated', 'eliminated']);
    expect(fdZone('CL', { ...c, stage: 'LAST_16' }, 1)).toBeUndefined();
    expect(fdZone('XYZ', t, 1)).toBeUndefined();
    // Each rule's zones fit its size and do not overlap.
    for (const [code, rule] of Object.entries(FD_ZONES)) {
      const seen = new Set<number>();
      for (const [from, to] of rule.zones) for (let p = from; p <= to; p++) { expect(p, code).toBeLessThanOrEqual(rule.size); expect(seen.has(p), code).toBe(false); seen.add(p); }
    }
  });

  it('a phone\'s table keeps position, team, games and points; wider screens add W/D/L, goal difference and form', () => {
    expect(fdTableColumns(340)).toEqual(['played', 'points']);
    expect(fdTableColumns(380)).toEqual(['played', 'won', 'draw', 'lost', 'points']);
    expect(fdTableColumns(470)).toEqual(['played', 'won', 'draw', 'lost', 'goalDifference', 'points']);
    expect(fdTableColumns(900)).toEqual(['played', 'won', 'draw', 'lost', 'goalDifference', 'points']);
    expect(fdTableColumns(900, true)).toEqual(['played', 'won', 'draw', 'lost', 'goalDifference', 'points', 'form']);
    expect(fdTableColumns(600, true)).not.toContain('form');
  });
});
