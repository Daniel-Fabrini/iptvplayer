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

/** Name without country prefix, quality tokens, codecs or duplicate markers, folded to [a-z0-9 ]. */
export function variantBaseName(name: string): string {
  let n = name.replace(DUP_MARKERS, ' ').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  n = n.replace(COUNTRY_PREFIX, '').replace(COUNTRY_SUFFIX, '');
  n = n.replace(QUALITY_TOKENS, ' ').replace(QUALITY_TOKENS, ' ');
  n = n.replace(/\+/g, ' plus ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  return n.replace(/\s+/g, '');
}

export interface VariantGroup {
  /** Stable id (country/language + base name) used to persist the preferred variant. */
  id: string;
  /** Variants, best quality first (stable by list order). */
  variants: Channel[];
  /** The one shown: the user's choice when still present, else the best quality. */
  preferred: Channel;
}

export interface VariantOptions {
  /** Group id → channel key chosen by the user. */
  preferred?: Readonly<Record<string, string>>;
  /** Channel keys the user marked as "not the same channel" (each stands alone). */
  split?: ReadonlySet<string> | readonly string[];
}

function scope(c: Channel): string {
  return c.country || channelLanguage(c)?.code || '';
}

/**
 * Groups variants of the same channel: same base name within the same country (or language), or
 * same tvg-id within the same country. Returns only groups with 2+ channels.
 */
export function groupVariants(channels: readonly Channel[], opts: VariantOptions = {}): VariantGroup[] {
  const split = opts.split instanceof Set ? opts.split : new Set(opts.split as readonly string[] | undefined);
  const parent = new Map<string, string>();
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; let x = k; while (x !== r) { const p = parent.get(x)!; parent.set(x, r); x = p; } return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const idOf = new Map<string, string>();
  const byName = new Map<string, string>();
  const byEpg = new Map<string, string>();
  for (const c of channels) {
    parent.set(c.key, c.key);
    if (split.has(c.key)) continue;
    const base = variantBaseName(c.name);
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
  }
  const buckets = new Map<string, Channel[]>();
  for (const c of channels) {
    if (!idOf.has(c.key)) continue;
    const r = find(c.key);
    const b = buckets.get(r);
    if (b) b.push(c); else buckets.set(r, [c]);
  }
  const out: VariantGroup[] = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const id = list.map((c) => idOf.get(c.key)!).sort()[0]!;
    const variants = list.map((c, i) => ({ c, i, r: variantQuality(c.name).rank })).sort((a, b) => b.r - a.r || a.i - b.i).map((x) => x.c);
    const chosen = opts.preferred?.[id];
    const preferred = (chosen && variants.find((c) => c.key === chosen)) || variants[0]!;
    out.push({ id, variants, preferred });
  }
  return out;
}

/** Channel key → its variant group (only channels that have variants). */
export function variantIndex(groups: readonly VariantGroup[]): Map<string, VariantGroup> {
  const m = new Map<string, VariantGroup>();
  for (const g of groups) for (const c of g.variants) m.set(c.key, g);
  return m;
}

/**
 * Shows one channel per variant group (the preferred one, at its own position); others become its
 * `alternates`. Channels without variants are unchanged. Never mutates the input.
 */
export function collapseVariants(channels: readonly Channel[], groups: readonly VariantGroup[]): Channel[] {
  const drop = new Set<string>();
  const alts = new Map<string, string[]>();
  for (const g of groups) {
    for (const c of g.variants) if (c.key !== g.preferred.key) drop.add(c.key);
    alts.set(g.preferred.key, g.variants.filter((c) => c.key !== g.preferred.key).map((c) => c.key));
  }
  return channels.filter((c) => !drop.has(c.key)).map((c) => (alts.has(c.key) ? { ...c, alternates: alts.get(c.key) } : c));
}
