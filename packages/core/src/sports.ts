/**
 * Sports data abstraction. NEXUS shows fixtures, scores and "where to watch" hints that link to
 * channels in the user's *own* sources. It never scrapes, restreams or bypasses DRM.
 *
 * No licensed sports-data API is configured in this repository, so the only provider shipped is
 * DemoSportsProvider, whose data is fictional and flagged `demo: true` everywhere.
 */
import type { Channel } from './types';
import { normalizeChannelName } from './epg';

export type MatchStatus = 'scheduled' | 'live' | 'finished' | 'postponed';

export interface SportsTeam { id: string; name: string; short: string }

export interface SportsMatch {
  id: string;
  sport: 'football' | 'basketball' | 'tennis' | 'motorsport' | 'other';
  competition: string;
  home: SportsTeam;
  away: SportsTeam;
  start: number;
  status: MatchStatus;
  score?: { home: number; away: number };
  minute?: number;
  /** Broadcaster names as published by the data provider (matched against the user's channels). */
  broadcasters: string[];
  /** True for fictional demo data. */
  demo: boolean;
}

export interface SportsProvider {
  readonly id: string;
  readonly demo: boolean;
  /** Attribution required by the data licence, shown in the UI. */
  readonly attribution: string;
  matches(range: { from: number; to: number }): Promise<SportsMatch[]>;
}

/** Links a match to channels in the user's sources whose name matches a listed broadcaster. */
export function whereToWatch(match: SportsMatch, channels: readonly Channel[]): Channel[] {
  const wanted = new Set(match.broadcasters.map(normalizeChannelName).filter(Boolean));
  if (!wanted.size) return [];
  return channels.filter((c) => wanted.has(normalizeChannelName(c.name)));
}

export function groupByStatus(matches: readonly SportsMatch[]): Record<'live' | 'upcoming' | 'finished', SportsMatch[]> {
  const sorted = [...matches].sort((a, b) => a.start - b.start);
  return {
    live: sorted.filter((m) => m.status === 'live'),
    upcoming: sorted.filter((m) => m.status === 'scheduled' || m.status === 'postponed'),
    finished: sorted.filter((m) => m.status === 'finished').reverse(),
  };
}

const T = (id: string, name: string, short: string): SportsTeam => ({ id, name, short });

/** Fictional fixtures relative to `now` (teams and competitions are invented). */
export class DemoSportsProvider implements SportsProvider {
  readonly id = 'demo';
  readonly demo = true;
  readonly attribution = 'Demo data — fictional teams and fixtures';
  constructor(private readonly now: () => number = Date.now) {}

  async matches({ from, to }: { from: number; to: number }): Promise<SportsMatch[]> {
    const n = this.now();
    const h = 3_600_000;
    const all: SportsMatch[] = [
      { id: 'd1', sport: 'football', competition: 'Demo League', home: T('aur', 'Aurora FC', 'AUR'), away: T('nor', 'Northgate United', 'NOR'), start: n - 0.75 * h, status: 'live', minute: 45, score: { home: 1, away: 0 }, broadcasters: ['Demo Sports 1'], demo: true },
      { id: 'd2', sport: 'football', competition: 'Demo League', home: T('riv', 'Riverside Athletic', 'RIV'), away: T('cas', 'Castle Rovers', 'CAS'), start: n + 2 * h, status: 'scheduled', broadcasters: ['Demo Sports 2'], demo: true },
      { id: 'd3', sport: 'basketball', competition: 'Demo Basketball Cup', home: T('sky', 'Skyline Hawks', 'SKY'), away: T('har', 'Harbour Lions', 'HAR'), start: n + 5 * h, status: 'scheduled', broadcasters: ['Demo Sports 1'], demo: true },
      { id: 'd4', sport: 'tennis', competition: 'Demo Open', home: T('p1', 'A. Silva', 'SIL'), away: T('p2', 'M. Novak', 'NOV'), start: n - 4 * h, status: 'finished', score: { home: 2, away: 1 }, broadcasters: [], demo: true },
    ];
    return all.filter((m) => m.start < to && m.start + 3 * h > from);
  }
}
