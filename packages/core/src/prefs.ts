import type { Channel } from './types';
import { normalizeChannelName } from './epg';
import { claimedQuality } from './catalog';

/**
 * User customisation of a source's channel list, applied in ONE place (the app's repository) so
 * every screen sees the same list. Everything is keyed by stable channel keys and group names
 * (never array positions), so it survives playlist refreshes. Unknown keys are ignored.
 */
export interface SourceChannelPrefs {
  /** Custom group order (group labels as shown). Groups not listed keep their playlist order, after these. */
  groupOrder?: string[];
  hiddenGroups?: string[];
  /** Favourite groups are shown first, in groupOrder order. */
  favoriteGroups?: string[];
  hiddenChannels?: string[];
  /** Custom channel order inside a group: group label → channel keys. Unlisted channels follow in playlist order. */
  channelOrder?: Record<string, string[]>;
  /** User channel numbers: channel key → 1..99999 (unique across all sources). */
  numbers?: Record<string, number>;
  /** Hide duplicates inside this source (same normalised name + group, or same URL), keeping the best copy. */
  hideDuplicates?: boolean;
  /** Manual guide mapping: channel key → XMLTV channel id, or null for "no guide". Always wins over automatic matching. */
  epgMap?: Record<string, string | null>;
}

export interface ChannelPrefs {
  sources: Record<string, SourceChannelPrefs>;
}

export const EMPTY_CHANNEL_PREFS: ChannelPrefs = { sources: {} };
export const MIN_CHANNEL_NUMBER = 1;
export const MAX_CHANNEL_NUMBER = 99_999;

/** Duplicate groups inside one source: same normalised name + group, or same stream URL. First = kept copy. */
export function findSourceDuplicates(channels: readonly Channel[]): Channel[][] {
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(k, r); return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const byName = new Map<string, string>();
  const byUrl = new Map<string, string>();
  for (const c of channels) {
    parent.set(c.key, c.key);
    const n = normalizeChannelName(c.name);
    const nameKey = n ? `${c.group.toLowerCase()}\u0000${n}` : undefined;
    for (const [map, k] of [[byName, nameKey], [byUrl, c.url]] as const) {
      if (!k) continue;
      const first = map.get(k);
      if (first) union(first, c.key); else map.set(k, c.key);
    }
  }
  const groups = new Map<string, Channel[]>();
  for (const c of channels) {
    const r = find(c.key);
    const g = groups.get(r);
    if (g) g.push(c); else groups.set(r, [c]);
  }
  const out: Channel[][] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    // Best copy: highest claimed quality, then playlist order (stable sort).
    out.push([...g].sort((a, b) => claimedQuality(b.name).rank - claimedQuality(a.name).rank));
  }
  return out;
}

function orderBy<T>(items: readonly T[], keyOf: (t: T) => string, order: readonly string[] | undefined): T[] {
  if (!order?.length) return [...items];
  const rank = new Map(order.map((k, i) => [k, i]));
  return items
    .map((it, i) => ({ it, i, r: rank.get(keyOf(it)) }))
    .sort((a, b) => (a.r ?? Infinity) - (b.r ?? Infinity) || a.i - b.i)
    .map((x) => x.it);
}

/** Group labels of a source's channels, in playlist (first appearance) order. */
export function groupsInOrder(channels: readonly Channel[]): string[] {
  return [...new Set(channels.map((c) => c.group))];
}

/** Effective group order for a source: favourites first, then the custom order, then playlist order. */
export function orderedGroups(channels: readonly Channel[], p: SourceChannelPrefs = {}): string[] {
  const groups = orderBy(groupsInOrder(channels), (g) => g, p.groupOrder);
  const fav = new Set(p.favoriteGroups ?? []);
  return [...groups.filter((g) => fav.has(g)), ...groups.filter((g) => !fav.has(g))];
}

/**
 * Every channel of one source (hidden ones included) in the order the user arranged them: groups in
 * effective order, channels in each group's custom order. For management screens.
 */
