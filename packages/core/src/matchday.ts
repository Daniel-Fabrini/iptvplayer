/**
 * Matchday follow model: reminders, reconciliation of followed matches against fresh data, notice
 * de-duplication keys and list filters. Pure functions; the app persists the state.
 */
import type { SportsMatch, MatchStatus, StatusGroup } from './sports';
import { statusGroup } from './sports';
import { normalizeText } from './sportsMatching';

export type ReminderMinutes = 30 | 15 | 5 | 0;
export const REMINDER_OPTIONS: readonly ReminderMinutes[] = [30, 15, 5, 0];

export interface FollowedMatch {
  id: string;
  reminders: ReminderMinutes[];
  start: number;
  status: MatchStatus;
  home: string;
  away: string;
  competition: string;
  followedAt: number;
}

export type NoticeType = 'reminder30' | 'reminder15' | 'reminder5' | 'started' | 'postponed' | 'cancelled' | 'time_changed';

export interface MatchNotice { key: string; type: NoticeType; matchId: string; at: number; start: number }

export function sanitizeReminders(v: unknown): ReminderMinutes[] {
  if (!Array.isArray(v)) return [];
  return REMINDER_OPTIONS.filter((r) => v.includes(r));
}

export function followFrom(m: SportsMatch, reminders: readonly ReminderMinutes[], now: number): FollowedMatch {
  return { id: m.id, reminders: sanitizeReminders(reminders), start: m.start, status: m.status, home: m.home.name, away: m.away.name, competition: m.competition.name, followedAt: now };
}

/** De-duplication key (same format as the Android shell). */
export function matchNoticeKey(id: string, type: NoticeType, start: number): string {
  if (type === 'cancelled') return `${id}:cancelled`;
  if (type === 'postponed') return `${id}:postponed:${start}`;
  return `${id}:${type}:${start}`;
}

const reminderType = (r: ReminderMinutes): NoticeType => (r === 0 ? 'started' : (`reminder${r}` as NoticeType));

/** Future reminder instants for a followed match (none once it is not upcoming). */
export function reminderSchedule(f: FollowedMatch, now: number): { at: number; type: NoticeType }[] {
  if (statusGroup(f.status) !== 'upcoming') return [];
  return f.reminders.map((r) => ({ at: f.start - r * 60_000, type: reminderType(r) })).filter((x) => x.at > now).sort((a, b) => a.at - b.at);
}

/**
 * Compares a follow with fresh data. Returns the updated follow and the notices that change implies:
 * cancelled, postponed, time changed (> 1 min), started (only when the viewer asked for a kick-off reminder).
 */
export function reconcile(f: FollowedMatch, m: SportsMatch, now: number): { follow: FollowedMatch; notices: MatchNotice[] } {
  const notices: MatchNotice[] = [];
  const push = (type: NoticeType, start: number) => notices.push({ key: matchNoticeKey(f.id, type, start), type, matchId: f.id, at: now, start });
  if (m.status !== f.status) {
    if (m.status === 'cancelled') push('cancelled', m.start);
    else if (m.status === 'postponed') push('postponed', m.start);
    else if (statusGroup(m.status) === 'live' && statusGroup(f.status) === 'upcoming' && f.reminders.includes(0)) push('started', m.start);
  }
  if (Math.abs(m.start - f.start) > 60_000 && m.status !== 'cancelled' && statusGroup(m.status) !== 'finished') push('time_changed', m.start);
  return { follow: { ...f, start: m.start, status: m.status, home: m.home.name || f.home, away: m.away.name || f.away, competition: m.competition.name || f.competition }, notices };
}

export interface MatchFilter {
  group?: StatusGroup | 'all' | 'followed';
  competitionId?: string;
  country?: string;
  teamId?: string;
  query?: string;
  favouritesOnly?: boolean;
}

export interface FavouriteSets { teams: ReadonlySet<string>; competitions: ReadonlySet<string>; followed: ReadonlySet<string> }

export function filterMatches(list: readonly SportsMatch[], f: MatchFilter, fav: FavouriteSets): SportsMatch[] {
  const q = f.query ? normalizeText(f.query).trim() : '';
  return list.filter((m) => {
    if (f.group === 'followed' ? !fav.followed.has(m.id) : f.group && f.group !== 'all' && statusGroup(m.status) !== f.group) return false;
    if (f.competitionId && m.competition.id !== f.competitionId) return false;
    if (f.country && m.competition.country !== f.country) return false;
    if (f.teamId && m.home.id !== f.teamId && m.away.id !== f.teamId) return false;
    if (f.favouritesOnly && !fav.teams.has(m.home.id) && !fav.teams.has(m.away.id) && !fav.competitions.has(m.competition.id)) return false;
    if (q && !normalizeText([m.home.name, m.home.short, m.away.name, m.away.short, m.competition.name, m.competition.country ?? ''].join(' ')).includes(q)) return false;
    return true;
  });
}

export function countByGroup(list: readonly SportsMatch[]): Record<StatusGroup, number> {
  const c: Record<StatusGroup, number> = { live: 0, upcoming: 0, finished: 0, other: 0 };
  for (const m of list) c[statusGroup(m.status)]++;
  return c;
}
