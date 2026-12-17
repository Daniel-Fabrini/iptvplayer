import type { Programme } from './types';

/**
 * Programme reminders — pure model, scheduling and reconciliation against a fresh guide.
 * Platform code (the web app's store, the Android shell's AlarmManager) only stores and fires
 * what is computed here.
 *
 * Identity: one reminder per (channel, programme start). Creating the same reminder twice updates it.
 */

export const REMINDER_LEADS = [0, 5, 10, 15, 30] as const;
export type ReminderLead = (typeof REMINDER_LEADS)[number];
export const DEFAULT_REMINDER_LEAD: ReminderLead = 5;
/** Hard cap on stored reminders (AlarmManager and storage both stay small). */
export const MAX_REMINDERS = 200;
const MINUTE = 60_000;
/** How far from the stored start a programme with the same title may have moved and still be "the same". */
export const RECONCILE_WINDOW_MS = 6 * 3600_000;

/**
 * - `scheduled`: matches the guide (or the guide has no data for that time yet).
 * - `moved`: the programme now starts at a different time (start/stop updated; the reminder follows it).
 * - `removed`: the guide covers that time and the programme is no longer listed (never fires).
 */
export type ReminderStatus = 'scheduled' | 'moved' | 'removed';

export interface Reminder {
  /** reminderId(channelKey, start) of the programme it was created for. Stays stable when the programme moves. */
  id: string;
  channelKey: string;
  channelName: string;
  epgId?: string;
  title: string;
  start: number;
  stop: number;
  leadMinutes: ReminderLead;
  status: ReminderStatus;
  createdAt: number;
}

export const reminderId = (channelKey: string, start: number): string => `${channelKey}@${start}`;
export const isReminderLead = (v: unknown): v is ReminderLead => typeof v === 'number' && (REMINDER_LEADS as readonly number[]).includes(v);

/** When the reminder fires (epoch ms). */
export const reminderFireAt = (r: Pick<Reminder, 'start' | 'leadMinutes'>): number => r.start - r.leadMinutes * MINUTE;

export interface ReminderInput {
  channelKey: string;
  channelName: string;
  epgId?: string;
  programme: Pick<Programme, 'title' | 'start' | 'stop'>;
  leadMinutes?: ReminderLead;
}

/** Builds a reminder, or undefined when the programme has already started (only future programmes). */
export function createReminder(input: ReminderInput, now: number): Reminder | undefined {
  const { programme: p } = input;
  if (!input.channelKey || !p.title || !(p.stop > p.start) || !(p.start > now)) return undefined;
  return {
    id: reminderId(input.channelKey, p.start),
    channelKey: input.channelKey, channelName: input.channelName || input.channelKey,
    ...(input.epgId ? { epgId: input.epgId } : {}),
    title: p.title, start: p.start, stop: p.stop,
    leadMinutes: input.leadMinutes ?? DEFAULT_REMINDER_LEAD, status: 'scheduled', createdAt: now,
  };
}

/** Adds or replaces (same id, or same channel + start after a move) and keeps the list sorted by start. */
export function upsertReminder(list: readonly Reminder[], r: Reminder): Reminder[] {
  const rest = list.filter((x) => x.id !== r.id && !(x.channelKey === r.channelKey && x.start === r.start));
  return sortReminders([...rest, r]).slice(0, MAX_REMINDERS);
}

export const sortReminders = (list: readonly Reminder[]): Reminder[] => [...list].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

/** Whether a reminder exists for this channel's programme (by id or by its current start). */
export function findReminder(list: readonly Reminder[], channelKey: string, start: number): Reminder | undefined {
  const id = reminderId(channelKey, start);
  return list.find((r) => r.id === id || (r.channelKey === channelKey && r.start === start));
}

/** Drops reminders whose programme has ended. Started-but-not-ended ones stay (the viewer can still open the channel). */
export const expireReminders = (list: readonly Reminder[], now: number): Reminder[] => list.filter((r) => r.stop > now);

/** The part of an EPG index reconciliation needs (EpgIndex satisfies it). */
export interface ReminderGuide {
  range(channelId: string | undefined, from: number, to: number): Programme[];
}

const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Checks reminders against a freshly loaded guide:
 * - same title at the same start → unchanged (stop refreshed);
 * - same title nearby (within RECONCILE_WINDOW_MS) → follows it, status `moved`;
 * - the guide lists programmes around that time but not this one → `removed`;
 * - the guide has nothing for that channel/time (not loaded, no epgId) → left as is.
 * A `removed` reminder comes back to `scheduled` if the programme reappears. Pure; returns the same
 * array instance when nothing changed.
 */
