import { fdSideAgreement, findFdMatch, isNotFirstTeam, type FdEventLike, type FdMatch, type FdTeam } from './footballData';
import { countryCode, splitCountryPrefix } from './organize';
import { teamNameKey } from './sportsNames';
import { stripDuplicateMarkers, stripQualityTokens } from './variants';

/**
 * Which TV channels show a football game, from two public listings the owner chose (Sports hub): Trivela (Brazil,
 * "Futebol ao vivo: os jogos de hoje na TV") and Onde Dá? (Portugal). Only FACTS are read: the kick-off, the
 * competition, the two teams and the broadcasters' names — never any article text. The Android shell fetches the two
 * allow-listed pages and trims them (ListingsLogic.kt); everything is parsed here, and a page whose format changed
 * gives nothing (the feature then simply does not show).
 *
 * Shapes relied on (checked against the live pages, January 2027):
 *   Trivela: `<div class="tvs-ct">37 jogos neste sabado (02/01/2027), …</div>` then `<table class="tvs-tbl">`, one
 *     `<tr class="r …">` per game: `<span class="tvs-hr">09h30</span>` (Brasília time, UTC−3 all year), the competition
 *     as the 2nd cell's text, `<span class="tvs-jg">` "Brighton x Manchester United" (a women's game ends "(F)"), then
 *     one `<span class="tvs-tg[ tvs-tg-free]">ESPN</span>` per broadcaster. The page lists today's games only.
 *   Onde Dá?: schema.org JSON-LD, `ItemList` of `SportsEvent` { name, startDate (ISO, UTC), homeTeam.name,
 *     awayTeam.name, organizer.name, potentialAction.target } over several days; a target may list several channels
 *     ("BTV, Canal 11") and spellings vary ("SPORT TV1", "SPORT TV 1", "Sport TV6", "DAZN 1").
 */

export type ListingSource = 'trivela' | 'ondeda';
export interface ListingSourceInfo {
  /** As the page names itself (the attribution). */
  name: string;
  /** The one page fetched (the shell's allow-list holds exactly these). */
  url: string;
  host: string;
  /** Whose channels its broadcasters are: a broadcaster is looked for among the viewer's channels of this country first. */
  country: string;
}
export const LISTING_SOURCES: Readonly<Record<ListingSource, ListingSourceInfo>> = {
  trivela: { name: 'Trivela', url: 'https://trivela.com.br/onde-assistir/futebol-ao-vivo-os-jogos-de-hoje-na-tv/', host: 'trivela.com.br', country: 'BR' },
  ondeda: { name: 'Onde Dá?', url: 'https://ondeda.com/', host: 'ondeda.com', country: 'PT' },
};
export const LISTING_SOURCE_IDS: readonly ListingSource[] = ['trivela', 'ondeda'];

/** One game of a listing. */
export interface ListingRow {
  source: ListingSource;
  /** Kick-off (epoch ms, UTC). */
  kickoff: number;
  competition?: string;
  home: string;
  away: string;
  /** The broadcasters as the listing writes them, each once, in its order. */
  broadcasters: string[];
  /** Free to watch (free-to-air or free online), as the listing marks it. */
  free?: boolean;
  /** A women's game (the listing's "(F)", "Women", "Feminino"): never matched to a men's one. */
  women?: boolean;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Brasília keeps UTC−3 all year (no daylight saving since 2019). */
const BRASILIA_OFFSET = -3 * HOUR;
const MAX_ROWS = 400;
const MAX_BROADCASTERS = 12;

// ---------------------------------------------------------------- text

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', agrave: 'à', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê',
  ocirc: 'ô', ccedil: 'ç', ntilde: 'ñ', uuml: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Atilde: 'Ã',
  Ccedil: 'Ç', Ntilde: 'Ñ',
};
const decode = (s: string): string => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
  if (e[0] === '#') {
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  }
  return ENTITIES[e] ?? m;
});
/** An HTML fragment's text: tags out, entities decoded, one space between words. */
const text = (html: string): string => decode(html.replace(/<[^>]*>/g, ' ')).replace(/[\s\u00a0]+/g, ' ').trim();

/** A team's name as a listing may write it: 2–60 characters with a letter, no markup left over. */
const plausibleName = (s: string): boolean => s.length >= 2 && s.length <= 60 && /\p{L}/u.test(s) && !/[<>{}]/.test(s);
const plausibleBroadcaster = (s: string): boolean => s.length >= 1 && s.length <= 40 && /[\p{L}\p{N}]/u.test(s) && !/[<>{}]/.test(s) && !/^https?:/i.test(s);

