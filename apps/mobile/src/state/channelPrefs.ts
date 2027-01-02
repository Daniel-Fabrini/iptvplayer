import { useSyncExternalStore } from 'react';
import {
  EMPTY_CHANNEL_PREFS, moveItem, remapPrefsSourceIds, sanitizeChannelPrefs, type ChannelPrefs, type SourceChannelPrefs,
} from '@nexus/core';

/**
 * Per-source channel and group customisation (hide, order, favourite groups, numbers, "hide duplicate channels",
 * manual guide mapping). Persisted in localStorage under `nexus.channelPrefs.v1`, keyed by source id,
 * stable channel keys and group labels, so it survives playlist refreshes.
 *
 * Applied in one place: `SourcesRepository.channels()` → `applyChannelPrefs` (core). Screens never
 * filter hidden channels themselves.
 */
export const CHANNEL_PREFS_KEY = 'nexus.channelPrefs.v1';

function read(): ChannelPrefs {
  try {
    const raw = localStorage.getItem(CHANNEL_PREFS_KEY);
    return raw ? sanitizeChannelPrefs(JSON.parse(raw)) : EMPTY_CHANNEL_PREFS;
  } catch {
    return EMPTY_CHANNEL_PREFS;
  }
}

let state: ChannelPrefs = read();
const listeners = new Set<() => void>();

function commit(next: ChannelPrefs) {
  state = next;
  try { localStorage.setItem(CHANNEL_PREFS_KEY, JSON.stringify(next)); } catch { /* storage full/unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}

const src = (id: string): SourceChannelPrefs => state.sources[id] ?? {};

function patch(sourceId: string, fn: (p: SourceChannelPrefs) => SourceChannelPrefs) {
  const next = fn(src(sourceId));
  commit({ sources: { ...state.sources, [sourceId]: next } });
}

const toggleIn = (list: readonly string[] | undefined, v: string, on: boolean) => {
  const set = new Set(list ?? []);
  if (on) set.add(v); else set.delete(v);
  return [...set];
};

export const channelPrefs = {
  get: (): ChannelPrefs => state,
  forSource: (sourceId: string): SourceChannelPrefs => src(sourceId),
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Re-reads storage (tests, other tabs). */
  reload() { state = read(); reloadLegacyDedupe(); listeners.forEach((l) => l()); },

  setGroupHidden(sourceId: string, group: string, hidden: boolean) {
    patch(sourceId, (p) => ({ ...p, hiddenGroups: toggleIn(p.hiddenGroups, group, hidden) }));
  },
  setGroupFavorite(sourceId: string, group: string, favorite: boolean) {
    patch(sourceId, (p) => ({ ...p, favoriteGroups: toggleIn(p.favoriteGroups, group, favorite) }));
  },
  /** Moves a group within `currentOrder` (the order shown to the user): −1 up, +1 down, 'top'. */
  moveGroup(sourceId: string, currentOrder: readonly string[], group: string, to: number | 'top') {
    patch(sourceId, (p) => ({ ...p, groupOrder: moveItem(currentOrder, group, to) }));
  },
  setChannelHidden(sourceId: string, key: string, hidden: boolean) {
    patch(sourceId, (p) => ({ ...p, hiddenChannels: toggleIn(p.hiddenChannels, key, hidden) }));
  },
  /** Hides or restores many channels at once (cleanup tool), keyed by source. */
  setChannelsHidden(bySource: Readonly<Record<string, readonly string[]>>, hidden: boolean) {
    const sources = { ...state.sources };
    for (const [sourceId, keys] of Object.entries(bySource)) {
      const p = sources[sourceId] ?? {};
      const set = new Set(p.hiddenChannels ?? []);
      for (const k of keys) { if (hidden) set.add(k); else set.delete(k); }
      sources[sourceId] = { ...p, hiddenChannels: [...set] };
    }
    commit({ sources });
  },
  /** Moves a channel within its group (`currentKeys` = the group's keys as shown). */
  moveChannel(sourceId: string, group: string, currentKeys: readonly string[], key: string, to: number | 'top') {
    patch(sourceId, (p) => ({ ...p, channelOrder: { ...p.channelOrder, [group]: moveItem(currentKeys, key, to) } }));
  },
  /** Sets (or clears with undefined) a user channel number. Validate first with checkChannelNumber. */
  setChannelNumber(sourceId: string, key: string, n: number | undefined) {
    patch(sourceId, (p) => {
      const numbers = { ...p.numbers };
      if (n === undefined) delete numbers[key]; else numbers[key] = n;
      return { ...p, numbers };
    });
  },
  setHideDuplicates(sourceId: string, on: boolean) {
    patch(sourceId, (p) => ({ ...p, hideDuplicates: on }));
  },
  /**
   * "Hide duplicate channels" for several sources at once (Live TV filters, List cleanup): an explicit choice per
   * source, which also replaces the old app-wide Live TV switch.
   */
  setHideDuplicatesFor(sourceIds: readonly string[], on: boolean) {
    const sources = { ...state.sources };
    for (const id of new Set(sourceIds)) sources[id] = { ...(sources[id] ?? {}), hideDuplicates: on };
    forgetLegacyDedupe();
    commit({ sources });
  },
  /** Manual guide mapping: a guide channel id, null for "no guide", or undefined to clear (back to automatic). */
  setEpgMapping(sourceId: string, key: string, guideId: string | null | undefined) {
    patch(sourceId, (p) => {
      const epgMap = { ...p.epgMap };
      if (guideId === undefined) delete epgMap[key]; else epgMap[key] = guideId;
      return { ...p, epgMap };
    });
  },
  /** Guide ids the user mapped manually (their programmes are kept on the next guide download). */
  manualGuideIds(sourceId: string): string[] {
    return [...new Set(Object.values(src(sourceId).epgMap ?? {}).filter((v): v is string => !!v))];
  },
  /** Restores the playlist's original groups and channels (keeps manual guide mappings). */
  resetLayout(sourceId: string) {
    patch(sourceId, (p) => (p.epgMap ? { epgMap: p.epgMap } : {}));
  },
  resetGuideMappings(sourceId: string) {
    patch(sourceId, ({ epgMap: _drop, ...rest }) => rest);
  },
  /** Drops everything for a removed source. */
  forget(sourceId: string) {
    if (!state.sources[sourceId]) return;
    const { [sourceId]: _gone, ...rest } = state.sources;
    commit({ sources: rest });
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === CHANNEL_PREFS_KEY) channelPrefs.reload(); });
}

