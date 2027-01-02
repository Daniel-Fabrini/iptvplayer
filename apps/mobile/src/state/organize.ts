import { useSyncExternalStore } from 'react';
import { evaluateRules, moveItem, sanitizeRules, type Channel, type GroupRule, type RuleCriterion } from '@nexus/core';
import { registerBackupPart } from './backup';

/**
 * List organisation that spans sources: custom groups, automatic group rules and channel variant
 * choices. Persisted in localStorage (`nexus.organize.v1`) by stable channel keys; nothing here ever
 * deletes a channel. Hiding channels/provider groups stays in `channelPrefs` (per source).
 */
export const ORGANIZE_KEY = 'nexus.organize.v1';

export interface CustomGroup {
  id: string;
  name: string;
  /** Channels added by hand, in the order they were added. */
  channels: string[];
  /** Channels removed by hand (wins over rules). */
  excluded: string[];
  /** Custom display order (channel keys); unlisted members follow. */
  order: string[];
  favorite: boolean;
  hidden: boolean;
}

export interface OrganizeState {
  /** In display order (favourites are shown first). */
  groups: CustomGroup[];
  /** In priority order. */
  rules: GroupRule[];
  /** Variant group id → preferred channel key. */
  preferredVariant: Record<string, string>;
  /** Channel keys marked "not the same channel". */
  splitVariants: string[];
}

export const EMPTY_ORGANIZE: OrganizeState = { groups: [], rules: [], preferredVariant: {}, splitVariants: [] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown, max = 100_000): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 2048).slice(0, max) : []);

export function sanitizeOrganize(data: unknown): OrganizeState {
  if (!isObj(data)) return EMPTY_ORGANIZE;
  const groups: CustomGroup[] = [];
  const seen = new Set<string>();
  for (const g of Array.isArray(data.groups) ? data.groups.slice(0, 500) : []) {
    if (!isObj(g) || typeof g.id !== 'string' || !g.id || seen.has(g.id) || typeof g.name !== 'string') continue;
    seen.add(g.id);
    groups.push({
      id: g.id.slice(0, 64), name: g.name.trim().slice(0, 80) || '—', channels: strs(g.channels), excluded: strs(g.excluded), order: strs(g.order),
      favorite: g.favorite === true, hidden: g.hidden === true,
    });
  }
  const preferredVariant: Record<string, string> = {};
  if (isObj(data.preferredVariant)) for (const [k, v] of Object.entries(data.preferredVariant)) if (typeof v === 'string' && k.length < 1024) preferredVariant[k] = v;
  return { groups, rules: sanitizeRules(data.rules).filter((r) => seen.has(r.targetGroupId)), preferredVariant, splitVariants: strs(data.splitVariants) };
}

function read(): OrganizeState {
  try {
    const raw = localStorage.getItem(ORGANIZE_KEY);
    return raw ? sanitizeOrganize(JSON.parse(raw)) : EMPTY_ORGANIZE;
  } catch {
    return EMPTY_ORGANIZE;
  }
}

let state: OrganizeState = read();
const listeners = new Set<() => void>();

