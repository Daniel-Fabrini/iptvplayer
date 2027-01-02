import { findFdMatch, type FdMatch, type FdTeam } from '@nexus/core';
import type { OfficialMatch, SportsEvent } from './sportsModel';

/**
 * The official fixture (football-data.org) of each football event the hub built from the viewer's guide, under core
 * findFdMatch's conservative rules (the same two teams in either order, ±3 h, never a replay). Pure: the data layer
 * (sportsData.ts) applies it when the fixtures or the events change. `sameTeam` is the app's own team identity (the
 * bundled crest index: "Inter de Milão" = "FC Internazionale Milano").
 */
export function officialOf(e: SportsEvent, matches: readonly FdMatch[], at: number, sameTeam?: (name: string, team: FdTeam) => boolean): OfficialMatch | undefined {
  const found = findFdMatch(e, matches, { sameTeam });
  if (!found) return undefined;
  const { match: m, swapped } = found;
  const [a, b] = swapped ? [m.away, m.home] : [m.home, m.away];
  const turn = (s: { home: number; away: number } | undefined): [number, number] | undefined => (s ? (swapped ? [s.away, s.home] : [s.home, s.away]) : undefined);
  const score = turn(m.score), penalties = turn(m.penalties);
  const side = (t: FdTeam) => ({ id: t.id, name: t.shortName ?? t.name, ...(t.crest ? { crest: t.crest } : {}) });
  return {
    id: m.id, kickoff: m.kickoff, state: m.state,
    ...(score ? { score } : {}), ...(penalties ? { penalties } : {}),
    code: m.competition.code, competition: m.competition.name, ...(m.competition.emblem ? { emblem: m.competition.emblem } : {}),
    ...(m.matchday ? { matchday: m.matchday } : {}), ...(m.stage ? { stage: m.stage } : {}), ...(m.group ? { group: m.group } : {}),
    teams: [side(a), side(b)],
    at,
  };
}

const same = (x: OfficialMatch | undefined, y: OfficialMatch | undefined) => JSON.stringify(x) === JSON.stringify(y);

/**
 * The events with their official fixtures (none when `matches` is empty). Returns the same array when nothing changed;
 * otherwise a new one where only the changed events are new objects (ids and keys stay), and the changed events.
 */
export function withOfficial(events: readonly SportsEvent[], matches: readonly FdMatch[], at: number, sameTeam?: (name: string, team: FdTeam) => boolean): { events: readonly SportsEvent[]; changed: SportsEvent[] } {
  const changed: SportsEvent[] = [];
  const out = events.map((e) => {
    const o = matches.length ? officialOf(e, matches, at, sameTeam) : undefined;
    if (same(o, e.official)) return e;
    const { official: _old, ...rest } = e;
    const next: SportsEvent = o ? { ...rest, official: o } : rest;
    changed.push(next);
    return next;
  });
  return changed.length ? { events: out, changed } : { events, changed };
}

/** Matched events by their fixture's id (the competition page links a fixture to the event, to watch it). */
export function eventsByFixture(events: readonly SportsEvent[]): Map<number, SportsEvent> {
  const out = new Map<number, SportsEvent>();
  for (const e of events) if (e.official && !out.has(e.official.id)) out.set(e.official.id, e);
  return out;
}
