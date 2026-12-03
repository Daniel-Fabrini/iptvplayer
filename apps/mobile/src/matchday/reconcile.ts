import { matchNoticeKey, reminderSchedule, statusGroup, type FollowedMatch, type MatchNotice, type SportsMatch } from '@nexus/core';
import { nativeBridge, type NexusAndroidBridge } from '../native/bridge';
import { matchdayStore } from './store';
import { inbox } from './inbox';
import { matchdaySettings, relayApiRoot, type MatchdaySettings } from './settings';
import { timeZoneStore } from './timezone';

/**
 * Glue between fresh data, followed matches, the inbox and reminders.
 * - reconcileMatches: fresh data → follow updates + inbox notices (+ a browser notification when granted).
 * - buildSchedule / syncSchedule: the reminder schedule handed to the Android shell (docs/matchday.md).
 * - dueBrowserReminders: in a browser (no shell) reminders only fire while the app is open.
 */
export interface ScheduleItem { id: string; providerId: string; home: string; away: string; competition: string; start: number; reminders: number[] }
export interface MatchdaySchedule { timeZone: string; relay: string | null; items: ScheduleItem[] }

/** Followed upcoming matches with future reminders or none (followed silently); started/finished matches are left out. */
export function buildSchedule(follows: readonly FollowedMatch[], settings: MatchdaySettings, timeZone: string, now: number): MatchdaySchedule {
  const items = follows
    .filter((f) => statusGroup(f.status) === 'upcoming' && f.start > now)
    .sort((a, b) => a.start - b.start)
    .map((f) => ({
      id: f.id, providerId: f.id.includes(':') ? f.id.slice(f.id.indexOf(':') + 1) : f.id,
      home: f.home, away: f.away, competition: f.competition, start: f.start, reminders: [...f.reminders],
    }));
  return { timeZone, relay: settings.source === 'relay' && settings.relayUrl ? relayApiRoot(settings.relayUrl) : null, items };
}

/** Hands the schedule to the Android shell. False in a browser or with an older shell. */
export function syncSchedule(bridge: NexusAndroidBridge | undefined = nativeBridge(), now = Date.now()): boolean {
  if (!bridge?.matchdaySchedule) return false;
  const json = JSON.stringify(buildSchedule(Object.values(matchdayStore.get().follows), matchdaySettings.get(), timeZoneStore.get(), now));
  try { return bridge.matchdaySchedule(json) === true; } catch { return false; }
}

type Notifier = (n: MatchNotice) => void;
let notifier: Notifier | undefined;
/** Shows a system notification for in-app notices (browser, permission granted). Set by runtime.ts. */
export function setBrowserNotifier(n: Notifier | undefined) { notifier = n; }

export function reconcileMatches(matches: readonly SportsMatch[], now = Date.now()): MatchNotice[] {
  const { notices } = matchdayStore.reconcileWith(matches, now);
  const fresh = inbox.add(notices);
  fresh.forEach((n) => notifier?.(n));
  return fresh;
}

/** How late a browser reminder may still be shown (the app was closed when it was due). */
export const BROWSER_REMINDER_GRACE_MS = 5 * 60_000;

/** Reminders due in (since, now] for followed matches, as notices (browser only). */
export function dueBrowserReminders(since: number, now: number): MatchNotice[] {
  const from = Math.max(since, now - BROWSER_REMINDER_GRACE_MS);
  const out: MatchNotice[] = [];
  for (const f of Object.values(matchdayStore.get().follows)) {
    for (const r of reminderSchedule(f, from)) {
      if (r.at <= now) out.push({ key: matchNoticeKey(f.id, r.type, f.start), type: r.type, matchId: f.id, at: r.at, start: f.start });
    }
  }
  return out;
}