function commit(next: OrganizeState) {
  state = next;
  try { localStorage.setItem(ORGANIZE_KEY, JSON.stringify(next)); } catch { /* storage full/unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}

const newId = (prefix: string) => `${prefix}_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;

function patchGroup(id: string, fn: (g: CustomGroup) => CustomGroup) {
  commit({ ...state, groups: state.groups.map((g) => (g.id === id ? fn(g) : g)) });
}
const without = (list: readonly string[], v: string) => list.filter((x) => x !== v);
const withItem = (list: readonly string[], v: string) => (list.includes(v) ? [...list] : [...list, v]);

export const organize = {
  get: (): OrganizeState => state,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  reload() { state = read(); listeners.forEach((l) => l()); },

  // ---- custom groups ----
  createGroup(name: string): string {
    const id = newId('g');
    commit({ ...state, groups: [...state.groups, { id, name: name.trim().slice(0, 80), channels: [], excluded: [], order: [], favorite: false, hidden: false }] });
    return id;
  },
  renameGroup(id: string, name: string) { const n = name.trim().slice(0, 80); if (n) patchGroup(id, (g) => ({ ...g, name: n })); },
  /** Deletes the group and the rules that fill it (the UI confirms first). Channels are untouched. */
  deleteGroups(ids: readonly string[]) {
    const drop = new Set(ids);
    commit({ ...state, groups: state.groups.filter((g) => !drop.has(g.id)), rules: state.rules.filter((r) => !drop.has(r.targetGroupId)) });
  },
  /** Re-inserts groups (and their rules) removed by deleteGroups: used for undo. */
  restore(snapshot: OrganizeState) { commit(snapshot); },
  setGroupFavorite(id: string, favorite: boolean) { patchGroup(id, (g) => ({ ...g, favorite })); },
  setGroupHidden(id: string, hidden: boolean) { patchGroup(id, (g) => ({ ...g, hidden })); },
  moveGroup(id: string, to: number | 'top') {
    const g = state.groups.find((x) => x.id === id);
    if (g) commit({ ...state, groups: moveItem(state.groups, g, to) });
  },
  addChannel(id: string, key: string) { patchGroup(id, (g) => ({ ...g, channels: withItem(g.channels, key), excluded: without(g.excluded, key) })); },
  removeChannel(id: string, key: string) { patchGroup(id, (g) => ({ ...g, channels: without(g.channels, key), excluded: withItem(g.excluded, key), order: without(g.order, key) })); },
  /** Moves a channel within `currentKeys` (the group's members as shown). */
  moveChannel(id: string, currentKeys: readonly string[], key: string, to: number | 'top') { patchGroup(id, (g) => ({ ...g, order: moveItem(currentKeys, key, to) })); },

  // ---- rules ----
  addRule(rule: Omit<GroupRule, 'id'>): string {
    const id = newId('r');
    commit({ ...state, rules: [...state.rules, { ...rule, id }] });
    return id;
  },
  updateRule(id: string, patch: Partial<Omit<GroupRule, 'id'>>) {
    commit({ ...state, rules: state.rules.map((r) => (r.id === id ? { ...r, ...patch, criteria: (patch.criteria ?? r.criteria).map((c: RuleCriterion) => ({ ...c })) } : r)) });
  },
  deleteRule(id: string) { commit({ ...state, rules: state.rules.filter((r) => r.id !== id) }); },
  moveRule(id: string, to: number) {
    const r = state.rules.find((x) => x.id === id);
    if (r) commit({ ...state, rules: moveItem(state.rules, r, to) });
  },

  // ---- variants ----
  setPreferredVariant(groupId: string, key: string) { commit({ ...state, preferredVariant: { ...state.preferredVariant, [groupId]: key } }); },
  setSplit(key: string, split: boolean) { commit({ ...state, splitVariants: split ? withItem(state.splitVariants, key) : without(state.splitVariants, key) }); },
};

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === ORGANIZE_KEY) organize.reload(); });
}

export function useOrganize(): OrganizeState {
  return useSyncExternalStore(organize.subscribe, organize.get, organize.get);
}

export interface ResolvedGroup { group: CustomGroup; keys: string[] }

function orderBy(keys: readonly string[], order: readonly string[]): string[] {
  if (!order.length) return [...keys];
  const rank = new Map(order.map((k, i) => [k, i]));
  return keys.map((k, i) => ({ k, i, r: rank.get(k) ?? Infinity })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.k);
}

/**
 * Members of every custom group for the given channel list: manual channels, then rule matches,
 * minus excluded ones, in the group's custom order. Channels not in `channels` are skipped (hidden or
 * from a disabled source). Favourite groups first. Pure; memoise per (state, channels).
 */
export function resolveCustomGroups(s: OrganizeState, channels: readonly Channel[]): ResolvedGroup[] {
  const present = new Set(channels.map((c) => c.key));
  const byRule = evaluateRules(channels, s.rules);
  const out = s.groups.map((group) => {
    const excluded = new Set(group.excluded);
    const members = [...new Set([...group.channels, ...(byRule.get(group.id) ?? [])])].filter((k) => present.has(k) && !excluded.has(k));
    return { group, keys: orderBy(members, group.order) };
  });
  return [...out.filter((g) => g.group.favorite), ...out.filter((g) => !g.group.favorite)];
}

/** Backup part: custom groups, rules, variant choices. Channel keys follow sources restored under new ids. */
registerBackupPart({
  id: 'organize', order: 65,
  export: () => state,
  summarize: (d) => {
    const s = sanitizeOrganize(d);
    return { counts: { groups: s.groups.length, rules: s.rules.length } };
  },
  import: (d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    const remap = (k: string) => { const i = k.indexOf(':'); const to = i > 0 ? ctx.idMap[k.slice(0, i)] : undefined; return to ? `${to}${k.slice(i)}` : k; };
    const inc = sanitizeOrganize(d);
    const groups = inc.groups.map((g) => ({ ...g, channels: g.channels.map(remap), excluded: g.excluded.map(remap), order: g.order.map(remap) }));
    const preferredVariant = Object.fromEntries(Object.entries(inc.preferredVariant).map(([k, v]) => [k, remap(v)]));
    const splitVariants = inc.splitVariants.map(remap);
    if (ctx.mode === 'replace') { commit({ groups, rules: inc.rules, preferredVariant, splitVariants }); return; }
    const ids = new Set(state.groups.map((g) => g.id));
    const ruleIds = new Set(state.rules.map((r) => r.id));
    commit({
      groups: [...state.groups, ...groups.filter((g) => !ids.has(g.id))],
      rules: [...state.rules, ...inc.rules.filter((r) => !ruleIds.has(r.id))],
      preferredVariant: { ...state.preferredVariant, ...preferredVariant },
      splitVariants: [...new Set([...state.splitVariants, ...splitVariants])],
    });
  },
});
