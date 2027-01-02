import { parseFdMatches, type FdMatch } from '@nexus/core';
import matchesJson from '../../../../../packages/core/test/fixtures/football-data-matches.json';
import { EventCollector, classifyProgramme, officialChip, officialScore, shownStatus, isMarkedLive, OFFICIAL_STALE, type SportsEvent } from './sportsModel';
import { eventsByFixture, officialOf, withOfficial } from './sportsOfficial';

/**
 * Official fixtures (football-data.org) on the hub's events: which event takes which fixture, the score in the guide's
 * order, and what the hub may then claim ("Ao vivo" only while the game is played, never before its kick-off, never on
 * a replay; a result never given away on a later airing). Real fixtures of the free plan (trimmed), fictional listings.
 */
const H = 3_600_000, M = 60_000;
const matches = parseFdMatches(matchesJson);
const KICK = Date.parse('2027-01-02T11:30:00Z'); // Cagliari 1–1 Genoa, IN_PLAY in the fixture
const event = (title: string, start: number, extra: { live?: boolean; category?: string } = {}): SportsEvent => {
  const c = new EventCollector();
  const p = { channelId: 'one', title, start, stop: start + 2 * H, category: extra.category ?? 'Futebol', ...(extra.live ? { live: true } : {}) };
  c.add(['one'], p, classifyProgramme(p, true, 'Mock Desporto'));
  return c.finish()[0]!;
};
const withScore = (m: FdMatch, home: number, away: number, status: FdMatch['status'] = 'IN_PLAY'): FdMatch =>
  ({ ...m, status, state: status === 'FINISHED' ? 'finished' : status === 'PAUSED' ? 'halftime' : status === 'IN_PLAY' ? 'live' : 'scheduled', score: { home, away } });

describe('official fixtures on the hub\'s events', () => {
  it('a listing takes its fixture: kick-off, state, competition, stage, teams with crests', () => {
    const e = event('Serie A: Cagliari vs Genoa', KICK - 15 * M);
    const o = officialOf(e, matches, KICK + 50 * M)!;
    expect(o).toMatchObject({
      id: 558473, kickoff: KICK, state: 'live', score: [1, 1], code: 'SA', competition: 'Serie A', matchday: 17, stage: 'REGULAR_SEASON',
      teams: [{ id: 104, name: 'Cagliari', crest: 'https://crests.football-data.org/104.png' }, { id: 107, name: 'Genoa' }],
    });
  });

  it('the score follows the guide\'s order of sides ("Man. United x Brighton" 1–2 when Brighton lead 2–1 at home)', () => {
    const brighton = matches.find((m) => m.home.shortName === 'Brighton Hove')!;
    const list = matches.map((m) => (m === brighton ? withScore(m, 2, 1) : m));
    const e = event('Man. United x Brighton', brighton.kickoff);
    const o = officialOf(e, list, brighton.kickoff + H)!;
    expect(o.score).toEqual([1, 2]);
    expect(o.teams.map((t) => t.name)).toEqual(['Man United', 'Brighton Hove']);
  });

  it('withOfficial keeps the same array when nothing changes, and only changed events are new objects', () => {
    const a = event('Serie A: Cagliari vs Genoa', KICK);
    const b = event('Mock FC Aurora vs Mock United', KICK);
    const first = withOfficial([a, b], matches, KICK + H);
    expect(first.changed).toHaveLength(1);
    expect(first.events[1]).toBe(b);
    const again = withOfficial(first.events, matches, KICK + H);
    expect(again.events).toBe(first.events);
    // No fixtures (the key removed, or nothing fetched): the official data goes.
    const none = withOfficial(first.events, [], 0);
    expect(none.events[0]!.official).toBeUndefined();
    expect(eventsByFixture(first.events).get(558473)).toBe(first.events[0]);
  });
});

describe('what the hub claims for a matched game', () => {
  const at = KICK + 50 * M;
  const matched = (title: string, start: number, list: readonly FdMatch[] = matches, fetched = at, extra: { live?: boolean } = {}) => {
    const e = event(title, start, extra);
    return withOfficial([e], list, fetched).events[0]!;
  };

  it('"Live" while the official state says so, even when the guide does not mark it live', () => {
    const e = matched('Cagliari x Genoa', KICK - 15 * M);
    expect(e.liveFlag).toBe(false);
    expect(shownStatus(e, at)).toBe('live');
    expect(isMarkedLive(e, at)).toBe(true);
    expect(officialChip(e, at)).toBe('live');
    expect(officialScore(e, at)).toBe('1–1');
  });

  it('never "Live" before the kick-off, even when the guide marks the build-up live', () => {
    const sporting = matches.find((m) => m.home.shortName === 'Sporting CP')!; // TIMED
    const e = matched('Liga Portugal: Sporting x Santa Clara', sporting.kickoff - 30 * M, matches, at, { live: true });
    const before = sporting.kickoff - 10 * M;
    expect(shownStatus(e, before)).toBe('onair');
    expect(officialScore(e, before)).toBeUndefined();
  });

  it('half-time, over, postponed', () => {
    const cag = matches[0]!;
    expect(officialChip(matched('Cagliari x Genoa', KICK, [withScore(cag, 1, 0, 'PAUSED')]), at)).toBe('halftime');
    const over = matched('Cagliari x Genoa', KICK, [withScore(cag, 2, 1, 'FINISHED')]);
    expect(shownStatus(over, at)).toBe('finished');
    expect(officialScore(over, at)).toBe('2–1');
    const postponed = matched('Cagliari x Genoa', KICK, [{ ...cag, status: 'POSTPONED', state: 'postponed', score: undefined }]);
    expect(officialChip(postponed, at)).toBe('postponed');
    expect(shownStatus(postponed, at)).toBe('onair');
    expect(officialScore(postponed, at)).toBeUndefined();
  });

  it('a live state not refreshed for 20 minutes is not trusted: the guide\'s own status again', () => {
    const e = matched('Cagliari x Genoa', KICK - 15 * M, matches, at);
    expect(shownStatus(e, at + OFFICIAL_STALE + M)).toBe('onair');
    expect(officialScore(e, at + OFFICIAL_STALE + M)).toBeUndefined();
  });

  it('a replay never takes the fixture; a later airing of a finished game does not give its result away', () => {
    const replay = matched('Reprise: Cagliari x Genoa', KICK + 2 * H);
    expect(replay.official).toBeUndefined();
    const over = withScore(matches[0]!, 2, 1, 'FINISHED');
    const later = matched('Cagliari x Genoa', KICK + 2.5 * H, [over], KICK + 2 * H);
    expect(later.official).toBeDefined();
    expect(officialChip(later, KICK + 2 * H)).toBeUndefined(); // this airing has not started
    expect(officialScore(later, KICK + 2 * H)).toBeUndefined();
    expect(shownStatus(later, KICK + 2 * H)).toBe('upcoming');
  });
});
