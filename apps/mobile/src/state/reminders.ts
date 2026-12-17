import { useSyncExternalStore } from 'react';
import {
  createReminder, dueReminders, expireReminders, reconcileReminders, sanitizeReminders, scheduleReminders, upsertReminder,
  isReminderLead, type Reminder, type ReminderGuide, type ReminderInput, type ReminderLead,
} from '@nexus/core';
import { nativeBridge, type NexusAndroidBridge } from '../native/bridge';
import { registerBackupPart } from './backup';

/**
 * Programme reminders (pure rules in @nexus/core `reminders`). Persisted in localStorage
 * (`nexus.reminders.v1`) and included in backups.
 *
 * Delivery:
 * - Android shell with `remindersSchedule`: every change replaces the shell's alarms (AlarmManager),
 *   which post system notifications even when the app is closed.
 * - Browser: reminders fire only while the app is open (in-app banner; a system notification too
 *   when the browser already granted the Notification permission — it is never asked for here).
 */
export const REMINDERS_KEY = 'nexus.reminders.v1';
const NOTIFIED_KEY = 'nexus.reminders.notified.v1';
const MAX_NOTIFIED = 300;

function read(): Reminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_KEY);
    return raw ? sanitizeReminders(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

let state: Reminder[] = read();
const listeners = new Set<() => void>();

/** Hands the alarms to the Android shell. False without a shell that supports reminders. */
export function syncNativeReminders(list: readonly Reminder[] = state, now = Date.now(), bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  if (!bridge?.remindersSchedule) return false;
  try { return bridge.remindersSchedule(JSON.stringify(scheduleReminders(list, now))) === true; } catch { return false; }
}

function commit(next: Reminder[]) {
  if (next === state) return;
  state = next;
  try { localStorage.setItem(REMINDERS_KEY, JSON.stringify(next)); } catch { /* storage full/unavailable: keep in memory */ }
  syncNativeReminders(next);
  listeners.forEach((l) => l());
}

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
  list: (): Reminder[] => state,
  /**
   * Creates (or updates the lead time of) a reminder for a future programme. Returns undefined when
   * the programme has already started. `first` is true when it is the first active reminder: the
   * caller then asks for the notification permission (Android shell only).
   */
  add(input: ReminderInput, now = Date.now()): { reminder: Reminder; first: boolean } | undefined {
    const r = createReminder(input, now);
    if (!r) return undefined;
    const first = expireReminders(state, now).length === 0;
    commit(upsertReminder(state, r));
    return { reminder: r, first };
  },
  setLead(id: string, lead: ReminderLead) {
    if (!isReminderLead(lead)) return;
    commit(state.map((r) => (r.id === id ? { ...r, leadMinutes: lead } : r)));
  },
  cancel(id: string) {
    if (state.some((r) => r.id === id)) commit(state.filter((r) => r.id !== id));
  },
  /** Drops ended programmes and checks the rest against a fresh guide. */
  refresh(guide: ReminderGuide | undefined, now = Date.now()) {
    const expired = expireReminders(state, now);
    commit(reconcileReminders(expired.length === state.length ? state : expired, guide, now));
  },
  /** Replaces everything (backup restore, tests). */
  replace(list: readonly Reminder[]) { commit(sanitizeReminders(list)); },
  subscribe(fn: () => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
};

export function useReminders(): Reminder[] {
  return useSyncExternalStore(reminders.subscribe, reminders.list, reminders.list);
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

function readNotified(): Set<string> {
  try { const v: unknown = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}
const notified = readNotified();
function markNotified(id: string) {
  notified.add(id);
  const keep = [...notified].slice(-MAX_NOTIFIED);
  try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(keep)); } catch { /* ignore */ }
}

/**
 * In-app delivery (browser, or a shell without reminder support): returns reminders that are due
 * now and not yet shown, and marks them shown. With the Android shell's alarms this returns []
 * (the system notification does the job).
 */
export function takeDueReminders(now = Date.now(), bridge: NexusAndroidBridge | undefined = nativeBridge()): Reminder[] {
  if (bridge?.remindersSchedule) return [];
  const due = dueReminders(state, now, notified);
  due.forEach((r) => markNotified(r.id));
  return due;
}

/** Backup part: reminders (channel keys follow sources restored under new ids). */
registerBackupPart({
  id: 'reminders', order: 70,
  export: () => state,
  summarize: (d) => ({ counts: { reminders: sanitizeReminders(d).length } }),
  import: (d, ctx) => {
    if (!Array.isArray(d)) throw new Error('invalid');
    const remap = (k: string) => { const i = k.indexOf(':'); const to = i > 0 ? ctx.idMap[k.slice(0, i)] : undefined; return to ? `${to}${k.slice(i)}` : k; };
    const inc = sanitizeReminders(d).map((r) => {
      const channelKey = remap(r.channelKey);
      return { ...r, channelKey, id: r.id.startsWith(`${r.channelKey}@`) ? `${channelKey}${r.id.slice(r.channelKey.length)}` : r.id };
    });
    const now = Date.now();
    if (ctx.mode === 'replace') { commit(expireReminders(inc, now)); return; }
    let next = state;
    for (const r of expireReminders(inc, now)) if (!next.some((x) => x.id === r.id)) next = upsertReminder(next, r);
    commit(next);
  },
});
