import { describe, it, expect } from 'vitest';
import fixture from './fixtures/football-data-match-330299.json';
import { mapFootballDataMatch, FootballDataProvider, SportsApiError, zonedDayRange, zonedYmd, findBroadcasts, programmeNamesMatch, followFrom, reminderSchedule, reconcile, matchNoticeKey, filterMatches, countByGroup } from '../src';
import type { SportsMatch } from '../src';

const m = mapFootballDataMatch(fixture)!;

describe('football-data adapter', () => {
  it('maps the official example', () => {
    expect(m.id).toBe('fd:330299');
    expect(m.status).toBe('finished');
    expect(m.score).toEqual({ home: 1, away: 1 });
    expect(m.events?.length).toBeGreaterThan(0);
    expect(m.demo).toBe(false);
  });
  it('drops scores before kick-off and unknown statuses', () => {
    const s = mapFootballDataMatch({ ...fixture, status: 'TIMED' })!;
    expect(s.status).toBe('scheduled'); expect(s.score).toBeUndefined();
    expect(mapFootballDataMatch({ ...fixture, status: 'WHAT' })).toBeUndefined();
  });
  it('maps errors', async () => {
    const p = new FootballDataProvider({ get: async () => new Response('', { status: 401, headers: { 'X-Nexus-Error': 'NoSportsKey' } }) });
    await expect(p.matches({ from: 0, to: 1 })).rejects.toMatchObject({ kind: 'no_key' });
    const q = new FootballDataProvider({ get: async () => new Response('', { status: 429, headers: { 'Retry-After': '30' } }) });
    const e = await q.matches({ from: 0, to: 1 }).catch((x) => x);
    expect(e).toBeInstanceOf(SportsApiError); expect(e.retryAfterSec).toBe(30);
  });
  it('trims to the range and asks UTC dates', async () => {
    let path = '';
    const p = new FootballDataProvider({ get: async (x) => { path = x; return Response.json({ matches: [fixture, fixture] }); } });
    const out = await p.matches({ from: m.start - 1000, to: m.start + 1000 });
    expect(out).toHaveLength(1);
    expect(path).toMatch(/dateFrom=\d{4}-\d{2}-\d{2}&dateTo=/);
  });
});

describe('time zones', () => {
  it('Lisbon DST day lengths', () => {
    const r = zonedDayRange('2026-03-29', 'Europe/Lisbon');
    expect(r.to - r.from).toBe(23 * 3600_000);
    expect(zonedDayRange('2026-10-25', 'Europe/Lisbon').to - zonedDayRange('2026-10-25', 'Europe/Lisbon').from).toBe(25 * 3600_000);
  });
  it('São Paulo midnight', () => {
    const r = zonedDayRange('2026-12-03', 'America/Sao_Paulo');
    expect(new Date(r.from).toISOString()).toBe('2026-12-03T03:00:00.000Z');
    expect(zonedYmd(Date.parse('2026-12-04T02:30:00Z'), 'America/Sao_Paulo')).toBe('2026-12-03');
  });
});

const base = (over: Partial<SportsMatch> = {}): SportsMatch => ({ ...m, status: 'scheduled', score: undefined, home: { id: '1', name: 'Sporting Clube de Portugal', short: 'Sporting' }, away: { id: '2', name: 'Sport Lisboa e Benfica', short: 'Benfica' }, start: 1_000_000_000_000, ...over });

describe('broadcast matching', () => {
  const ch = (name: string, epgId: string) => ({ id: name, name, url: 'x', epgId }) as never;
  it('needs both teams in the guide', () => {
    const match = base();
    const guide = { range: (id?: string) => id === 'a' ? [{ channelId: 'a', title: 'Liga: Sporting x Benfica', start: match.start - 600_000, stop: match.start + 7_000_000 }] : id === 'b' ? [{ channelId: 'b', title: 'Benfica TV news', start: match.start, stop: match.start + 3_600_000 }] : [] } as never;
    const out = findBroadcasts(match, [ch('Sport TV 1', 'a'), ch('BTV', 'b'), ch('Sport TV 2', 'c')], guide);
    expect(out.map((x) => x.channel.name)).toEqual(['Sport TV 1']);
    expect(programmeNamesMatch({ title: 'Benfica highlights' } as never, match)).toBe(false);
  });
});

describe('follows', () => {
  it('schedules future reminders only', () => {
    const f = followFrom(base(), [30, 5, 0], 0);
    const now = base().start - 20 * 60_000;
    expect(reminderSchedule(f, now).map((x) => x.type)).toEqual(['reminder5', 'started']);
    expect(reminderSchedule({ ...f, status: 'postponed' }, 0)).toEqual([]);
  });
  it('reconciles changes', () => {
    const f = followFrom(base(), [0], 0);
    expect(reconcile(f, base({ status: 'cancelled' }), 1).notices.map((n) => n.key)).toEqual([`${m.id}:cancelled`]);
    expect(reconcile(f, base({ start: base().start + 3600_000 }), 1).notices[0]!.type).toBe('time_changed');
    expect(reconcile(f, base({ status: 'live' }), 1).notices[0]!.type).toBe('started');
    expect(reconcile(f, base(), 1).notices).toEqual([]);
    expect(matchNoticeKey('fd:1', 'reminder15', 5)).toBe('fd:1:reminder15:5');
  });
  it('filters and counts', () => {
    const list = [base(), base({ id: 'fd:9', status: 'live' })];
    const fav = { teams: new Set<string>(), competitions: new Set<string>(), followed: new Set(['fd:9']) };
    expect(filterMatches(list, { group: 'followed' }, fav).map((x) => x.id)).toEqual(['fd:9']);
    expect(filterMatches(list, { query: 'benfica' }, fav)).toHaveLength(2);
    expect(filterMatches(list, { favouritesOnly: true }, fav)).toHaveLength(0);
    expect(countByGroup(list)).toEqual({ live: 1, upcoming: 1, finished: 0, other: 0 });
  });
});
