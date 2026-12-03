import type { MatchNotice } from '@nexus/core';
import { nativeBridge } from '../native/bridge';
import { t, formatTime } from '../i18n';
import { inbox } from './inbox';
import { matchdayStore } from './store';
import { matchdaySettings } from './settings';
import { timeZoneStore } from './timezone';
import { notificationPermission } from './permissions';
import { dueBrowserReminders, setBrowserNotifier, syncSchedule } from './reconcile';
import { noticeText } from './text';

/**
 * Starts Matchday's background wiring (called once from main.tsx):
 * - Android: notices from the shell go to the inbox; the reminder schedule follows every change.
 * - Browser: reminders fire only while the app is open (checked every 30 s), as inbox entries and,
 *   when the viewer granted it, Notification API notifications.
 */
export function installMatchday(): () => void {
  const bridge = nativeBridge();
  const offs: (() => void)[] = [];
  window.__nexusMatchday = (json) => { inbox.receiveNative(json); };
  window.__nexusNotifications = (status) => { notificationPermission.receive(status); };
  if (bridge) {
    syncSchedule(bridge);
    offs.push(matchdayStore.subscribe(() => syncSchedule(bridge)));
    offs.push(matchdaySettings.subscribe(() => syncSchedule(bridge)));
    offs.push(timeZoneStore.subscribe(() => syncSchedule(bridge)));
  } else {
    setBrowserNotifier(showBrowserNotification);
    let last = Date.now();
    const tick = () => {
      const now = Date.now();
      inbox.add(dueBrowserReminders(last, now)).forEach(showBrowserNotification);
      last = now;
    };
    const timer = setInterval(tick, 30_000);
    offs.push(() => clearInterval(timer));
  }
  return () => { offs.forEach((o) => o()); setBrowserNotifier(undefined); };
}

function showBrowserNotification(n: MatchNotice) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const f = matchdayStore.get().follows[n.matchId];
  const title = f ? `${f.home} – ${f.away}` : 'NEXUS';
  try { new Notification(title, { body: noticeText(n.type, formatTime(n.start), t), tag: n.key }); } catch { /* not allowed here */ }
}
