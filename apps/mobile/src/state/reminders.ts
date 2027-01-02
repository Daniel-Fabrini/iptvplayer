import {
  createReminder, dueReminders, expireReminders, reconcileReminders, sanitizeReminders, scheduleReminders, upsertReminder,
  isReminderLead, type Reminder, type ReminderGuide, type ReminderInput, type ReminderLead,
} from '@nexus/core';
import { nativeBridge, type NexusAndroidBridge } from '../native/bridge';
import { registerProfileSection } from './backup';
import { activeProfileId, createProfileStore, onProfileChange, profileKey, useProfileStore } from './profileScope';

/**
 * Programme reminders (pure rules in @nexus/core `reminders`). Persisted in localStorage
 * (`nexus.reminders.v1`) and included in backups.
 *
 * Delivery:
 * - Android shell with `remindersSchedule`: every change replaces the shell's alarms (AlarmManager),
 *   which post system notifications even when the app is closed.
 * - Browser: reminders fire only while the app is open (in-app banner; a system notification too
 *   when the browser already granted the Notification permission — it is never asked for here).
 *
 * Per viewer profile (state/profileScope.ts): the main profile keeps `nexus.reminders.v1` (and its "already shown"
 * set `nexus.reminders.notified.v1`), other profiles `….p.<profileId>`. Only the ACTIVE profile's reminders are
 * delivered: the shell's alarms are replaced with the active profile's list on every change and on every profile
 * switch, so a child profile never gets the adult profile's reminders (and vice versa); switching back schedules
 * that profile's reminders again (those whose programme has not started yet). While the stored profiles cannot be
 * read, the shell's alarms are left as they were.
 */
export const REMINDERS_KEY = 'nexus.reminders.v1';
const NOTIFIED_KEY = 'nexus.reminders.notified.v1';
const MAX_NOTIFIED = 300;

const store = createProfileStore<Reminder[]>({
  key: REMINDERS_KEY, parse: sanitizeReminders, empty: () => [],
  onWrite: (next, profileId) => { if (profileId !== null) syncNativeReminders(next); },
});

/**
 * Hands the alarms to the Android shell (by default the active profile's reminders). False without a shell that
 * supports reminders, or while the stored profiles cannot be read (no profile's reminders are known then).
 */
export function syncNativeReminders(list?: readonly Reminder[], now = Date.now(), bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  if (!bridge?.remindersSchedule) return false;
  if (list === undefined) {
    if (store.owner() === null) return false;
    list = store.get();
  }
  try { return bridge.remindersSchedule(JSON.stringify(scheduleReminders(list, now))) === true; } catch { return false; }
}

function commit(next: Reminder[]) {
  if (next === store.get()) return;
  store.set(next);
}

// A profile switch / deletion: the shell's alarms become the new active profile's reminders.
onProfileChange(() => { syncNativeReminders(); });

export type NotificationStatus = 'granted' | 'denied' | 'default' | 'unsupported';

/** What this device can do with reminders. */
export function reminderCapability(bridge: NexusAndroidBridge | undefined = nativeBridge()): { background: boolean; status: NotificationStatus; exact: boolean } {
  if (bridge?.remindersSchedule) {
    let status: NotificationStatus = 'granted';
    try { const s = bridge.notificationStatus?.(); if (s === 'denied' || s === 'default' || s === 'granted') status = s; } catch { /* older shell */ }
    let exact = true;
    try { exact = bridge.exactAlarms?.() !== false; } catch { /* keep */ }
    return { background: true, status, exact };
  }
  const N = typeof Notification !== 'undefined' ? Notification : undefined;
  return { background: false, status: N ? (N.permission as NotificationStatus) : 'unsupported', exact: false };
}