export function orderedSourceChannels(channels: readonly Channel[], p: SourceChannelPrefs = {}): Channel[] {
  const byGroup = new Map<string, Channel[]>();
  for (const c of channels) { const g = byGroup.get(c.group); if (g) g.push(c); else byGroup.set(c.group, [c]); }
  const out: Channel[] = [];
  for (const g of orderedGroups(channels, p)) out.push(...orderBy(byGroup.get(g) ?? [], (c) => c.key, p.channelOrder?.[g]));
  return out;
}

/** One source's channels with prefs applied (hidden removed, ordered, duplicates collapsed, guide overrides). */
export function applySourcePrefs(channels: readonly Channel[], p: SourceChannelPrefs | undefined): Channel[] {
  if (!p) return [...channels];
  const hiddenGroups = new Set(p.hiddenGroups ?? []);
  const hidden = new Set(p.hiddenChannels ?? []);
  let list = channels.filter((c) => !hidden.has(c.key) && !hiddenGroups.has(c.group));
  if (p.hideDuplicates) {
    const drop = new Set<string>();
    const alts = new Map<string, string[]>();
    for (const g of findSourceDuplicates(list)) {
      const [keep, ...rest] = g;
      rest.forEach((c) => drop.add(c.key));
      alts.set(keep!.key, [...(keep!.alternates ?? []), ...rest.map((c) => c.key)]);
    }
    list = list.filter((c) => !drop.has(c.key)).map((c) => (alts.has(c.key) ? { ...c, alternates: alts.get(c.key) } : c));
  }
  const byGroup = new Map<string, Channel[]>();
  for (const c of list) { const g = byGroup.get(c.group); if (g) g.push(c); else byGroup.set(c.group, [c]); }
  const out: Channel[] = [];
  for (const g of orderedGroups(list, p)) out.push(...orderBy(byGroup.get(g) ?? [], (c) => c.key, p.channelOrder?.[g]));
  const epgMap = p.epgMap;
  const numbers = p.numbers;
  if (!epgMap && !numbers) return out;
  return out.map((c) => {
    let next = c;
    const mapped = epgMap?.[c.key];
    if (mapped !== undefined) next = { ...next, epgId: mapped ?? '' };
    const n = numbers?.[c.key];
    if (n !== undefined && isValidChannelNumber(n)) next = { ...next, number: n };
    return next;
  });
}

export const isValidChannelNumber = (n: number) => Number.isInteger(n) && n >= MIN_CHANNEL_NUMBER && n <= MAX_CHANNEL_NUMBER;

/**
 * Makes channel numbers unique for numeric zapping. Claims, in order: user-set numbers, then provider
 * numbers in list order; channels without a number (or whose number is taken) get one after the highest.
 */
export function assignUniqueNumbers(channels: readonly Channel[], userSet: ReadonlySet<string> = new Set()): Channel[] {
  const used = new Set<number>();
  const owner = new Map<number, string>();
  for (const c of channels) {
    if (userSet.has(c.key) && c.number && !used.has(c.number)) { used.add(c.number); owner.set(c.number, c.key); }
  }
  let next = channels.reduce((m, c) => Math.max(m, c.number ?? 0), 0);
  return channels.map((c) => {
    if (c.number && owner.get(c.number) === c.key) return c;
    if (c.number && !used.has(c.number)) { used.add(c.number); owner.set(c.number, c.key); return c; }
    while (used.has(++next));
    used.add(next);
    owner.set(next, c.key);
    return { ...c, number: next };
  });
}

/**
 * The customised list every screen uses: channels from all sources (in source order) with each
 * source's prefs applied, then unique numbers. Hidden channels never appear.
 * Channels without `sourceId` use the prefs of `defaultSourceId` (the app's built-in demo source).
 */
export function applyChannelPrefs(channels: readonly Channel[], prefs: ChannelPrefs = EMPTY_CHANNEL_PREFS, defaultSourceId = ''): Channel[] {
  const bySource = new Map<string, Channel[]>();
  for (const c of channels) {
    const s = c.sourceId ?? defaultSourceId;
    const list = bySource.get(s);
    if (list) list.push(c); else bySource.set(s, [c]);
  }
  const out: Channel[] = [];
  const userSet = new Set<string>();
  for (const [sourceId, list] of bySource) {
    const p = prefs.sources[sourceId];
    out.push(...applySourcePrefs(list, p));
    for (const [k, n] of Object.entries(p?.numbers ?? {})) if (isValidChannelNumber(n)) userSet.add(k);
  }
  return assignUniqueNumbers(out, userSet);
}