/** The women's-game marker Trivela writes after the game ("Canberra United x Melbourne Victory (F)"). */
const WOMEN_SUFFIX = /\s*\((?:f|fem|feminino|feminina)\)\s*$/i;
const WOMEN_WORDS = /\b(?:women'?s?|woman|ladies|feminin[oa]s?|femenin[oa]s?|frauen|femminile)\b/i;

/** "Brighton x Manchester United" / "Sporting vs Santa Clara" → the two sides (and whether it is a women's game). */
export function splitGame(game: string): { home: string; away: string; women: boolean } | undefined {
  let s = game.replace(/\s+/g, ' ').trim();
  let women = false;
  if (WOMEN_SUFFIX.test(s)) { women = true; s = s.replace(WOMEN_SUFFIX, ''); }
  const m = /^(.+?)\s+(?:x|X|×|vs\.?|VS\.?|Vs\.?|v\.?)\s+(.+)$/.exec(s);
  if (!m) return undefined;
  const home = m[1]!.replace(WOMEN_SUFFIX, '').trim(), away = m[2]!.replace(WOMEN_SUFFIX, '').trim();
  if (!plausibleName(home) || !plausibleName(away)) return undefined;
  return { home, away, women };
}

/** The row, checked; undefined when anything the hub needs is missing or looks wrong. */
function row(source: ListingSource, kickoff: number, competition: string | undefined, home: string, away: string, names: readonly string[],
  free: boolean, women: boolean): ListingRow | undefined {
  if (!Number.isFinite(kickoff) || !plausibleName(home) || !plausibleName(away)) return undefined;
  const seen = new Set<string>();
  const broadcasters: string[] = [];
  for (const raw of names) {
    const b = raw.replace(/\s+/g, ' ').trim();
    const k = b.toLowerCase();
    if (!plausibleBroadcaster(b) || seen.has(k)) continue;
    seen.add(k);
    broadcasters.push(b);
    if (broadcasters.length >= MAX_BROADCASTERS) break;
  }
  if (!broadcasters.length) return undefined;
  const comp = competition && competition.length <= 80 && /\p{L}/u.test(competition) ? competition : undefined;
  const isWomen = women || WOMEN_WORDS.test(`${home} ${away} ${comp ?? ''}`);
  return { source, kickoff, ...(comp ? { competition: comp } : {}), home, away, broadcasters, ...(free ? { free: true } : {}), ...(isWomen ? { women: true } : {}) };
}

// ---------------------------------------------------------------- Trivela

const classOf = (attrs: string): string[] => (/\bclass\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '').split(/\s+/).filter(Boolean);
const spanWith = (cls: string) => new RegExp(`<span\\b[^>]*\\bclass\\s*=\\s*"(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>([\\s\\S]*?)</span>`, 'i');
const HOUR_SPAN = spanWith('tvs-hr');
const GAME_SPAN = spanWith('tvs-jg');
const LABEL_SPAN = /<span\b[^>]*\bclass\s*=\s*"(?:[^"]*\s)?tvs-ml(?:\s[^"]*)?"[^>]*>[\s\S]*?<\/span>/gi;
const BROADCASTER_SPAN = /<span\b[^>]*\bclass\s*=\s*"((?:[^"]*\s)?tvs-tg(?:\s[^"]*)?)"[^>]*>([\s\S]*?)<\/span>/gi;

/** The date of Trivela's listing ("… neste sabado (02/01/2027) …"), as [year, month, day]. */
function trivelaDate(html: string): [number, number, number] | undefined {
  const ct = /<div\b[^>]*\bclass\s*=\s*"(?:[^"]*\s)?tvs-ct(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const m = ct ? /\b(\d{2})\/(\d{2})\/(\d{4})\b/.exec(text(ct[1]!)) : null;
  if (!m) return undefined;
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  return d >= 1 && d <= 31 && mo >= 1 && mo <= 12 ? [y, mo, d] : undefined;
}

/**
 * Trivela's games of today. `now` decides what today is in Brasília: a listing of another day (the page not updated
 * yet after midnight, a cached copy) gives nothing, as does a page whose table is not there any more.
 */
export function parseTrivela(html: string, now: number): ListingRow[] {
  if (typeof html !== 'string' || !html) return [];
  const date = trivelaDate(html);
  const b = new Date(now + BRASILIA_OFFSET);
  if (!date || date[0] !== b.getUTCFullYear() || date[1] !== b.getUTCMonth() + 1 || date[2] !== b.getUTCDate()) return [];
  const table = /<table\b[^>]*\bclass\s*=\s*"(?:[^"]*\s)?tvs-tbl(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/table>/i.exec(html);
  if (!table) return [];
  const out: ListingRow[] = [];
  for (const tr of table[1]!.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    const cls = classOf(tr[1]!);
    if (!cls.includes('r')) continue;
    const body = tr[2]!;
    const hr = HOUR_SPAN.exec(body);
    const hm = hr ? /^(\d{1,2})\s*[h:]\s*(\d{2})$/i.exec(text(hr[1]!)) : null;
    if (!hm || Number(hm[1]) > 23 || Number(hm[2]) > 59) continue;
    const game = GAME_SPAN.exec(body);
    const sides = game ? splitGame(text(game[1]!)) : undefined;
    if (!sides) continue;
    const cells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]!);
    const competition = cells[1] !== undefined ? text(cells[1].replace(LABEL_SPAN, ' ')) : undefined;
    const names: string[] = [];
    let free = cls.includes('free');
    for (const tg of body.matchAll(BROADCASTER_SPAN)) {
      names.push(text(tg[2]!));
      if (/(?:^|\s)tvs-tg-free(?:\s|$)/.test(tg[1]!)) free = true;
    }
    const kickoff = Date.UTC(date[0], date[1] - 1, date[2], Number(hm[1]), Number(hm[2])) - BRASILIA_OFFSET;
    const r = row('trivela', kickoff, competition || undefined, sides.home, sides.away, names, free, sides.women);
    if (r) out.push(r);
    if (out.length >= MAX_ROWS) break;
  }
  return out.sort((a, b2) => a.kickoff - b2.kickoff);
}

