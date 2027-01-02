import { useEffect, useSyncExternalStore } from 'react';
import { LISTING_SOURCE_IDS, parseListing, type ListingRow, type ListingSource } from '@nexus/core';
import { listingsAvailable, requestListing, type ListingsError } from '../native/listings';

/**
 * Which channels show a football game, from two public TV listings the owner chose (Trivela for Brazil, Onde Dá? for
 * Portugal; see core listings.ts and native/listings.ts). A good citizen of both sites:
 *  - each page is asked for at most once every 3 hours, and only while Sports, Home's sports rail or an event page is
 *    on screen (and the app is in front) — never at start-up;
 *  - a failure waits 30 min, then 1 h, 2 h, 4 h, up to 6 h before the next try;
 *  - the games read (times, teams, competitions, broadcasters: no text of the sites) are kept in localStorage with their
 *    time, so the hub shows the last known channels at once, offline too;
 *  - the setting "Canais das transmissões" (on by default) turns it all off: no request, nothing shown, cache cleared.
 * The shell sends an honest User-Agent (the app's name and version) and nothing about the viewer; the sites see the
 * request's IP address, as any site does.
 */

export const LISTINGS_EVERY_MS = 3 * 3600_000;
export const BACKOFF_FIRST_MS = 30 * 60_000;
export const BACKOFF_MAX_MS = 6 * 3600_000;
/** How often a screen that wants the listings checks whether one is due. */
export const CHECK_EVERY_MS = 60_000;
/** Games that kicked off longer ago than this are dropped. */
export const ROWS_MAX_AGE = 30 * 3600_000;
export const LISTINGS_SETTING_KEY = 'nexus.listings.enabled.v1';
export const LISTINGS_CACHE_KEY = 'nexus.listings.v1';

export interface ListingState {
  /** The last success (epoch ms) and what it gave (possibly nothing: the page's format changed). */
  at?: number;
  rows: ListingRow[];
  /** Failures in a row since the last success, and when the last one happened. */
  failures?: number;
  failedAt?: number;
  error?: ListingsError;
}
export interface ListingsSnapshot {
  /** The setting (on by default). */
  enabled: boolean;
  /** The shell can fetch the pages (false in a browser). */
  available: boolean;
  sources: Readonly<Partial<Record<ListingSource, ListingState>>>;
  /** Every usable game of both listings, in kick-off order; empty when off or unavailable. */
  rows: readonly ListingRow[];
  loading: readonly ListingSource[];
}

/** The wait after `failures` failures in a row: 30 min, 1 h, 2 h, 4 h, then 6 h. */
export function backoffMs(failures: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1));
}
/** Whether a listing may be asked for now: never asked, its backoff over after a failure, else 3 h after the last success. */
export function listingDue(s: ListingState | undefined, now: number): boolean {
  if (!s) return true;
  if (s.failures && s.failedAt !== undefined) return now - s.failedAt >= backoffMs(s.failures);
  return s.at === undefined || now - s.at >= LISTINGS_EVERY_MS;
}

// ---------------------------------------------------------------- storage

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 120;
/** A cached row as written by this app (anything else is dropped). */
function validRow(v: unknown, source: ListingSource): v is ListingRow {
  const r = v as ListingRow;
  return !!r && typeof r === 'object' && r.source === source && Number.isFinite(r.kickoff) && str(r.home) && str(r.away)
    && Array.isArray(r.broadcasters) && r.broadcasters.length > 0 && r.broadcasters.every(str) && (r.competition === undefined || str(r.competition));
}
function readCache(now: number): Partial<Record<ListingSource, ListingState>> {
  let raw: unknown;
  try { raw = JSON.parse(localStorage.getItem(LISTINGS_CACHE_KEY) ?? 'null'); } catch { raw = null; }
  const out: Partial<Record<ListingSource, ListingState>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const source of LISTING_SOURCE_IDS) {
    const s = (raw as Record<string, unknown>)[source] as ListingState | undefined;
    if (!s || typeof s !== 'object') continue;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const rows = Array.isArray(s.rows) ? s.rows.filter((r) => validRow(r, source) && r.kickoff > now - ROWS_MAX_AGE) : [];
    const at = num(s.at), failures = num(s.failures), failedAt = num(s.failedAt);
    out[source] = { rows, ...(at !== undefined ? { at } : {}), ...(failures ? { failures } : {}), ...(failedAt !== undefined ? { failedAt } : {}) };
  }
  return out;
}
const writeCache = (sources: ListingsSnapshot['sources']) => {
  try { localStorage.setItem(LISTINGS_CACHE_KEY, JSON.stringify(sources)); } catch { /* full or unavailable: memory only */ }
};
function readEnabled(): boolean {
  try { return localStorage.getItem(LISTINGS_SETTING_KEY) !== 'false'; } catch { return true; }
}

