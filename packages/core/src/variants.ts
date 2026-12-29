import type { Channel } from './types';
import { channelLanguage } from './catalog';

/**
 * Quality variants of the same channel ("RTP 1 HD", "PT | RTP 1 FHD", "RTP 1 ²"): detection, ranking
 * and the preferred variant. Pure and deterministic; never removes channels, only groups them.
 */

export type VariantQuality = '4K' | 'UHD' | 'FHD' | 'HD' | 'SD';

/** 4K > UHD > FHD > HD > SD > unknown (0). */
export const QUALITY_ORDER: Record<VariantQuality, number> = { '4K': 5, UHD: 4, FHD: 3, HD: 2, SD: 1 };

const QUALITY_PATTERNS: [RegExp, VariantQuality][] = [
  [/(?:^|[^a-z0-9])(?:4k|2160p?)(?=$|[^a-z0-9])/i, '4K'],
  [/(?:^|[^a-z0-9])uhd(?=$|[^a-z0-9])/i, 'UHD'],
  [/(?:^|[^a-z0-9])(?:fhd|full ?hd|1080[pi]?)(?=$|[^a-z0-9])/i, 'FHD'],
  [/(?:^|[^a-z0-9])(?:hd|720p?)(?=$|[^a-z0-9])/i, 'HD'],
  [/(?:^|[^a-z0-9])(?:sd|576[pi]?|480p?)(?=$|[^a-z0-9])/i, 'SD'],
];

/** Quality claimed by a channel name (a provider label, not a measurement). */
export function variantQuality(name: string): { quality?: VariantQuality; rank: number } {
  for (const [re, q] of QUALITY_PATTERNS) if (re.test(name)) return { quality: q, rank: QUALITY_ORDER[q] };
  return { rank: 0 };
}

const QUALITY_TOKENS = /(?:^|[^a-z0-9])(?:4k|2160p?|uhd|fhd|full ?hd|1080[pi]?|hd|720p?|sd|576[pi]?|480p?|h\.?26[45]|hevc|x26[45]|avc|50 ?fps|60 ?fps|hdr(?:10)?|backup|alt|raw|vip|multi(?:audio)?)(?=$|[^a-z0-9])/gi;
/** Duplicate markers: superscripts and bracketed copy numbers ("²", "(2)", "[3]", "#2"). Plain " 2" is kept ("RTP 2"). */
const DUP_MARKERS = /[¹²³⁴⁵⁶⁷⁸⁹⁰]+|[([]\s*\d\s*[)\]]|#\s*\d\b/g;
const COUNTRY_PREFIX = /^\s*[[(|]?\s*[a-z]{2,3}\s*(?:[\])|:▎•]|\s[|\-–])\s*/i;
const COUNTRY_SUFFIX = /[([]\s*[a-z]{2,3}\s*[)\]]\s*$/i;

const HAS_DUP_MARKER = /[¹²³⁴⁵⁶⁷⁸⁹⁰]|[([]\s*\d\s*[)\]]|#\s*\d\b/;
/**
 * The version played when the viewer never chose one (owner's choice): FHD first, then HD, SD, UHD, 4K, then an
 * unlabelled one; in each tier the provider's marked copy ("²", "(2)", "#2" — usually its backup server) comes before
 * the plain name, the lowest copy number first: FHD², FHD, HD², HD, SD², SD, UHD, 4K.
 */
const DEFAULT_ORDER: readonly VariantQuality[] = ['FHD', 'HD', 'SD', 'UHD', '4K'];

/** The versions in the order they are opened: the default first, then the next ones to try when one does not start. */
export function variantFallbackOrder<T extends Channel>(variants: readonly T[]): T[] {
  const rank = (c: T) => { const q = variantQuality(c.name).quality; const i = q ? DEFAULT_ORDER.indexOf(q) : -1; return i < 0 ? DEFAULT_ORDER.length : i; };
  // Marked copies first (lowest number first), the plain name after them.
  const copyRank = (c: T) => (HAS_DUP_MARKER.test(c.name) ? variantLabel(c.name).copy ?? 1 : Number.MAX_SAFE_INTEGER);
  return variants.map((c, i) => ({ c, i, r: rank(c), copy: copyRank(c) }))
    .sort((a, b) => a.r - b.r || a.copy - b.copy || a.i - b.i).map((x) => x.c);
}

