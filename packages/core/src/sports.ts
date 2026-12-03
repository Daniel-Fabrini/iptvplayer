/**
 * Sports data abstraction (NEXUS Matchday). NEXUS shows fixtures, scores and "where to watch" hints
 * that link to channels in the user's *own* sources. It never scrapes, restreams or bypasses DRM.
 *
 * Providers implement SportsProvider and normalise into SportsMatch (times in UTC epoch ms, a
 * provider-independent status). The UI never sees provider JSON, so another provider can be added
 * without touching it. See docs/matchday.md. DemoSportsProvider is fictional and only for tests.
 */
import type { Channel } from './types';
import { normalizeChannelName } from './epg';

/**
 * Match state. `halftime`, `extra_time` and `penalties` are in-play states; `postponed`, `cancelled`,
 * `suspended` and `delayed` are neither upcoming nor finished; `awarded` is a result decided off the pitch.
 */
export type MatchStatus =
  | 'scheduled' | 'delayed'
  | 'live' | 'halftime' | 'extra_time' | 'penalties'
  | 'finished' | 'awarded'
  | 'postponed' | 'cancelled' | 'suspended';

export type StatusGroup = 'live' | 'upcoming' | 'finished' | 'other';

const GROUP: Record<MatchStatus, StatusGroup> = {
  scheduled: 'upcoming', delayed: 'upcoming',
  live: 'live', halftime: 'live', extra_time: 'live', penalties: 'live',
  finished: 'finished', awarded: 'finished',
  postponed: 'other', cancelled: 'other', suspended: 'other',
};
export const statusGroup = (s: MatchStatus): StatusGroup => GROUP[s];
export const isInPlay = (s: MatchStatus) => GROUP[s] === 'live';

export interface SportsTeam {
  id: string;
  name: string;
  short: string;
  /** Three-letter code, when the provider has one. */
  tla?: string;
  /** Crest URL from the provider (copyrighted: shown only when the viewer turns crests on). */
  crest?: string;
}

export interface SportsCompetition {
  id: string;
  name: string;
  code?: string;
  emblem?: string;
  /** Area / country name and code as published by the provider (e.g. "Portugal", "POR"). */
  country?: string;
  countryCode?: string;
}

export interface SportsScore { home: number; away: number }

/** In-match event, only when the provider's plan includes it (never derived or invented). */
export interface SportsMatchEvent {
  minute: number;
  injuryTime?: number;
  kind: 'goal' | 'own_goal' | 'penalty_goal' | 'yellow' | 'second_yellow' | 'red' | 'substitution';
  side: 'home' | 'away';
  player?: string;
  detail?: string;
}

export interface SportsMatch {
  /** Provider-scoped id, e.g. "fd:330299". Stable across refreshes. */
  id: string;
  provider: string;
  sport: 'football' | 'basketball' | 'tennis' | 'motorsport' | 'other';
  competition: SportsCompetition;
  home: SportsTeam;
  away: SportsTeam;
  /** Kick-off, UTC epoch ms. */
  start: number;
  status: MatchStatus;
  /** Current (in play) or final score; absent before kick-off. */
  score?: SportsScore;
  halfTime?: SportsScore;
  penalties?: SportsScore;
  minute?: number;
  injuryTime?: number;
  stage?: string;
  matchday?: number;
  venue?: string;
  /** When the provider last changed this match, UTC epoch ms. */
  lastUpdated?: number;
  events?: SportsMatchEvent[];
  /** Per-side statistics exactly as the provider names them (e.g. ball_possession). */
  statistics?: { home: Record<string, number>; away: Record<string, number> };
  /** Broadcaster names published by the data provider (none for football-data.org). */
  broadcasters: string[];
  /** True for fictional demo data. */
  demo: boolean;
}

export interface SportsProvider {
  readonly id: string;
  readonly demo: boolean;
  /** Attribution required by the data licence, shown in the UI. */
  readonly attribution: string;
  /** Matches starting in [from, to) (UTC epoch ms). */
  matches(range: { from: number; to: number }, opts?: { signal?: AbortSignal }): Promise<SportsMatch[]>;
  /** One match by NEXUS id, with details when the provider has them; undefined when unknown. */
  match?(id: string, opts?: { signal?: AbortSignal }): Promise<SportsMatch | undefined>;
}

/**
 * Links a match to channels whose name equals a broadcaster *published by the data provider*.
 * (Channel names alone are never evidence: see sportsMatching.ts for guide-based links.)
 */
export function whereToWatch(match: SportsMatch, channels: readonly Channel[]): Channel[] {
  const wanted = new Set(match.broadcasters.map(normalizeChannelName).filter(Boolean));
  if (!wanted.size) return [];
  return channels.filter((c) => wanted.has(normalizeChannelName(c.name)));
}

/** Live first (by kick-off), upcoming by kick-off, finished most recent first, then the rest. */
export function groupByStatus(matches: readonly SportsMatch[]): Record<StatusGroup, SportsMatch[]> {
  const sorted = [...matches].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const out: Record<StatusGroup, SportsMatch[]> = { live: [], upcoming: [], finished: [], other: [] };
  for (const m of sorted) out[statusGroup(m.status)].push(m);
  out.finished.reverse();
  return out;
}

const T = (id: string, name: string, short: string): SportsTeam => ({ id, name, short });
const DEMO_COMP: SportsCompetition = { id: 'demo', name: 'Demo League' };

/** Fictional fixtures relative to `now` (teams and competitions are invented). Tests only. */
export class DemoSportsProvider implements SportsProvider {
  readonly id = 'demo';
  readonly demo = true;
  readonly attribution = 'Demo data — fictional teams and fixtures';
  constructor(private readonly now: () => number = Date.now) {}

  async matches({ from, to }: { from: number; to: number }): Promise<SportsMatch[]> {
    const n = this.now();
    const h = 3_600_000;
    const base = { provider: 'demo', sport: 'football' as const, competition: DEMO_COMP, demo: true };
    const all: SportsMatch[] = [
      { ...base, id: 'demo:d1', home: T('aur', 'Aurora FC', 'AUR'), away: T('nor', 'Northgate United', 'NOR'), start: n - 0.75 * h, status: 'live', minute: 45, score: { home: 1, away: 0 }, broadcasters: ['Demo Sports 1'] },
      { ...base, id: 'demo:d2', home: T('riv', 'Riverside Athletic', 'RIV'), away: T('cas', 'Castle Rovers', 'CAS'), start: n + 2 * h, status: 'scheduled', broadcasters: ['Demo Sports 2'] },
      { ...base, id: 'demo:d3', home: T('sky', 'Skyline Hawks', 'SKY'), away: T('har', 'Harbour Lions', 'HAR'), start: n + 5 * h, status: 'postponed', broadcasters: [] },
      { ...base, id: 'demo:d4', home: T('p1', 'Lakeside FC', 'LAK'), away: T('p2', 'Hillcrest Town', 'HIL'), start: n - 4 * h, status: 'finished', score: { home: 2, away: 1 }, broadcasters: [] },
    ];
    return all.filter((m) => m.start >= from && m.start < to);
  }
}
