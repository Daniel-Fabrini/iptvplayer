import { useSyncExternalStore } from 'react';
import { deviceTimeZone, isValidTimeZone } from '@nexus/core';

/**
 * App-wide time zone (Settings → Matchday). Absent = the device's zone. Every date/time the app
 * formats through i18n (formatTime, formatDate, …) uses it, so guides and fixtures agree.
 */
export const TIMEZONE_KEY = 'nexus.timezone.v1';

function readStored(): string | undefined {
  try { const v = localStorage.getItem(TIMEZONE_KEY); return isValidTimeZone(v) ? v : undefined; } catch { return undefined; }
}

let stored = readStored();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const timeZoneStore = {
  /** The effective IANA zone. */
  get: (): string => stored ?? deviceTimeZone(),
  /** The explicit choice, or undefined while following the device. */
  stored: (): string | undefined => stored,
  followsDevice: (): boolean => stored === undefined,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Stores a zone; an invalid one is ignored. Null = follow the device again. */
  set(tz: string | null) {
    if (tz !== null && !isValidTimeZone(tz)) return;
    stored = tz ?? undefined;
    try { if (tz) localStorage.setItem(TIMEZONE_KEY, tz); else localStorage.removeItem(TIMEZONE_KEY); } catch { /* keep in memory */ }
    emit();
  },
  reload() { stored = readStored(); emit(); },
};

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === TIMEZONE_KEY) timeZoneStore.reload(); });

/** Options fragment for Intl.DateTimeFormat: empty while following the device (engine default). */
export const zoneOption = (): { timeZone?: string } => (stored ? { timeZone: stored } : {});

export function useTimeZone(): string {
  return useSyncExternalStore(timeZoneStore.subscribe, timeZoneStore.get, timeZoneStore.get);
}