export const reminders = {
  /** The active profile's reminders. */
  list: (): Reminder[] => store.get(),
  /**
   * Creates (or updates the lead time of) a reminder for a future programme. Returns undefined when
   * the programme has already started. `first` is true when it is the first active reminder: the
   * caller then asks for the notification permission (Android shell only).
   */
  add(input: ReminderInput, now = Date.now()): { reminder: Reminder; first: boolean } | undefined {
    const r = createReminder(input, now);
    if (!r) return undefined;
    const state = store.get();
    const first = expireReminders(state, now).length === 0;
    commit(upsertReminder(state, r));
    return { reminder: r, first };
  },
  setLead(id: string, lead: ReminderLead) {
    if (!isReminderLead(lead)) return;
    commit(store.get().map((r) => (r.id === id ? { ...r, leadMinutes: lead } : r)));
  },
  cancel(id: string) {
    const state = store.get();
    if (state.some((r) => r.id === id)) commit(state.filter((r) => r.id !== id));
  },
  /** Drops ended programmes and checks the rest against a fresh guide. */
  refresh(guide: ReminderGuide | undefined, now = Date.now()) {
    const state = store.get();
    const expired = expireReminders(state, now);
    commit(reconcileReminders(expired.length === state.length ? state : expired, guide, now));
  },
  /** Replaces everything (backup restore, tests). */
  replace(list: readonly Reminder[]) { commit(sanitizeReminders(list)); },
  subscribe: store.subscribe,
  /** Re-reads storage (tests, a profile switch). */
  reload() { store.reload(); },
};

/** The active profile's reminders; re-renders on changes and on a profile switch. */
export function useReminders(): Reminder[] {
  return useProfileStore(store);
}

/**
 * Asks the Android shell for the notification permission (Android 13+), once the user has created
 * their first reminder. Resolves with the resulting status; never asks in a browser.
 */
export function requestNotificationPermission(bridge: NexusAndroidBridge | undefined = nativeBridge(), timeoutMs = 60_000): Promise<NotificationStatus> {
  const current = reminderCapability(bridge).status;
  if (!bridge?.requestNotifications || current !== 'default') return Promise.resolve(current);
  return new Promise((resolve) => {
    const done = (s: string) => { clearTimeout(timer); window.__nexusNotifications = undefined; resolve(s === 'granted' || s === 'denied' ? s : 'default'); };
    const timer = setTimeout(() => done('default'), timeoutMs);
    window.__nexusNotifications = done;
    let ok = false;
    try { ok = bridge.requestNotifications?.() === true; } catch { /* older shell */ }
    if (!ok) done(current);
  });
}

// Reminders already shown in the app, per profile (read when first needed for the active profile).
let notifiedFor: string | null | undefined;
let notified = new Set<string>();
function readNotified(key: string): Set<string> {
  try { const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}
function activeNotified(): Set<string> {
  const id = activeProfileId();
  if (id !== notifiedFor) { notifiedFor = id; notified = id === null ? new Set() : readNotified(profileKey(NOTIFIED_KEY, id)); }
  return notified;
}
function markNotified(id: string) {
  const set = activeNotified();
  set.add(id);
  if (notifiedFor == null) return; // profiles unreadable: memory only
  const keep = [...set].slice(-MAX_NOTIFIED);
  try { localStorage.setItem(profileKey(NOTIFIED_KEY, notifiedFor), JSON.stringify(keep)); } catch { /* ignore */ }
}

/**
 * In-app delivery (browser, or a shell without reminder support): returns reminders that are due
 * now and not yet shown, and marks them shown. With the Android shell's alarms this returns []
 * (the system notification does the job).
 */
export function takeDueReminders(now = Date.now(), bridge: NexusAndroidBridge | undefined = nativeBridge()): Reminder[] {
  if (bridge?.remindersSchedule) return [];
  const due = dueReminders(store.get(), now, activeNotified());
  due.forEach((r) => markNotified(r.id));
  return due;
}

/**
 * Backup, per profile (this part: the main profile's; others in `profileData`): reminders (channel keys follow
 * sources restored under new ids).
 */
registerProfileSection({
  id: 'reminders', order: 70,
  export: (profileId) => store.readFor(profileId),
  summarize: (d) => ({ counts: { reminders: sanitizeReminders(d).length } }),
  import: (profileId, d, ctx) => {
    if (!Array.isArray(d)) throw new Error('invalid');
    const remap = (k: string) => { const i = k.indexOf(':'); const to = i > 0 ? ctx.idMap[k.slice(0, i)] : undefined; return to ? `${to}${k.slice(i)}` : k; };
    const inc = sanitizeReminders(d).map((r) => {
      const channelKey = remap(r.channelKey);
      return { ...r, channelKey, id: r.id.startsWith(`${r.channelKey}@`) ? `${channelKey}${r.id.slice(r.channelKey.length)}` : r.id };
    });
    const now = Date.now();
    if (ctx.mode === 'replace') { store.writeFor(profileId, expireReminders(inc, now)); return; }
    let next = store.readFor(profileId);
    for (const r of expireReminders(inc, now)) if (!next.some((x) => x.id === r.id)) next = upsertReminder(next, r);
    store.writeFor(profileId, next);
  },
});