export function defaultVariant<T extends Channel>(variants: readonly T[]): T {
  return variantFallbackOrder(variants)[0]!;
}

/** A version that has not started within this time is replaced by the next one of the same channel (owner's rule). */
export const VARIANT_AUTO_SWITCH_MS = 10_000;
/**
 * Device test (TV, APK 8): channels that were only slow to start were switched before their first frame, again and again.
 * At the deadline a version that is visibly loading (data still arriving, no error or reconnect) is given more time,
 * checked every VARIANT_RECHECK_MS, up to VARIANT_MAX_WAIT_MS after it was opened; only a version that is stuck or failing
 * gives way.
 */
export const VARIANT_RECHECK_MS = 5_000;
export const VARIANT_MAX_WAIT_MS = 30_000;

/** At a deadline: whether a version that has not started yet gets more time (see VARIANT_RECHECK_MS). */
export function variantKeepsWaiting(loading: boolean, waitedMs: number): boolean {
  return loading && waitedMs < VARIANT_MAX_WAIT_MS;
}

/**
 * The next version to try after `current` did not start: following `order` from `current` (wrapping), the first one
 * not tried yet during this opening of the channel. Undefined once every version was tried.
 */
export function nextVariantToTry(order: readonly string[], current: string, tried: ReadonlySet<string>): string | undefined {
  const start = Math.max(0, order.indexOf(current));
  for (let step = 1; step <= order.length; step++) {
    const k = order[(start + step) % order.length]!;
    if (k !== current && !tried.has(k)) return k;
  }
  return undefined;
}

