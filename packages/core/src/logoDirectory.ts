/**
 * Channel logos from the public iptv-org database (https://github.com/iptv-org/database, released
 * into the public domain; API files at https://iptv-org.github.io/api/). Used only for channels whose
 * playlist has no logo or a logo that fails to load. Matching: the guide id (tvg-id) when it is an
 * iptv-org id, otherwise the channel name — and a name match is used only when it is unambiguous
 * (one country) or agrees with the channel's detected country.
 */

export const LOGO_DIRECTORY_URLS = {
  channels: 'https://iptv-org.github.io/api/channels.json',
  logos: 'https://iptv-org.github.io/api/logos.json',
} as const;

export interface LogoIndex {
  version: 1;
  builtAt: number;
  /** iptv-org id (lower case, e.g. "sportv2.br") → logo URL. */
  byId: Record<string, string>;
  /** Normalised name → [country, logo URL] pairs. */
  byName: Record<string, [string, string][]>;
}

const QUALITY = /\b(uhd|fhd|hd|sd|hq|lq|4k|8k|h\.?26[45]|hevc|1080p?|720p?|480p?|60fps|50fps|alt|backup|vip|plus|\+|ppv|live|tv)\b/g;

/** "BR: SporTV 2 FHD²" → "sportv 2"; "SPORT TV+ HD" → "sport". */
export function logoNameKey(name: string): string {
  return name
    .replace(/[²³¹⁰-⁹]/g, ' ')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/^\s*[[(|]?\s*[A-Za-z]{2,3}\s*(?:[\])|:▎•]|\s[|\-–])\s*/, '')
    .replace(/[([{].*?[)\]}]/g, ' ')
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(QUALITY, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const isUrl = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//i.test(u) && u.length < 600;

/** Builds the compact index from the two API files (unknown JSON, validated). */
export function buildLogoIndex(channels: unknown, logos: unknown, now = Date.now()): LogoIndex {
  const best = new Map<string, { url: string; score: number }>();
  for (const l of Array.isArray(logos) ? logos : []) {
    const o = l as Record<string, unknown>;
    if (typeof o?.channel !== 'string' || !isUrl(o.url)) continue;
    // Prefer the channel-wide logo (no feed), in use, landscape-ish and large.
    const w = Number(o.width) || 0, h = Number(o.height) || 0;
    const score = (o.feed ? 0 : 4) + (o.in_use === false ? 0 : 2) + (w >= h ? 1 : 0) + Math.min(w, 1000) / 1000;
    const id = o.channel.toLowerCase();
    const cur = best.get(id);
    if (!cur || score > cur.score) best.set(id, { url: o.url, score });
  }
  const byId: Record<string, string> = {};
  const byName: Record<string, [string, string][]> = {};
  for (const c of Array.isArray(channels) ? channels : []) {
    const o = c as Record<string, unknown>;
    if (typeof o?.id !== 'string' || o.closed || o.is_nsfw) continue;
    const logo = best.get(o.id.toLowerCase());
    if (!logo) continue;
    byId[o.id.toLowerCase()] = logo.url;
    const country = typeof o.country === 'string' ? o.country.toUpperCase() : '';
    const names = [o.name, ...(Array.isArray(o.alt_names) ? o.alt_names : [])].filter((n): n is string => typeof n === 'string');
    for (const n of names) {
      const k = logoNameKey(n);
      if (k.length < 2) continue;
      const list = (byName[k] ??= []);
      if (!list.some(([cc, u]) => cc === country && u === logo.url)) list.push([country, logo.url]);
    }
  }
  return { version: 1, builtAt: now, byId, byName };
}

/** Directory logo for a channel, or undefined when there is no confident match. */
export function lookupLogo(index: LogoIndex | undefined, c: { name: string; epgId?: string | undefined; country?: string | undefined }): string | undefined {
  if (!index) return undefined;
  const id = c.epgId?.split('@')[0]?.toLowerCase();
  if (id && index.byId[id]) return index.byId[id];
  const hits = index.byName[logoNameKey(c.name)];
  if (!hits?.length) return undefined;
  if (c.country) { const same = hits.find(([cc]) => cc === c.country); if (same) return same[1]; }
  const countries = new Set(hits.map(([cc]) => cc));
  return countries.size === 1 ? hits[0]![1] : undefined;
}
