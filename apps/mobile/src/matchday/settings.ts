import { useSyncExternalStore } from 'react';

/**
 * Matchday settings (Settings → Matchday). The football-data.org token is NOT here: it lives in the
 * Android Keystore (sportsKeySet) and never reaches JavaScript or a backup.
 */
export type MatchdaySource = 'none' | 'device' | 'relay';

export interface MatchdaySettings {
  source: MatchdaySource;
  /** Relay base URL (http/https), e.g. "https://relay.example" or ".../v4". */
  relayUrl: string;
  /** Show provider crests (copyrighted) instead of monograms. */
  crests: boolean;
  /** The viewer says their plan has live (not delayed) scores. */
  livePlan: boolean;
}

export const MATCHDAY_SETTINGS_KEY = 'nexus.matchday.settings.v1';
export const DEFAULT_MATCHDAY_SETTINGS: MatchdaySettings = { source: 'none', relayUrl: '', crests: false, livePlan: false };

/** A usable relay URL (http/https, no credentials, no query) without trailing slash; '' when invalid. */
export function sanitizeRelayUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > 512) return '';
  try {
    const u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.search || u.hash) return '';
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch { return ''; }
}

/** The relay's /v4 root ("https://relay.example" → "https://relay.example/v4"). */
export const relayApiRoot = (url: string): string => (/\/v4$/.test(url) ? url : `${url}/v4`);

export function sanitizeMatchdaySettings(v: unknown): MatchdaySettings {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const relayUrl = sanitizeRelayUrl(o.relayUrl);
  const source: MatchdaySource = o.source === 'device' ? 'device' : o.source === 'relay' && relayUrl ? 'relay' : 'none';
  return { source, relayUrl, crests: o.crests === true, livePlan: o.livePlan === true };
}

function read(): MatchdaySettings {
  try { const raw = localStorage.getItem(MATCHDAY_SETTINGS_KEY); return raw ? sanitizeMatchdaySettings(JSON.parse(raw)) : DEFAULT_MATCHDAY_SETTINGS; } catch { return DEFAULT_MATCHDAY_SETTINGS; }
}

let state = read();
const listeners = new Set<() => void>();

function commit(next: MatchdaySettings) {
  state = next;
  try { localStorage.setItem(MATCHDAY_SETTINGS_KEY, JSON.stringify(next)); } catch { /* keep in memory */ }
  listeners.forEach((l) => l());
}

export const matchdaySettings = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  update(patch: Partial<MatchdaySettings>) { commit(sanitizeMatchdaySettings({ ...state, ...patch })); },
  reload() { state = read(); listeners.forEach((l) => l()); },
};

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === MATCHDAY_SETTINGS_KEY) matchdaySettings.reload(); });

export function useMatchdaySettings(): MatchdaySettings {
  return useSyncExternalStore(matchdaySettings.subscribe, matchdaySettings.get, matchdaySettings.get);
}