/** Name without country prefix, quality tokens, codecs or duplicate markers, folded to [a-z0-9 ]. */
export function variantBaseName(name: string): string {
  let n = name.replace(DUP_MARKERS, ' ').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  n = n.replace(COUNTRY_PREFIX, '').replace(COUNTRY_SUFFIX, '');
  n = n.replace(QUALITY_TOKENS, ' ').replace(QUALITY_TOKENS, ' ');
  n = n.replace(/\+/g, ' plus ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  return n.replace(/\s+/g, '');
}

export interface VariantGroup<T extends Channel = Channel> {
  /** Stable id (country/language + base name) used to persist the preferred variant. */
  id: string;
  /** Variants, best quality first (stable by list order). */
  variants: T[];
  /** The one shown: the user's choice when still present, else the default version (FHD² first: defaultVariant). */
  preferred: T;
}

export interface VariantOptions {
  /** Group id → channel key chosen by the user. */
  preferred?: Readonly<Record<string, string>>;
  /** Channel keys the user marked as "not the same channel" (each stands alone). */
  split?: ReadonlySet<string> | readonly string[];
  /** Also join channels with the very same stream address (exact copies listed twice by the provider). */
  sameUrl?: boolean;
}

function scope(c: Channel): string {
  return c.country || channelLanguage(c)?.code || '';
}

/** Base names are computed for every channel on every list change: names repeat across refreshes and screens. */
const baseCache = new Map<string, string>();
function cachedBase(name: string): string {
  let b = baseCache.get(name);
  if (b === undefined) {
    if (baseCache.size > 60_000) baseCache.clear();
    b = variantBaseName(name);
    baseCache.set(name, b);
  }
  return b;
}

/**
 * Groups variants of the same channel: same base name within the same country (or language), or
 * same tvg-id within the same country (and, with `sameUrl`, the same stream address). Returns only
 * groups with 2+ channels.
 */
export function groupVariants<T extends Channel>(channels: readonly T[], opts: VariantOptions = {}): VariantGroup<T>[] {
  const split = opts.split instanceof Set ? opts.split : new Set(opts.split as readonly string[] | undefined);
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; let x = k; while (x !== r) { const p = parent.get(x)!; parent.set(x, r); x = p; } return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const idOf = new Map<string, string>();
  const byName = new Map<string, string>();
  const byEpg = new Map<string, string>();
  const byUrl = new Map<string, string>();
  for (const c of channels) {
    parent.set(c.key, c.key);
    if (split.has(c.key)) continue;
    const base = cachedBase(c.name);
    if (!base) continue;
    const sc = scope(c);
    const nameKey = `${sc}|${base}`;
    idOf.set(c.key, nameKey);
    const first = byName.get(nameKey);
    if (first) union(first, c.key); else byName.set(nameKey, c.key);
    const epg = c.epgId?.trim().toLowerCase();
    if (epg) {
      const ek = `${sc}|${epg}`;
      const f = byEpg.get(ek);
      if (f) union(f, c.key); else byEpg.set(ek, c.key);
    }
    const url = opts.sameUrl ? c.url?.trim() : '';
    if (url) {
      const f = byUrl.get(url);
      if (f) union(f, c.key); else byUrl.set(url, c.key);
    }
  }
  const buckets = new Map<string, T[]>();
  for (const c of channels) {
    if (!idOf.has(c.key)) continue;
    const r = find(c.key);
    const b = buckets.get(r);
    if (b) b.push(c); else buckets.set(r, [c]);
  }
  const out: VariantGroup<T>[] = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const id = list.map((c) => idOf.get(c.key)!).sort()[0]!;
    const variants = list.map((c, i) => ({ c, i, r: variantQuality(c.name).rank })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.c);
    const chosen = opts.preferred?.[id];
    const preferred = (chosen && variants.find((c) => c.key === chosen)) || defaultVariant(variants);
    out.push({ id, variants, preferred });
  }
  return out;
}

/** Channel key → its variant group (only channels that have variants). */
export function variantIndex<T extends Channel>(groups: readonly VariantGroup<T>[]): Map<string, VariantGroup<T>> {
  const m = new Map<string, VariantGroup<T>>();
  for (const g of groups) for (const c of g.variants) m.set(c.key, g);
  return m;
}

/**
 * Shows one channel per variant group, at the place of the group's first member in `channels`: the version
 * being played (`current`) when it belongs to the group, else the preferred one. The others become its
 * `alternates`. Channels without variants are unchanged. Never mutates the input.
 */
export function collapseVariants<T extends Channel>(channels: readonly T[], groups: readonly VariantGroup<T>[], current?: string): T[] {
  const index = variantIndex(groups);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const c of channels) {
    const g = index.get(c.key);
    if (!g) { out.push(c); continue; }
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    const shown = (current !== undefined && g.variants.find((v) => v.key === current)) || g.preferred;
    out.push({ ...shown, alternates: g.variants.filter((v) => v.key !== shown.key).map((v) => v.key) });
  }
  return out;
}

const SUPERSCRIPT: Record<string, string> = { '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁰': '0' };
const COPY_MARK = /([¹²³⁴⁵⁶⁷⁸⁹⁰]+)|[([]\s*(\d)\s*[)\]]|#\s*(\d)\b/;

/** What a version's name says about it: the claimed quality and the provider's copy number ("²", "(2)", "#2"). */
export function variantLabel(name: string): { quality?: VariantQuality; copy?: number } {
  const { quality } = variantQuality(name);
  const m = COPY_MARK.exec(name);
  const digits = m ? (m[1] ? [...m[1]].map((ch) => SUPERSCRIPT[ch] ?? '').join('') : m[2] ?? m[3] ?? '') : '';
  const copy = digits ? Number(digits) : undefined;
  return { ...(quality ? { quality } : {}), ...(copy && copy > 0 ? { copy } : {}) };
}