export function reconcileReminders(list: readonly Reminder[], guide: ReminderGuide | undefined, now: number): Reminder[] {
  if (!guide) return list as Reminder[];
  let changed = false;
  const out = list.map((r) => {
    if (!r.epgId || r.stop <= now) return r;
    const around = guide.range(r.epgId, r.start - RECONCILE_WINDOW_MS, r.start + RECONCILE_WINDOW_MS);
    if (around.length === 0) return r;
    const title = norm(r.title);
    const same = around.filter((p) => norm(p.title) === title);
    const exact = same.find((p) => p.start === r.start);
    let next: Reminder = r;
    if (exact) {
      next = { ...r, stop: exact.stop, status: r.status === 'removed' ? 'scheduled' : r.status };
    } else if (same.length) {
      const best = same.reduce((a, b) => (Math.abs(b.start - r.start) < Math.abs(a.start - r.start) ? b : a));
      next = best.stop > now ? { ...r, start: best.start, stop: best.stop, status: 'moved' } : { ...r, status: 'removed' };
    } else {
      // Only call it removed when the guide actually covers the programme's slot.
      const covered = around.some((p) => p.start <= r.start && p.stop > r.start) || (around.some((p) => p.stop <= r.start) && around.some((p) => p.start >= r.start));
      if (covered) next = { ...r, status: 'removed' };
    }
    if (next.start !== r.start || next.stop !== r.stop || next.status !== r.status) { changed = true; return next; }
    return r;
  });
  return changed ? sortReminders(out) : (list as Reminder[]);
}

/** One alarm for the platform scheduler. */
export interface ScheduledAlarm {
  id: string;
  at: number;
  channelKey: string;
  channelName: string;
  title: string;
  start: number;
  stop: number;
}

/** Late reminders still fire if missed by less than this (device asleep, app just opened). */
export const MISSED_GRACE_MS = 2 * MINUTE;

/**
 * Alarms to (re)schedule: every non-removed reminder whose fire time is still ahead (or missed by
 * less than MISSED_GRACE_MS) and whose programme has not ended. Sorted by fire time, bounded.
 */
export function scheduleReminders(list: readonly Reminder[], now: number, max = MAX_REMINDERS): ScheduledAlarm[] {
  const out: ScheduledAlarm[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (r.status === 'removed' || r.stop <= now || seen.has(r.id)) continue;
    const at = reminderFireAt(r);
    if (at < now - MISSED_GRACE_MS) continue;
    seen.add(r.id);
    out.push({ id: r.id, at: Math.max(at, now), channelKey: r.channelKey, channelName: r.channelName, title: r.title, start: r.start, stop: r.stop });
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(0, max);
}

/** Reminders that are due now (fire time passed, not yet notified), for in-app notification. */
export function dueReminders(list: readonly Reminder[], now: number, notified: ReadonlySet<string>): Reminder[] {
  return list.filter((r) => r.status !== 'removed' && !notified.has(r.id) && reminderFireAt(r) <= now && r.stop > now && reminderFireAt(r) >= now - Math.max(MISSED_GRACE_MS, r.leadMinutes * MINUTE + MISSED_GRACE_MS));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates untrusted stored/imported data. Invalid entries are dropped; duplicates keep the first. */
export function sanitizeReminders(data: unknown): Reminder[] {
  if (!Array.isArray(data)) return [];
  const out: Reminder[] = [];
  const ids = new Set<string>();
  for (const r of data.slice(0, MAX_REMINDERS * 2)) {
    if (!isObj(r)) continue;
    const { channelKey, channelName, title, start, stop } = r;
    if (typeof channelKey !== 'string' || !channelKey || channelKey.length > 1024 || typeof title !== 'string' || !title || !num(start) || !num(stop) || stop <= start) continue;
    const id = typeof r.id === 'string' && r.id && r.id.length <= 1100 ? r.id : reminderId(channelKey, start);
    if (ids.has(id)) continue;
    ids.add(id);
    out.push({
      id, channelKey, channelName: typeof channelName === 'string' && channelName ? channelName.slice(0, 200) : channelKey,
      ...(typeof r.epgId === 'string' && r.epgId ? { epgId: r.epgId.slice(0, 512) } : {}),
      title: title.slice(0, 300), start, stop,
      leadMinutes: isReminderLead(r.leadMinutes) ? r.leadMinutes : DEFAULT_REMINDER_LEAD,
      status: r.status === 'moved' || r.status === 'removed' ? r.status : 'scheduled',
      createdAt: num(r.createdAt) ? r.createdAt : 0,
    });
  }
  return sortReminders(out).slice(0, MAX_REMINDERS);
}
