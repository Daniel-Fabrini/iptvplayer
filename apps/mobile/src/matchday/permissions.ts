import { useSyncExternalStore } from 'react';
import { nativeBridge } from '../native/bridge';

/**
 * Notification permission. Android shell: the system permission (notificationStatus / requestNotifications,
 * answered via window.__nexusNotifications). Browser: the Notification API, used only once granted.
 */
export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

const norm = (v: unknown): NotificationPermissionState => (v === 'granted' || v === 'denied' || v === 'default' ? v : 'unsupported');

function query(): NotificationPermissionState {
  const b = nativeBridge();
  if (b) {
    try { return b.notificationStatus ? norm(b.notificationStatus()) : 'unsupported'; } catch { return 'unsupported'; }
  }
  return typeof Notification === 'undefined' ? 'unsupported' : norm(Notification.permission);
}

let state: NotificationPermissionState = query();
const listeners = new Set<() => void>();
const set = (s: NotificationPermissionState) => { if (s !== state) { state = s; listeners.forEach((l) => l()); } };

export const notificationPermission = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  refresh() { set(query()); },
  /** From the Android shell. */
  receive(status: string) { set(norm(status)); },
  /** Asks the system (only call from a user action: the viewer enabled reminders). */
  async request(): Promise<NotificationPermissionState> {
    const b = nativeBridge();
    if (b) {
      try { b.requestNotifications?.(); } catch { /* older shell */ }
      return state; // the answer arrives through window.__nexusNotifications
    }
    if (typeof Notification === 'undefined' || state !== 'default') return state;
    try { set(norm(await Notification.requestPermission())); } catch { /* unsupported */ }
    return state;
  },
};

export function useNotificationPermission(): NotificationPermissionState {
  return useSyncExternalStore(notificationPermission.subscribe, notificationPermission.get, notificationPermission.get);
}

export function exactAlarmsAllowed(): boolean | undefined {
  const b = nativeBridge();
  try { return b?.exactAlarms ? b.exactAlarms() : undefined; } catch { return undefined; }
}