const SUPER_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const superscript = (n: number) => String(n).split('').map((d) => SUPER_DIGITS[Number(d)]).join('');

/**
 * Short, readable labels for the versions of one channel, in the same order: "FHD", "FHD²", "HD", "SD", "4K";
 * a version whose name states no quality is `alternative(n)` ("Alternative 2"). Labels that would repeat get
 * `alternative(n)` appended, so every version can be told apart.
 */
export function variantLabels(variants: readonly Pick<Channel, 'name'>[], alternative: (n: number) => string): string[] {
  const info = variants.map((v) => variantLabel(v.name));
  const usedAlt = new Set<number>();
  const seen = new Map<string, number>();
  return info.map(({ quality, copy }) => {
    if (!quality) {
      // No quality in the name: "Alternative <copy number>", the next free number when two would read the same.
      let n = copy ?? 1;
      while (usedAlt.has(n)) n++;
      usedAlt.add(n);
      return alternative(n);
    }
    const label = copy && copy > 1 ? `${quality}${superscript(copy)}` : quality;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return n === 1 ? label : `${label} · ${alternative(n)}`;
  });
}

/** Versions that are really different streams: a copy with the very same address as an earlier one is left out. */
export function distinctVariants<T extends Channel>(variants: readonly T[]): T[] {
  const urls = new Set<string>();
  return variants.filter((v) => { const u = v.url.trim(); if (urls.has(u)) return false; urls.add(u); return true; });
}

/** A variant group as one screen lists it: only the versions on that screen, and the one it shows. */
export interface ShownVariantGroup<T extends Channel = Channel> extends VariantGroup<T> {
  /** The version listed for the group (the one played, else the preferred one). */
  shown: T;
}

export interface VariantView<T extends Channel> {
  /** The list with each channel once, at the place of its first version. */
  list: T[];
  /** The group of a channel key, restricted to the versions present in the list (2+), or undefined. */
  groupOf(key: string): ShownVariantGroup<T> | undefined;
  /** The key listed for this channel key (itself when it has no other version here). */
  shownKey(key: string): string;
  /** Keys (favourites, recents, a custom group…) mapped to the listed keys, without repeats, order kept. */
  mapKeys(keys: readonly string[]): string[];
}

/**
 * One screen's view of the variant groups (computed once over every channel): restricted to `list` (a channel
 * filtered out — adult, profile, country… — is never offered as a version), with the user's preferred versions
 * and the version being played (`current`) shown for its group. Pure; memoise per (list, groups, options).
 */
export function variantView<T extends Channel>(list: readonly T[], groups: readonly VariantGroup[], opts: { preferred?: Readonly<Record<string, string>>; current?: string } = {}): VariantView<T> {
  const byKey = new Map<string, T>();
  for (const c of list) byKey.set(c.key, c);
  const index = new Map<string, ShownVariantGroup<T>>();
  for (const g of groups) {
    const variants: T[] = [];
    for (const v of g.variants) { const c = byKey.get(v.key); if (c) variants.push(c); }
    if (variants.length < 2) continue;
    const chosen = opts.preferred?.[g.id];
    const preferred = (chosen && variants.find((c) => c.key === chosen)) || defaultVariant(variants);
    const shown = (opts.current !== undefined && variants.find((c) => c.key === opts.current)) || preferred;
    const rg: ShownVariantGroup<T> = { id: g.id, variants, preferred, shown };
    for (const v of variants) index.set(v.key, rg);
  }
  const seen = new Set<string>();
  const out: T[] = [];
  for (const c of list) {
    const g = index.get(c.key);
    if (!g) { out.push(c); continue; }
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    out.push(g.shown);
  }
  const shownKey = (key: string) => index.get(key)?.shown.key ?? key;
  return {
    list: out,
    groupOf: (key) => index.get(key),
    shownKey,
    mapKeys: (keys) => [...new Set(keys.map(shownKey))],
  };
}