export type NumberCheck =
  | { ok: true }
  | { ok: false; reason: 'range' }
  | { ok: false; reason: 'conflict'; conflictKey: string; conflictName: string };

/** Validates a user channel number against the customised list (other channels' current numbers). */
export function checkChannelNumber(n: number, key: string, customised: readonly Channel[]): NumberCheck {
  if (!isValidChannelNumber(n)) return { ok: false, reason: 'range' };
  const other = customised.find((c) => c.number === n && c.key !== key);
  return other ? { ok: false, reason: 'conflict', conflictKey: other.key, conflictName: other.name } : { ok: true };
}

/** Moves `item` within `list` by `delta` (−1 up, +1 down) or to the top (`'top'`). Returns a new array. */
export function moveItem<T>(list: readonly T[], item: T, to: number | 'top'): T[] {
  const i = list.indexOf(item);
  if (i < 0) return [...list];
  const next = [...list];
  next.splice(i, 1);
  const target = to === 'top' ? 0 : Math.max(0, Math.min(next.length, i + to));
  next.splice(target, 0, item);
  return next;
}

/** Rewrites source ids (and the source prefix of channel keys) after an import that created new ids. */
export function remapPrefsSourceIds(prefs: ChannelPrefs, idMap: Readonly<Record<string, string>>): ChannelPrefs {
  const sources: Record<string, SourceChannelPrefs> = {};
  const rekey = (k: string, from: string, to: string) => (k.startsWith(`${from}:`) ? `${to}:${k.slice(from.length + 1)}` : k);
  for (const [oldId, p] of Object.entries(prefs.sources)) {
    const newId = idMap[oldId];
    if (!newId) continue;
    const mapKeys = <V>(r?: Record<string, V>) => (r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [rekey(k, oldId, newId), v])) : undefined);
    sources[newId] = {
      ...p,
      ...(p.hiddenChannels ? { hiddenChannels: p.hiddenChannels.map((k) => rekey(k, oldId, newId)) } : {}),
      ...(p.channelOrder ? { channelOrder: Object.fromEntries(Object.entries(p.channelOrder).map(([g, ks]) => [g, ks.map((k) => rekey(k, oldId, newId))])) } : {}),
      ...(p.numbers ? { numbers: mapKeys(p.numbers) } : {}),
      ...(p.epgMap ? { epgMap: mapKeys(p.epgMap) } : {}),
    };
  }
  return { sources };
}

const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LIMIT = 200_000;

/** Defensive parse of untrusted prefs (storage or a backup file): invalid entries are dropped. */
export function sanitizeChannelPrefs(data: unknown): ChannelPrefs {
  const out: ChannelPrefs = { sources: {} };
  if (!isObj(data) || !isObj(data.sources)) return out;
  for (const [id, raw] of Object.entries(data.sources)) {
    if (!isObj(raw) || typeof id !== 'string' || id.length > 200) continue;
    const p: SourceChannelPrefs = {};
    for (const k of ['groupOrder', 'hiddenGroups', 'favoriteGroups', 'hiddenChannels'] as const) {
      const v = raw[k];
      if (isStrArr(v)) p[k] = v.slice(0, LIMIT);
    }
    if (isObj(raw.channelOrder)) {
      p.channelOrder = {};
      for (const [g, ks] of Object.entries(raw.channelOrder)) if (isStrArr(ks)) p.channelOrder[g] = ks.slice(0, LIMIT);
    }
    if (isObj(raw.numbers)) {
      p.numbers = {};
      for (const [k, n] of Object.entries(raw.numbers)) if (typeof n === 'number' && isValidChannelNumber(n)) p.numbers[k] = n;
    }
    if (isObj(raw.epgMap)) {
      p.epgMap = {};
      for (const [k, v] of Object.entries(raw.epgMap)) if (v === null || (typeof v === 'string' && v.length <= 500)) p.epgMap[k] = v;
    }
    if (typeof raw.hideDuplicates === 'boolean') p.hideDuplicates = raw.hideDuplicates;
    out.sources[id] = p;
  }
  return out;
}
