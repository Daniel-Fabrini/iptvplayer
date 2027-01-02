import matchesJson from '../../../../packages/core/test/fixtures/football-data-matches.json';
import standingsJson from '../../../../packages/core/test/fixtures/football-data-standings-ppl.json';
import teamsJson from '../../../../packages/core/test/fixtures/football-data-teams-ppl.json';
import type { NexusAndroidBridge } from '../native/bridge';
import { receiveFootballData, requestFootballData } from '../native/footballData';
import {
  MATCHES_EVERY_MS, MATCHES_LIVE_EVERY_MS, MIN_GAP_MS, STANDINGS_TTL, TEAMS_DELAY_MS, TEAMS_GAP_MS,
  _resetFootballData, ensureCompetition, ensureTeams, fdSnapshot, fdTeamIndex, matchesDue, refreshMatches, teamsDue,
} from './footballData';

/**
 * The football data layer against a stubbed shell: one request for the fixtures, the refresh intervals, the queue's
 * spacing, a 429's pause, the caches (localStorage) and the background crest index. No network.
 */
type Call = { id: string; path: string; query?: Record<string, string> };
let calls: Call[] = [];
let answer: (c: Call) => Record<string, unknown> = () => ({ ok: true, body: '{}' });
const bridge: Partial<NexusAndroidBridge> = {
  footballDataAvailable: () => true,
  footballDataRequest: (json: string) => {
    const c = JSON.parse(json) as Call;
    calls.push(c);
    queueMicrotask(() => receiveFootballData(JSON.stringify({ id: c.id, ...answer(c) })));
    return true;
  },
};
const T0 = new Date(2027, 0, 2, 13, 0).getTime();
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  localStorage.clear();
  calls = [];
  answer = (c) => ({ ok: true, body: JSON.stringify(c.path === '/matches' ? matchesJson : c.path.endsWith('/standings') ? standingsJson : c.path.endsWith('/teams') ? teamsJson : {}), available: 8, reset: 30 });
  window.NexusAndroid = bridge as NexusAndroidBridge;
  _resetFootballData();
});
afterEach(() => { delete window.NexusAndroid; vi.useRealTimers(); _resetFootballData(); });