/**
 * The Live TV filters used to have one app-wide "Hide duplicate channels" switch (off unless turned on), stored here.
 * A viewer who turned it on and then off again ("0") made a choice: sources they never set keep it off.
 */
export const LEGACY_DEDUPE_KEY = 'nexus.prefs.hideDuplicates';
const legacyDedupeOff = (): boolean => { try { return localStorage.getItem(LEGACY_DEDUPE_KEY) === '0'; } catch { return false; } };
let legacyOff = legacyDedupeOff();
function forgetLegacyDedupe() {
  legacyOff = false;
  try { localStorage.removeItem(LEGACY_DEDUPE_KEY); } catch { /* not stored */ }
}
/** Tests: re-reads the old app-wide switch. */
export function reloadLegacyDedupe(): void { legacyOff = legacyDedupeOff(); }

/**
 * Whether "Hide duplicate channels" is on for a source: ON unless the user turned it off (for this source, or with
 * the old app-wide switch). Each channel is then listed once; its other versions stay reachable inside it.
 */
export function hideDuplicatesOn(prefs: ChannelPrefs, sourceId: string): boolean {
  return prefs.sources[sourceId]?.hideDuplicates ?? !legacyOff;
}

export function useChannelPrefs(): ChannelPrefs {
  return useSyncExternalStore(channelPrefs.subscribe, channelPrefs.get, channelPrefs.get);
}

/** Backup: JSON-serialisable copy of every source's prefs (group/channel layout, numbers, guide mappings). */
export function exportPrefs(): unknown {
  return { version: 1, channelPrefs: state };
}

/**
 * Restore from a backup. Old source ids are remapped with `idMap` (old → new; channel keys are
 * re-prefixed too); entries for sources not in `idMap`, and invalid entries, are ignored.
 * Existing prefs of other sources are kept.
 */
export function importPrefs(data: unknown, idMap: Record<string, string>): void {
  const raw = typeof data === 'object' && data !== null ? (data as { channelPrefs?: unknown }).channelPrefs : undefined;
  const clean = sanitizeChannelPrefs(raw);
  const remapped = remapPrefsSourceIds(clean, idMap);
  commit({ sources: { ...state.sources, ...remapped.sources } });
}