// ---------------------------------------------------------------- Onde Dá?

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);
const str = (v: unknown, max = 120): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = decode(v).replace(/\s+/g, ' ').trim();
  return s && s.length <= max ? s : undefined;
};
const typeIs = (o: Record<string, unknown>, t: string): boolean => o['@type'] === t || (Array.isArray(o['@type']) && (o['@type'] as unknown[]).includes(t));
/** An ISO date with its zone ("2027-01-02T20:30:00Z", "…+01:00"): without one the time would be a guess. */
const ISO_ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/** The channel names of a WatchAction's target: a string (maybe a list: "BTV, Canal 11"), a list of them, or named objects. */
function targets(v: unknown): string[] {
  const out: string[] = [];
  const add = (x: unknown) => {
    const s = typeof x === 'string' ? x : str(obj(x)?.name);
    if (typeof s !== 'string') return;
    for (const part of decode(s).split(/\s*[,;|]\s*|\s+\/\s+/)) if (part.trim()) out.push(part.trim());
  };
  if (Array.isArray(v)) v.slice(0, MAX_BROADCASTERS).forEach(add); else add(v);
  return out;
}

function sportsEvent(o: Record<string, unknown>): ListingRow | undefined {
  const sport = typeof o.sport === 'string' ? o.sport.toLowerCase() : '';
  if (sport && !/football|soccer|futebol|futbol/.test(sport)) return undefined;
  if (/american_football|futebol_americano/.test(sport)) return undefined;
  const start = typeof o.startDate === 'string' && ISO_ZONED.test(o.startDate.trim()) ? Date.parse(o.startDate.trim()) : NaN;
  let home = str(obj(o.homeTeam)?.name, 60), away = str(obj(o.awayTeam)?.name, 60);
  let women = false;
  if (!home || !away) {
    const s = str(o.name, 140);
    const sides = s ? splitGame(s) : undefined;
    if (!sides) return undefined;
    ({ home, away, women } = sides);
  }
  const organizer = o.organizer;
  const competition = str(obj(organizer)?.name, 80) ?? str(organizer, 80);
  const actions = Array.isArray(o.potentialAction) ? o.potentialAction.slice(0, 4) : [o.potentialAction];
  const names = actions.flatMap((a) => targets(obj(a)?.target));
  const free = o.isAccessibleForFree === true;
  return row('ondeda', start, competition, home, away, names, free, women);
}