describe('football data layer', () => {
  it('asks for one period (yesterday to a week ahead) and keeps it with its time', async () => {
    refreshMatches();
    await flush();
    expect(calls).toEqual([{ id: expect.any(String), path: '/matches', query: { dateFrom: '2027-01-01', dateTo: '2027-01-10' } }]);
    const s = fdSnapshot();
    expect(s.matches!.data).toHaveLength(13);
    expect(s.matches!.at).toBe(T0);
    expect(JSON.parse(localStorage.getItem('nexus.fd.matches.v1')!).data).toHaveLength(13);
    // Read back after a restart, without a request.
    _resetFootballData();
    expect(fdSnapshot().matches!.data).toHaveLength(13);
  });

  it('every 10 min at most; every 2 min only while a matched game is live and Sports is in front', async () => {
    refreshMatches();
    await flush();
    vi.advanceTimersByTime(MATCHES_LIVE_EVERY_MS);
    refreshMatches();
    await flush();
    expect(calls).toHaveLength(1);
    refreshMatches({ live: true });
    await flush();
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(MATCHES_LIVE_EVERY_MS - 1000);
    refreshMatches();
    await flush();
    expect(calls).toHaveLength(2);
    expect(matchesDue({ at: T0, range: '2027-01-01/2027-01-10' }, T0 + MATCHES_EVERY_MS, false)).toBe(true);
    expect(matchesDue({ at: T0, range: '2027-01-01/2027-01-10' }, T0 + MATCHES_EVERY_MS - 1, false)).toBe(false);
    // A new day: another period, whatever the time.
    expect(matchesDue({ at: T0, range: '2026-12-31/2027-01-09' }, T0 + 60_000, false)).toBe(true);
  });

  it('requests go one at a time, at least 7 s apart; a 429 pauses everything until its reset', async () => {
    answer = () => ({ ok: false, error: 'rate', reset: 40 });
    refreshMatches();
    await flush();
    expect(calls).toHaveLength(1);
    expect(fdSnapshot().errors.matches?.error).toBe('rate');
    ensureCompetition('PPL', 'standings');
    await flush();
    vi.advanceTimersByTime(39_000);
    await flush();
    expect(calls).toHaveLength(1); // paused by the 429
    answer = (c) => ({ ok: true, body: JSON.stringify(c.path.endsWith('/standings') ? standingsJson : matchesJson) });
    vi.advanceTimersByTime(1_500);
    await flush();
    expect(calls.map((c) => c.path)).toEqual(['/matches', '/competitions/PPL/standings']);
    ensureCompetition('PPL', 'scorers');
    await flush();
    expect(calls).toHaveLength(2); // the gap
    vi.advanceTimersByTime(MIN_GAP_MS);
    await flush();
    expect(calls.map((c) => c.path)).toEqual(['/matches', '/competitions/PPL/standings', '/competitions/PPL/scorers']);
    expect(calls[2]!.query).toEqual({ limit: '30' });
  });

  it('the minute\'s last requests: nothing more until the count resets', async () => {
    answer = () => ({ ok: true, body: JSON.stringify(matchesJson), available: 1, reset: 50 });
    refreshMatches();
    await flush();
    ensureCompetition('PPL', 'standings');
    vi.advanceTimersByTime(MIN_GAP_MS);
    await flush();
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(50_000);
    await flush();
    expect(calls).toHaveLength(2);
  });

  it('standings are kept 30 min (shown at once, refreshed after); a failure keeps the last table and is not retried at once', async () => {
    ensureCompetition('PPL', 'standings');
    await flush();
    expect(fdSnapshot().standings.PPL!.data.tables[0]!.rows[0]!.team.shortName).toBe('Porto');
    vi.advanceTimersByTime(STANDINGS_TTL - 60_000);
    ensureCompetition('PPL', 'standings');
    await flush();
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    answer = () => ({ ok: false, error: 'network' });
    ensureCompetition('PPL', 'standings');
    await flush();
    expect(calls).toHaveLength(2);
    expect(fdSnapshot().standings.PPL).toBeDefined();
    expect(fdSnapshot().errors['standings:PPL']!.error).toBe('network');
    vi.advanceTimersByTime(MIN_GAP_MS);
    ensureCompetition('PPL', 'standings');
    await flush();
    expect(calls).toHaveLength(2);
    ensureCompetition('XYZ', 'standings'); // not a covered competition
    expect(calls).toHaveLength(2);
  });

  it('the crest index: never at once, then one competition every 12 s, kept a week', async () => {
    ensureTeams();
    await flush();
    expect(calls).toHaveLength(0);
    vi.advanceTimersByTime(TEAMS_DELAY_MS);
    await flush();
    expect(calls.map((c) => c.path)).toEqual(['/competitions/BSA/teams']);
    vi.advanceTimersByTime(TEAMS_GAP_MS);
    await flush();
    expect(calls.map((c) => c.path)).toEqual(['/competitions/BSA/teams', '/competitions/PPL/teams']);
    expect(teamsDue()).not.toContain('BSA');
    expect(fdTeamIndex()!.size).toBe(18); // the fixture's teams (PPL), under both codes
  });

  it('without the shell\'s key nothing is asked', async () => {
    window.NexusAndroid = { ...bridge, footballDataAvailable: () => false } as NexusAndroidBridge;
    _resetFootballData();
    refreshMatches({ force: true });
    ensureCompetition('PPL', 'standings', true);
    ensureTeams(0);
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(calls).toHaveLength(0);
    expect(fdSnapshot().available).toBe(false);
  });

  it('the shell refusing a request, a broken answer and a silent shell are failures, never exceptions', async () => {
    const refusing = { footballDataRequest: () => false } as unknown as NexusAndroidBridge;
    await expect(requestFootballData('/matches', {}, refusing)).resolves.toEqual({ ok: false, error: 'refused' });
    const broken = { footballDataRequest: (j: string) => { queueMicrotask(() => receiveFootballData(JSON.stringify({ id: JSON.parse(j).id, ok: true, body: '{oops' }))); return true; } } as unknown as NexusAndroidBridge;
    await expect(requestFootballData('/matches', {}, broken)).resolves.toEqual({ ok: false, error: 'server' });
    const silent = { footballDataRequest: () => true } as unknown as NexusAndroidBridge;
    const p = requestFootballData('/matches', {}, silent);
    vi.advanceTimersByTime(30_000);
    await expect(p).resolves.toEqual({ ok: false, error: 'network' });
    delete window.NexusAndroid; // a browser: no shell
    await expect(requestFootballData('/matches')).resolves.toEqual({ ok: false, error: 'unavailable' });
  });
});
