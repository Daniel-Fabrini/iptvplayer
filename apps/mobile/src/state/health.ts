import { useSyncExternalStore } from 'react';
import { isIncognito } from './incognito';

/**
 * Channel health: remembers which streams failed recently so Live TV can warn before zapping.
 * A channel is "unavailable" when its last attempt failed and that was less than 12 hours ago.
 * Incognito (state/incognito.ts): nothing is recorded (each entry would say which channel was watched when).
 */
interface Entry { failedAt?: number; okAt?: number; reason?: string }
type HealthState = Record<string, Entry>;

const KEY = 'nexus.health.v1';
const TTL = 12 * 3600_000;
const MAX = 2000;

function read(): HealthState {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as HealthState; } catch { return {}; }
}

let state: HealthState = read();
const listeners = new Set<() => void>();

function commit(next: HealthState) {
  const keys = Object.keys(next);
  if (keys.length > MAX) {
    // Keep the most recent entries only.
    const t = (e: Entry) => Math.max(e.failedAt ?? 0, e.okAt ?? 0);
    keys.sort((a, b) => t(next[b]!) - t(next[a]!)).slice(MAX).forEach((k) => delete next[k]);
  }
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* memory only */ }
  listeners.forEach((l) => l());
}

export const health = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  reload() { state = read(); listeners.forEach((l) => l()); },
  reportOk(key: string, at = Date.now()) {
    if (isIncognito()) return;
    const e = state[key];
    if (e?.okAt && !e.failedAt && at - e.okAt < 60_000) return; // avoid churn
    commit({ ...state, [key]: { okAt: at } });
  },
  reportFailure(key: string, reason: string, at = Date.now()) {
    if (isIncognito()) return;
    commit({ ...state, [key]: { ...state[key], failedAt: at, reason } });
  },
  isUnavailable(key: string, s: HealthState = state, now = Date.now()): boolean {
    const e = s[key];
    return !!e?.failedAt && e.failedAt > (e.okAt ?? 0) && now - e.failedAt < TTL;
  },
};

export function useHealth(): HealthState {
  return useSyncExternalStore(health.subscribe, health.get);
}