/** Every SportsEvent under a JSON-LD node (ItemList → ListItem → item, @graph, arrays), at most MAX_ROWS. */
function walk(v: unknown, out: ListingRow[], depth = 0): void {
  if (depth > 6 || out.length >= MAX_ROWS) return;
  if (Array.isArray(v)) { for (const x of v.slice(0, MAX_ROWS)) walk(x, out, depth + 1); return; }
  const o = obj(v);
  if (!o) return;
  if (typeIs(o, 'SportsEvent')) { const r = sportsEvent(o); if (r) out.push(r); return; }
  if (Array.isArray(o['@graph'])) walk(o['@graph'], out, depth + 1);
  if (Array.isArray(o.itemListElement)) walk(o.itemListElement, out, depth + 1);
  if (typeIs(o, 'ListItem') && o.item) walk(o.item, out, depth + 1);
}

/** Onde Dá?'s games (every day the page lists), from its JSON-LD; nothing when the page carries none. */
export function parseOndeDa(html: string): ListingRow[] {
  if (typeof html !== 'string' || !html) return [];
  const out: ListingRow[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let json: unknown;
    try { json = JSON.parse(m[1]!.trim()); } catch { continue; }
    walk(json, out);
    if (out.length >= MAX_ROWS) break;
  }
  return out.sort((a, b) => a.kickoff - b.kickoff);
}

/** A page's games by its source (Trivela's of today only). */
export function parseListing(source: ListingSource, html: string, now: number): ListingRow[] {
  return source === 'trivela' ? parseTrivela(html, now) : parseOndeDa(html);
}

// ---------------------------------------------------------------- broadcasters and the viewer's channels

/**
 * A broadcaster's or a channel's name reduced for comparison: no duplicate markers ("²"), quality tokens or codecs (HD,
 * FHD, 4K, HEVC…), accents, case or spaces — "SPORT TV1" = "Sport TV 1 HD" = "[PT] SPORT TV 1 FHD" — with its numbers
 * apart, so that "ESPN" ≠ "ESPN 2", "SPORT TV1" ≠ "SPORT TV2" and "DAZN 1" ≠ "DAZN". A country the name writes ("PT |",
 * "(BR)", "ESPN Brasil", "ESPN US") is returned on its own. "SporTV" (Brazil) and "Sport TV" (Portugal) stay apart.
 */
export interface BroadcasterKey { key: string; country?: string }

/** Country words a channel's name may end with. */
const COUNTRY_WORDS: Readonly<Record<string, string>> = {
  br: 'BR', bra: 'BR', brasil: 'BR', brazil: 'BR', pt: 'PT', por: 'PT', portugal: 'PT', us: 'US', usa: 'US', uk: 'GB', gb: 'GB',
  es: 'ES', esp: 'ES', espana: 'ES', mx: 'MX', ar: 'AR', fr: 'FR', it: 'IT', de: 'DE',
};
const keyCache = new Map<string, BroadcasterKey | null>();