// ---------------------------------------------------------------- the store

let clock = () => Date.now();
let availableOverride: boolean | undefined;
let state: ListingsSnapshot | undefined;
const listeners = new Set<() => void>();

function combine(sources: ListingsSnapshot['sources'], enabled: boolean, available: boolean, now: number): ListingRow[] {
  if (!enabled || !available) return [];
  return LISTING_SOURCE_IDS.flatMap((s) => sources[s]?.rows ?? []).filter((r) => r.kickoff > now - ROWS_MAX_AGE).sort((a, b) => a.kickoff - b.kickoff);
}
function load(): ListingsSnapshot {
  const enabled = readEnabled();
  const available = availableOverride ?? listingsAvailable();
  const sources = enabled && available ? readCache(clock()) : {};
  return { enabled, available, sources, rows: combine(sources, enabled, available, clock()), loading: [] };
}
const get = (): ListingsSnapshot => (state ??= load());
function set(patch: Partial<Omit<ListingsSnapshot, 'rows'>>, rowsChanged = false): void {
  const prev = get();
  const next = { ...prev, ...patch };
  next.rows = rowsChanged || patch.enabled !== undefined ? combine(next.sources, next.enabled, next.available, clock()) : prev.rows;
  state = next;
  listeners.forEach((l) => l());
}

export const listingsSnapshot = get;
export function subscribeListings(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
/** The listings known now (re-renders when they change). */
export function useListings(): ListingsSnapshot { return useSyncExternalStore(subscribeListings, get, get); }

/** The setting "Canais das transmissões". Off: no request from now on, and what was kept is forgotten. */
export function setListingsEnabled(on: boolean): void {
  try { localStorage.setItem(LISTINGS_SETTING_KEY, on ? 'true' : 'false'); } catch { /* memory only */ }
  if (!on) { try { localStorage.removeItem(LISTINGS_CACHE_KEY); } catch { /* nothing kept */ } }
  set({ enabled: on, ...(on ? {} : { sources: {}, loading: [] }) }, true);
}

// ---------------------------------------------------------------- requests

let running = false;

/** Asks for the listings that are due, one after the other (never while the app is hidden). */
export async function refreshListings(): Promise<void> {
  if (running) return;
  const s0 = get();
  if (!s0.enabled || !s0.available || (typeof document !== 'undefined' && document.hidden)) return;
  running = true;
  try {
    for (const source of LISTING_SOURCE_IDS) {
      const s = get();
      if (!s.enabled || !listingDue(s.sources[source], clock())) continue;
      set({ loading: [...s.loading, source] });
      const a = await requestListing(source);
      const now = clock();
      const cur = get();
      const loading = cur.loading.filter((x) => x !== source);
      if (!cur.enabled) { set({ loading }); continue; } // turned off meanwhile: the answer is not kept
      const old = cur.sources[source];
      let next: ListingState;
      if (a.ok || a.error === 'format') {
        // A page that no longer has what is read gives nothing: the feature hides until the next check (3 h).
        next = { at: now, rows: a.ok ? parseListing(source, a.body, now) : [] };
      } else {
        const failures = (old?.failures ?? 0) + 1;
        next = { ...(old?.at !== undefined ? { at: old.at } : {}), rows: old?.rows ?? [], failures, failedAt: now, error: a.error };
      }
      const sources = { ...cur.sources, [source]: next };
      writeCache(sources);
      set({ sources, loading }, true);
    }
  } finally {
    running = false;
  }
}

/**
 * Keeps the listings fresh while `active` (Sports, an event page, Home's sports rail on screen): checked now, every
 * minute and when the app comes back to the front, against the 3-hour interval and the backoff. Nothing when the
 * setting is off or without the shell.
 */
export function useListingsRefresh(active: boolean): void {
  const { enabled, available } = useListings();
  useEffect(() => {
    if (!active || !enabled || !available) return;
    const tick = () => { void refreshListings(); };
    tick();
    const id = setInterval(tick, CHECK_EVERY_MS);
    const onVisible = () => { if (!document.hidden) tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [active, enabled, available]);
}

/** Tests: a clean store, a clock and the shell's availability. */
export function _resetListings(opts: { now?: () => number; available?: boolean } = {}): void {
  running = false;
  clock = opts.now ?? (() => Date.now());
  availableOverride = opts.available;
  state = undefined;
  listeners.forEach((l) => l());
}
