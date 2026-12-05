import type { Channel } from './types';
import { normalizeChannelName } from './epg';

/**
 * Live TV catalogue helpers: language detection/filtering and duplicate detection across sources.
 */

const LANG_ALIASES: Record<string, string> = {
  portuguese: 'pt', portugues: 'pt', por: 'pt', english: 'en', eng: 'en', spanish: 'es', espanol: 'es', spa: 'es',
  french: 'fr', francais: 'fr', fra: 'fr', fre: 'fr', german: 'de', deutsch: 'de', ger: 'de', deu: 'de', italian: 'it', italiano: 'it',
  ita: 'it', dutch: 'nl', nederlands: 'nl', nld: 'nl', arabic: 'ar', ara: 'ar', turkish: 'tr', tur: 'tr', polish: 'pl', pol: 'pl',
  russian: 'ru', rus: 'ru', romanian: 'ro', ron: 'ro', greek: 'el', ell: 'el', hindi: 'hi', hin: 'hi', albanian: 'sq', sqi: 'sq',
};

/** Country → main broadcast language, used only when the playlist gives no tvg-language. */
const COUNTRY_LANG: Record<string, string> = {
  PT: 'pt', BR: 'pt', AO: 'pt', MZ: 'pt', CV: 'pt', GB: 'en', US: 'en', IE: 'en', AU: 'en', CA: 'en', NZ: 'en', ES: 'es', MX: 'es', AR: 'es',
  CO: 'es', CL: 'es', PE: 'es', FR: 'fr', DE: 'de', AT: 'de', IT: 'it', NL: 'nl', PL: 'pl', TR: 'tr', RU: 'ru', RO: 'ro', GR: 'el',
  SA: 'ar', AE: 'ar', EG: 'ar', MA: 'ar', AL: 'sq', IN: 'hi',
};

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** ISO 639-1 code from a tvg-language value ("Portuguese", "por", "pt;en"), or undefined. */
export function normalizeLanguage(value: string | undefined): string | undefined {
  const first = value?.split(/[;,|/]/)[0];
  if (!first) return undefined;
  const v = fold(first);
  if (/^[a-z]{2}$/.test(v)) return v;
  return LANG_ALIASES[v];
}

/** Explicit tvg-language first, then the country's main language (marked as inferred). */
export function channelLanguage(c: Pick<Channel, 'attrs' | 'country'>): { code: string; inferred: boolean } | undefined {
  const explicit = normalizeLanguage(c.attrs?.['tvg-language']);
  if (explicit) return { code: explicit, inferred: false };
  const fromCountry = c.country ? COUNTRY_LANG[c.country] : undefined;
  return fromCountry ? { code: fromCountry, inferred: true } : undefined;
}

/** One Intl.DisplayNames per locale (constructing one per call is slow on TV boxes). */
const displayNames = new Map<string, Intl.DisplayNames>();

export function languageName(code: string, locale?: string): string {
  try {
    let names = displayNames.get(locale ?? '');
    if (!names) { names = new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'language' }); displayNames.set(locale ?? '', names); }
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

const QUALITY_RANK: [RegExp, number, string][] = [
  [/\b(?:uhd|4k|2160p?)\b/i, 4, '4K'],
  [/\b(?:fhd|1080p?)\b/i, 3, 'FHD'],
  [/\b(?:hd|720p?)\b/i, 2, 'HD'],
  [/\b(?:sd|576p?|480p?)\b/i, 1, 'SD'],
];

/**
 * Quality claimed by the channel *name* ("RTP 1 FHD"). This is a provider label, not a measurement:
 * the player shows the real resolution from the stream itself.
 */
export function claimedQuality(name: string): { rank: number; label?: string } {
  for (const [re, rank, label] of QUALITY_RANK) if (re.test(name)) return { rank, label };
  return { rank: 0 };
}

export interface DuplicateGroup {
  /** Normalised identity shared by the group. */
  id: string;
  /** Preferred channel (highest claimed quality, then lowest number). */
  primary: Channel;
  /** Other copies, usable as fallbacks. */
  alternates: Channel[];
}

/**
 * Groups channels that are the same broadcast across groups or sources: same tvg-id, or same
 * normalised name ("PT: RTP 1 HD" ≡ "RTP1 FHD") within the same country.
 */
export function findDuplicates(channels: readonly Channel[]): DuplicateGroup[] {
  const groups = new Map<string, Channel[]>();
  for (const c of channels) {
    const name = normalizeChannelName(c.name);
    const id = c.epgId ? `id:${c.epgId.toLowerCase()}` : name ? `name:${c.country ?? ''}:${name}` : undefined;
    if (!id) continue;
    const list = groups.get(id);
    if (list) list.push(c); else groups.set(id, [c]);
  }
  const out: DuplicateGroup[] = [];
  for (const [id, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => claimedQuality(b.name).rank - claimedQuality(a.name).rank || (a.number ?? 1e9) - (b.number ?? 1e9));
    out.push({ id, primary: sorted[0]!, alternates: sorted.slice(1) });
  }
  return out;
}

/** Removes duplicates, keeping each group's primary; attaches fallback URLs as `alternates`. */
export function collapseDuplicates(channels: readonly Channel[]): Channel[] {
  const drop = new Set<string>();
  const alts = new Map<string, string[]>();
  for (const g of findDuplicates(channels)) {
    for (const a of g.alternates) drop.add(a.key);
    alts.set(g.primary.key, g.alternates.map((a) => a.key));
  }
  return channels.filter((c) => !drop.has(c.key)).map((c) => (alts.has(c.key) ? { ...c, alternates: alts.get(c.key) } : c));
}