export function broadcasterKey(name: string): BroadcasterKey | undefined {
  const cached = keyCache.get(name);
  if (cached !== undefined) return cached ?? undefined;
  let country: string | undefined;
  // Superscript copies ("²") go before the Unicode folding would turn them into digits.
  let s = stripDuplicateMarkers(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim();
  const prefix = splitCountryPrefix(s);
  if (prefix) { country = prefix.country; s = prefix.rest; }
  s = s.replace(/[([]\s*([A-Za-z]{2,3})\s*[)\]]/g, (m, c: string) => { const code = countryCode(c); if (!code) return m; country ??= code; return ' '; });
  s = stripQualityTokens(s).toLowerCase().replace(/\+/g, ' plus ').replace(/&/g, ' and ')
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
  const words = s.split(/[^a-z0-9]+/).filter(Boolean);
  while (words.length > 1 && COUNTRY_WORDS[words[words.length - 1]!]) { const c = COUNTRY_WORDS[words.pop()!]!; country ??= c; }
  const letters = words.filter((w) => !/^\d+$/.test(w)).join('');
  const numbers = words.filter((w) => /^\d+$/.test(w)).map((n) => String(Number(n))).join('-');
  const out: BroadcasterKey | undefined = letters ? { key: `${letters}|${numbers}`, ...(country ? { country } : {}) } : undefined;
  if (keyCache.size > 50_000) keyCache.clear();
  keyCache.set(name, out ?? null);
  return out;
}

/** What the index needs of a channel. */
export interface BroadcastChannel { key: string; name: string; country?: string }
export interface BroadcasterIndex<T extends BroadcastChannel = BroadcastChannel> {
  /** Channels by broadcasterKey().key, each with its country (the name's own, else the list's: group, prefix…). */
  byKey: Map<string, { channel: T; country?: string }[]>;
}

export function buildBroadcasterIndex<T extends BroadcastChannel>(channels: Iterable<T>): BroadcasterIndex<T> {
  const byKey = new Map<string, { channel: T; country?: string }[]>();
  for (const c of channels) addToBroadcasterIndex(byKey, c);
  return { byKey };
}
/** Adds one channel (the hub adds them while it walks the list). */
export function addToBroadcasterIndex<T extends BroadcastChannel>(byKey: Map<string, { channel: T; country?: string }[]>, c: T): void {
  const k = broadcasterKey(c.name);
  if (!k) return;
  const entry = { channel: c, country: k.country ?? c.country };
  const l = byKey.get(k.key);
  if (l) l.push(entry); else byKey.set(k.key, [entry]);
}

/**
 * The viewer's channels for one broadcaster of a listing whose channels are `country`'s (Trivela: BR, Onde Dá?: PT):
 * the same name and number; among them the ones of that country when the list tells countries apart ("ESPN" from
 * Trivela is "ESPN BR", not "ESPN US"), else those of no known country — never another country's channel of that
 * name. Every quality version is returned (the hub shows one per channel). Empty: the viewer has no such channel.
 */
export function broadcasterChannels<T extends BroadcastChannel>(index: BroadcasterIndex<T>, broadcaster: string, country: string): T[] {
  const k = broadcasterKey(broadcaster);
  const cands = k ? index.byKey.get(k.key) : undefined;
  if (!k || !cands?.length) return [];
  const want = k.country ?? country;
  const same = cands.filter((c) => c.country === want);
  return (same.length ? same : cands.filter((c) => !c.country)).map((c) => c.channel);
}

// ---------------------------------------------------------------- one game from both listings

/** One game as the listings give it (both sources merged when they list the same game). */
export interface ListingGame {
  kickoff: number;
  competition?: string;
  home: string;
  away: string;
  women?: boolean;
  free?: boolean;
  /** Every broadcaster with the listing that named it (its channels are looked for in that listing's country). */
  broadcasters: { name: string; source: ListingSource }[];
  sources: ListingSource[];
}

const team = (name: string): FdTeam => ({ id: 0, name });
/** The same two sides, in either order: one the same team, the other the same or a shorter / longer spelling of it. */
function sameSides(a: Pick<ListingGame, 'home' | 'away'>, b: Pick<ListingGame, 'home' | 'away'>, sameTeam?: (name: string, t: FdTeam) => boolean): boolean {
  const ok = (x: number, y: number) => x > 0 && y > 0 && (x === 2 || y === 2);
  return ok(fdSideAgreement(a.home, team(b.home), sameTeam), fdSideAgreement(a.away, team(b.away), sameTeam))
    || ok(fdSideAgreement(a.home, team(b.away), sameTeam), fdSideAgreement(a.away, team(b.home), sameTeam));
}
/** Two listings' kick-offs of one game may differ this much (one rounds, one is late to update). */
export const LISTING_SAME_GAME = 30 * MINUTE;

/** The rows of both listings as games: the same game from both (same sides, kick-offs within 30 min) becomes one. */
export function mergeListingRows(rows: readonly ListingRow[], sameTeam?: (name: string, t: FdTeam) => boolean): ListingGame[] {
  const games: ListingGame[] = [];
  for (const r of [...rows].sort((a, b) => a.kickoff - b.kickoff)) {
    const g = games.find((x) => Math.abs(x.kickoff - r.kickoff) <= LISTING_SAME_GAME && !!x.women === !!r.women && sameSides(x, r, sameTeam));
    if (!g) {
      games.push({
        kickoff: r.kickoff, ...(r.competition ? { competition: r.competition } : {}), home: r.home, away: r.away,
        ...(r.women ? { women: true } : {}), ...(r.free ? { free: true } : {}),
        broadcasters: r.broadcasters.map((name) => ({ name, source: r.source })), sources: [r.source],
      });
      continue;
    }
    if (!g.sources.includes(r.source)) g.sources.push(r.source);
    g.competition ??= r.competition;
    if (r.free) g.free = true;
    for (const name of r.broadcasters) if (!g.broadcasters.some((b) => b.source === r.source && b.name.toLowerCase() === name.toLowerCase())) g.broadcasters.push({ name, source: r.source });
  }
  return games;
}

// ---------------------------------------------------------------- a listing's game and the guide's events

/** A listing's kick-off may be this long before the guide's start (the guide is late or rounds)… */
export const LISTING_BEFORE = 45 * MINUTE;
/** …or this long after it (the airing starts with the build-up). */
export const LISTING_AFTER = 3 * HOUR;

type Kind = 'first' | 'women' | 'youth';
const YOUTH = /\b(?:sub-?\d{2}|u-?\d{2}|juniores|juvenil|youth|reservas|reserves|primavera|next gen)\b/i;
const WOMEN_MARKS = /\s*(?:\((?:f|fem|feminino|feminina)\)|\b(?:women'?s?|woman|ladies|feminin[oa]s?|femenin[oa]s?|frauen|femminile)\b)\s*/gi;
const YOUTH_MARKS = /\s*\b(?:sub-?\d{2}|u-?\d{2}|juniores|juvenil|youth)\b\s*/gi;
const kindOf = (texts: readonly string[], women?: boolean): Kind => {
  const all = texts.join(' ');
  if (women || WOMEN_WORDS.test(all) || /\((?:f|fem)\)/i.test(all)) return 'women';
  return YOUTH.test(all) ? 'youth' : 'first';
};
/** A side without its women's / youth marker, to compare games of the same kind ("Benfica Women" = "Benfica Feminino"). */
const bare = (name: string, kind: Kind): string => (kind === 'first' ? name : name.replace(kind === 'women' ? WOMEN_MARKS : YOUTH_MARKS, ' ').replace(/\s+/g, ' ').trim() || name);

/** The listings' games ready to match: by kind, in kick-off order, as fixtures (`id`: the game's index). */
export interface ListingFixtures { first: FdMatch[]; women: FdMatch[]; youth: FdMatch[] }
export function listingFixtures(games: readonly ListingGame[]): ListingFixtures {
  const out: ListingFixtures = { first: [], women: [], youth: [] };
  games.forEach((g, id) => {
    const kind = kindOf([g.home, g.away, g.competition ?? ''], g.women);
    out[kind].push({
      id, kickoff: g.kickoff, status: 'TIMED', state: 'scheduled', competition: { code: '', name: g.competition ?? '' },
      home: team(bare(g.home, kind)), away: team(bare(g.away, kind)),
    });
  });
  for (const l of [out.first, out.women, out.youth]) l.sort((a, b) => a.kickoff - b.kickoff || a.id - b.id);
  return out;
}

/**
 * The listing game a guide's event is, by core findFdMatch's rules: a football event (or one whose sport nobody named:
 * the listing says it is football), never a replay; both teams agree (the bundled crest index's identity too, via
 * `sameTeam`); the listing's kick-off from 45 min before to 3 h after the guide's start; one candidate only. A women's
 * or youth game only ever matches one of its own kind. The game's index, or undefined.
 */
export function findListingGame(e: FdEventLike & { guessedSport?: boolean }, fixtures: ListingFixtures,
  sameTeam?: (name: string, t: FdTeam) => boolean): number | undefined {
  if (e.replay || e.participants.length !== 2) return undefined;
  const football = e.sport === 'football' && e.discipline === 'football';
  if (!football && !(e.guessedSport && e.sport === 'other')) return undefined;
  const kind: Kind = isNotFirstTeam(e) ? kindOf([...e.participants, e.competition ?? '', e.rawTitle ?? '']) : 'first';
  const view: FdEventLike = { ...e, sport: 'football', discipline: 'football', participants: e.participants.map((p) => bare(p, kind)) };
  const found = findFdMatch(view, fixtures[kind], { sameTeam: kind === 'first' ? sameTeam : undefined, before: LISTING_BEFORE, after: LISTING_AFTER, anyTeam: kind !== 'first' });
  return found?.match.id;
}

/** The games' matching keys (core teamNameKey of both sides, sorted), as the hub keys a match. */
export const listingSideKeys = (g: Pick<ListingGame, 'home' | 'away'>): [string, string] => [teamNameKey(g.home), teamNameKey(g.away)].sort() as [string, string];
