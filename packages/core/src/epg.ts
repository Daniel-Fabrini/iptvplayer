import type { Programme } from './types';

/** Time-zone names XMLTV allows instead of a numeric offset (minutes east of UTC). */
const TZ_NAMES: Record<string, number> = {
  UTC: 0, GMT: 0, UT: 0, WET: 0, WEST: 60, BST: 60, IST: 60, CET: 60, CEST: 120, MET: 60, MEST: 120, EET: 120, EEST: 180, MSK: 180,
  EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420, AEST: 600, AEDT: 660, JST: 540,
};

/**
 * Parses an XMLTV timestamp such as "20261202193000 +0100" into epoch ms.
 * Accepts numeric offsets ("+0100", and the non-standard "+01:00" / "+01"), "Z" and common zone
 * names ("BST"); no zone means UTC. Daylight saving is carried by the offset of each timestamp, so a
 * guide that switches from +0000 to +0100 at a DST change is parsed correctly.
 */
export function parseXmltvTime(value: string): number {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{2}:?\d{2}|[+-]\d{2}|Z|[A-Za-z]{2,5})?$/);
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi, s = '00', tz] = m;
  let ms = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s);
  if (tz && /^[A-Za-z]+$/.test(tz) && tz !== 'Z') {
    const offset = TZ_NAMES[tz.toUpperCase()];
    if (offset === undefined) return Number.NaN;
    ms -= offset * 60_000;
  } else if (tz && tz !== 'Z') {
    const sign = tz[0] === '-' ? -1 : 1;
    const digits = tz.slice(1).replace(':', '');
    const offset = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4) || '0'));
    ms -= offset * 60_000;
  }
  return ms;
}

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

const tag = (body: string, name: string) => {
  const m = body.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]!) : undefined;
};

/**
 * The programme's category. A guide may give several (`<category>Esportes</category><category>Vôlei</category>`): on a
 * sports listing all of them are kept ("Esportes / Vôlei", at most three), so the sport is not lost behind "Sports";
 * any other listing keeps its first one (the stored guide does not grow).
 */
const categories = (body: string): string | undefined => {
  const first = tag(body, 'category');
  if (first === undefined || body.indexOf('<category', body.indexOf('</category>')) < 0) return first;
  const all = [...body.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/g)].map((m) => decode(m[1]!).trim()).filter(Boolean);
  if (!all.some((c) => isSportsCategory(c))) return first;
  return [...new Set(all)].slice(0, 3).join(' / ');
};

const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

export interface XmltvParseOptions {
  /** Keep only programmes that end after this time (epoch ms). */
  from?: number;
  /** Keep only programmes that start before this time (epoch ms). */
  to?: number;
  /** Keep only these channel ids. */
  channels?: ReadonlySet<string>;
}

/** Incremental XMLTV programme collector (shared by the sync and the chunked async parser). */
class ProgrammeCollector {
  readonly out: Programme[] = [];
  /** `stop` is optional in XMLTV: such programmes end when the channel's next programme starts. */
  private readonly openEnded = new Map<string, Programme[]>();
  private readonly starts = new Map<string, number[]>();

  constructor(private readonly opts: XmltvParseOptions) {}

  add(attrs: string, body: string): void {
    const opts = this.opts;
    const rawChannel = attr(attrs, 'channel');
    if (!rawChannel) return;
    const channelId = decode(rawChannel);
    if (opts.channels && !opts.channels.has(channelId)) return;
    const start = parseXmltvTime(attr(attrs, 'start') ?? '');
    if (Number.isNaN(start)) return;
    // Every start (even of a programme we skip) can mark the end of an open-ended predecessor.
    let list = this.starts.get(channelId);
    if (!list) this.starts.set(channelId, (list = []));
    list.push(start);
    const rawStop = attr(attrs, 'stop');
    const stop = rawStop === undefined ? Number.NaN : parseXmltvTime(rawStop);
    if (rawStop !== undefined && (Number.isNaN(stop) || stop <= start)) return; // invalid or zero-length
    const title = tag(body, 'title');
    if (!title) return;
    const p: Programme = { channelId, title, description: tag(body, 'desc'), category: categories(body), start, stop };
    const subtitle = tag(body, 'sub-title');
    if (subtitle) p.subtitle = subtitle;
    const episode = episodeLabel(body);
    if (episode) p.episode = episode;
    // Image and live / replay flags: only for sports-like programmes (cheap: most listings have none of the tags).
    if ((body.includes('<icon') || body.includes('<live') || body.includes('<previously-shown')) && keepsProgrammeExtras(p.category, title)) {
      const icon = body.match(/<icon\b[^>]*\bsrc="([^"]{1,600})"/)?.[1];
      if (icon && /^https?:\/\//i.test(decode(icon))) p.icon = decode(icon);
      if (/<live\s*\/?>/.test(body)) p.live = true;
      if (/<previously-shown\b/.test(body)) p.rerun = true;
    }
    if (Number.isNaN(stop)) {
      let pending = this.openEnded.get(channelId);
      if (!pending) this.openEnded.set(channelId, (pending = []));
      pending.push(p);
    } else if (inWindow(p, opts)) this.out.push(p);
  }

  finish(): Programme[] {
    for (const [channelId, pending] of this.openEnded) {
      const sorted = [...new Set(this.starts.get(channelId))].sort((a, b) => a - b);
      for (const p of pending) {
        // First start strictly after this one (binary search).
        let lo = 0, hi = sorted.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]! <= p.start) lo = mid + 1; else hi = mid; }
        const next = sorted[lo];
        if (next === undefined) continue; // last programme of the channel with no stop: unknown end, skipped
        p.stop = next;
        if (inWindow(p, this.opts)) this.out.push(p);
      }
    }
    this.openEnded.clear();
    return this.out;
  }
}

const PROGRAMME_RE = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;

const foldCategory = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/**
 * Sports in a guide's programme category, as providers write it in English, Portuguese and Spanish (and a few common
 * sport names): "Sports", "Sport", "Sports event", "Desporto", "Deportes", "Esportes", "Futebol", "Football/Soccer",
 * "Motorsport", "MMA"… Programme categories come from the provider's own guide (XMLTV `<category>`).
 */
const SPORTS_CATEGORY = /(?:^|[^a-z])(?:sports?|sporting events?|desportos?|desportivo|deportes?|deportivos?|esportes?|esportivos?|futebol|football|soccer|futbol|calcio|fussball|futsal|motor ?sports?|automobilismo|automovilismo|motociclismo|formula ?1|f1|motogp|mma|ufc|lutas?|artes marciais|artes marciales|boxe|boxing|boxeo|wrestling|tenis|tennis|basquetebol|basquete|basketball|baloncesto|andebol|handebol|handball|balonmano|voleibol|volei|voley|volleyball|ciclismo|cycling|rugby|golfe?|atletismo|athletics|natacao|swimming|hockey|hoquei|nfl|nba|nhl|mlb|beisebol|baseball|cricket|snooker|darts|padel|e-?sports?)(?=$|[^a-z])/;
const categoryCache = new Map<string, boolean>();

/** True when a programme category names sports (see SPORTS_CATEGORY). Cached per distinct category string. */
export function isSportsCategory(category: string | undefined): boolean {
  if (!category) return false;
  let hit = categoryCache.get(category);
  if (hit === undefined) {
    hit = SPORTS_CATEGORY.test(foldCategory(category));
    if (categoryCache.size < 5000) categoryCache.set(category, hit);
  }
  return hit;
}

/** A title shaped like a sports event: "A vs B", "A x B", a Grand Prix, a UFC card. */
const EVENT_LIKE_TITLE = /\s(?:vs\.?|v\.?|x|×)\s|gran[d]?e? pr[eé]mio|grand prix|gran premio|\bufc\b|fight night/i;

/**
 * Whether a programme keeps its image and live / replay flags (`icon`, `live`, `rerun`): a sports category or an
 * event-like title. Everything else drops them, so a guide with an image on every listing stays small.
 */
export function keepsProgrammeExtras(category: string | undefined, title: string): boolean {
  return isSportsCategory(category) || EVENT_LIKE_TITLE.test(title);
}

/** "S1 E2" from `<episode-num system="onscreen">` or `xmltv_ns` ("0.1." → S1 E2). */
function episodeLabel(body: string): string | undefined {
  const onscreen = body.match(/<episode-num\b[^>]*system="onscreen"[^>]*>([\s\S]*?)<\/episode-num>/)?.[1];
  if (onscreen) return decode(onscreen).slice(0, 40) || undefined;
  const ns = body.match(/<episode-num\b[^>]*system="xmltv_ns"[^>]*>([\s\S]*?)<\/episode-num>/)?.[1];
  if (!ns) return undefined;
  const [season, episode] = ns.split('.').map((x) => Number.parseInt(x.split('/')[0]!.trim(), 10));
  const parts = [Number.isFinite(season) ? `S${season! + 1}` : '', Number.isFinite(episode) ? `E${episode! + 1}` : ''].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

/**
 * Dependency-free XMLTV <programme> parser. Windowing options keep memory bounded for
 * multi-day guides. Large guides should be parsed off the main thread (Web Worker), or with
 * parseXmltvChunked, which yields to the event loop.
 */
export function parseXmltv(xml: string, opts: XmltvParseOptions = {}): Programme[] {
  const c = new ProgrammeCollector(opts);
  for (const m of xml.matchAll(PROGRAMME_RE)) c.add(m[1]!, m[2]!);
  return c.finish();
}

/**
 * Same result as parseXmltv, but awaits `yieldFn` every `chunk` programmes so a main-thread
 * fallback never freezes the UI for long. Aborting `signal` stops the parse with an AbortError.
 */
export async function parseXmltvChunked(
  xml: string, opts: XmltvParseOptions = {},
  { chunk = 2000, yieldFn = () => new Promise<void>((r) => setTimeout(r, 0)), signal }: { chunk?: number; yieldFn?: () => Promise<void>; signal?: AbortSignal } = {},
): Promise<Programme[]> {
  const c = new ProgrammeCollector(opts);
  let n = 0;
  for (const m of xml.matchAll(PROGRAMME_RE)) {
    c.add(m[1]!, m[2]!);
    if (++n % chunk === 0) {
      await yieldFn();
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    }
  }
  return c.finish();
}

const inWindow = (p: Programme, { from, to }: XmltvParseOptions) => (from === undefined || p.stop > from) && (to === undefined || p.start < to);

export interface XmltvChannel {
  id: string;
  names: string[];
  icon?: string;
}

/** Parses XMLTV <channel> declarations (id, display names, icon). */
export function parseXmltvChannels(xml: string): XmltvChannel[] {
  const out: XmltvChannel[] = [];
  for (const m of xml.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
    const id = attr(m[1]!, 'id');
    if (!id) continue;
    const names = [...m[2]!.matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g)].map((n) => decode(n[1]!)).filter(Boolean);
    const icon = m[2]!.match(/<icon\b[^>]*\bsrc="([^"]*)"/)?.[1];
    out.push({ id: decode(id), names, icon: icon ? decode(icon) : undefined });
  }
  return out;
}

/** Header attributes of the <tv> root (e.g. generator-info-name). */
export function isXmltv(text: string): boolean {
  return /<tv[\s>]/.test(text.slice(0, 4096));
}

const QUALITY_TAGS = /\b(?:fhd|uhd|hd|sd|hq|lq|4k|8k|hevc|h\.?265|h\.?264|2160p?|1080[pi]?|720p?|576[pi]?|50fps|60fps|backup|alt|raw|vip|multi(?:audio)?)\b/g;

const SUPERSCRIPTS = /[\u00b9\u00b2\u00b3\u2070-\u209f]/g;

/**
 * Normalises a channel name for EPG matching. Channel numbers stay significant ("SKY 10" ≠ "SKY 1");
 * quality tags (HD/FHD/SD/4K…) and superscript markers (²) do not:
 * "PT: RTP 1 HD" → "rtp1", "Canal+ Sport (FR)" → "canalplussport".
 */
export function normalizeChannelName(name: string): string {
  return name
    .replace(SUPERSCRIPTS, '') // "ESPN FHD²": provider variant markers, not channel numbers
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^\s*[[(|]?\s*[a-z]{2,3}\s*(?:[\])|:▎•]|\s[-–])\s*/, '') // "PT:", "[UK]", "|FR|", "PT - "
    .replace(/[([]([a-z]{2,3})[)\]]\s*$/, '')            // "(FR)" / "[PT]" suffix
    .replace(/\+/g, 'plus').replace(/&/g, 'and')
    .replace(QUALITY_TAGS, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Guide channel id without its country/domain suffix: "RTP1.pt" → "rtp1", "bbc.one.uk" → "bbcone". */
export function guideIdAlias(id: string): string {
  return normalizeChannelName(id.replace(/@.*$/, '').replace(/\.[a-z]{2,3}$/i, ''));
}

export interface EpgMatchCandidate {
  epgId?: string;
  name: string;
  /** Other names for the same channel (e.g. M3U `tvg-name`). */
  aliases?: readonly string[];
}

/**
 * Builds a resolver that maps a playlist channel to an XMLTV channel id, in order:
 * 1. exact tvg-id (case-insensitive);
 * 2. normalised name or alias against every guide display-name (country prefixes like "PT:",
 *    quality suffixes "HD/FHD/4K", punctuation, case and accents are ignored);
 * 3. guide ids without their domain ("RTP1.pt" ≈ "RTP 1").
 */
export function createEpgMatcher(channels: readonly XmltvChannel[]): (c: EpgMatchCandidate) => string | undefined {
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  const byIdAlias = new Map<string, string>();
  for (const c of channels) {
    byId.set(c.id.toLowerCase(), c.id);
    for (const n of c.names) {
      const key = normalizeChannelName(n);
      if (key && !byName.has(key)) byName.set(key, c.id);
    }
    const alias = guideIdAlias(c.id);
    if (alias && !byIdAlias.has(alias)) byIdAlias.set(alias, c.id);
  }
  return ({ epgId, name, aliases = [] }) => {
    if (epgId) {
      const hit = byId.get(epgId.toLowerCase());
      if (hit) return hit;
    }
    const keys = [name, ...aliases].map(normalizeChannelName).filter(Boolean);
    for (const k of keys) { const hit = byName.get(k); if (hit) return hit; }
    if (epgId) { const hit = byIdAlias.get(guideIdAlias(epgId)); if (hit) return hit; }
    for (const k of keys) { const hit = byIdAlias.get(k); if (hit) return hit; }
    return undefined;
  };
}

/** Splits a normalised name into family base and trailing channel number: "cinesky10" → ["cinesky", "10"]. */
function familyOf(key: string): { base: string; num?: string } {
  const m = /^(.*?[a-z])(\d+)$/.exec(key);
  return m ? { base: m[1]!, num: String(Number(m[2])) } : { base: key };
}

/** The number right after `base` at the start of `s` ("espn" in "espn2brasil" → "2"), without leading zeros; else undefined. */
function numberAfter(base: string, s: string): string | undefined {
  if (!base || !s.startsWith(base)) return undefined;
  const m = /^(\d+)/.exec(s.slice(base.length));
  return m ? String(Number(m[1])) : undefined;
}

/** True when a guide/provider id carries this channel number as its own token: "CineSky10.br" / "cine.sky.10" for 10. */
function idEncodesNumber(id: string, num: string): boolean {
  const alias = guideIdAlias(id);
  const m = /(\d+)$/.exec(alias);
  return !!m && String(Number(m[1])) === num;
}

/**
 * Matches a whole playlist against a guide (see createEpgMatcher) and drops mappings that are
 * likely wrong. Providers often give every channel of a numbered family ("Cine SKY 10…14",
 * "PPV 1…20") the same EPG id; showing that id's programme on all of them is misleading. When
 * channels whose names differ only by their number resolve to the same guide id, each keeps it only
 * if the id encodes its number or a guide display-name equals its name; otherwise the channel
 * first tries its own name in the guide (a per-number guide channel) and else gets '' (no guide).
 * Channels with no number ("Cine SKY") keep the mapping. Returns, per channel, the guide id, ''
 * (explicitly no guide: an ambiguous provider id must not be kept) or null (no match).
 */
export function matchEpgChannels(
  channels: readonly XmltvChannel[], wanted: readonly EpgMatchCandidate[],
  /** Keep the raw provider id for unmatched channels (guides without <channel> declarations). */
  opts: { fallbackToEpgId?: boolean } = {},
): (string | null)[] {
  const match = createEpgMatcher(channels);
  const namesOf = new Map<string, Set<string>>();
  const byName = new Map<string, string>();
  for (const c of channels) {
    const set = new Set(c.names.map(normalizeChannelName).filter(Boolean));
    set.add(guideIdAlias(c.id));
    namesOf.set(c.id, set);
    for (const k of set) if (!byName.has(k)) byName.set(k, c.id);
  }
  const out: (string | null)[] = wanted.map((w) => match(w) ?? (opts.fallbackToEpgId && w.epgId ? w.epgId : null));
  const groups = new Map<string, number[]>();
  out.forEach((id, i) => {
    if (!id) return;
    const k = id.toLowerCase();
    const g = groups.get(k);
    if (g) g.push(i); else groups.set(k, [i]);
  });
  for (const [, idx] of groups) {
    if (idx.length < 2) continue;
    const fams = idx.map((i) => ({ i, key: normalizeChannelName(wanted[i]!.name), ...familyOf(normalizeChannelName(wanted[i]!.name)) }));
    for (const f of fams) {
      if (!f.num) continue;
      // Siblings: same family base, a different number (or no number).
      const clash = fams.some((o) => o !== f && o.base === f.base && o.num !== f.num);
      if (!clash) continue;
      const id = out[f.i]!;
      const names = namesOf.get(id);
      const provider = wanted[f.i]!.epgId;
      if (names?.has(f.key) || idEncodesNumber(id, f.num) || (provider && idEncodesNumber(provider, f.num))) continue;
      // The number right after the family name ("ESPN2Brasil.br" for ESPN 2) is this channel's too.
      if ([...(names ?? [guideIdAlias(id)])].some((s) => numberAfter(f.base, s) === f.num)) continue;
      const own = byName.get(f.key);
      out[f.i] = own && own.toLowerCase() !== id.toLowerCase() ? own : '';
    }
  }
  // A guide channel that names another number of the same family than the channel's own name ("ESPN FHD²" given
  // ESPN 2's id — "ESPN2.br", "ESPN.2.br", "ESPN2Brasil.br" —, "ESPN 4" given ESPN 2's): the channel takes the guide
  // channel of its own name when there is one; else, when the playlist has the channel that number belongs to, no guide
  // (never another channel's programmes). Device test: ESPN showed ESPN 2's programmes ("Pop-Tarts Bowl" on both).
  const families = wanted.map((w) => familyOf(normalizeChannelName(w.name)));
  out.forEach((id, i) => {
    if (!id) return;
    const fam = families[i]!;
    const key = normalizeChannelName(wanted[i]!.name);
    const names = namesOf.get(id) ?? new Set([guideIdAlias(id)]);
    if (names.has(key)) return; // the guide itself calls this channel by the playlist's name
    const nums = [...names].map((s) => numberAfter(fam.base, s)).filter((n): n is string => !!n);
    if (!nums.length || nums.some((n) => n === fam.num)) return; // no number, or this channel's own number
    const own = byName.get(key);
    if (own && own.toLowerCase() !== id.toLowerCase()) { out[i] = own; return; }
    if (families.some((f) => f.base === fam.base && f.num !== undefined && nums.includes(f.num))) out[i] = '';
  });
  return out;
}

/**
 * Guides that copy a sibling's schedule. Providers sometimes fill a channel's guide with another number of the same
 * family: device test, the guide id "ESPN" carried exactly the programmes of "ESPN 2" (the same titles at the same
 * times), so ESPN showed ESPN 2's games. When two guide ids used by channels of one family with different numbers
 * ("ESPN" / "ESPN 2") have the same next programmes, the id that names its channel's number ("ESPN 2" for ESPN 2) keeps
 * them, and the channels on the other id get no guide (never another channel's programmes). Nothing changes when
 * neither or both ids name their numbers, or when fewer than three programmes are known.
 */
export function dropCopiedGuides(
  matched: readonly (string | null)[], wanted: readonly EpgMatchCandidate[], programmes: readonly Programme[],
  channels: readonly XmltvChannel[], now: number,
): (string | null)[] {
  const out = [...matched];
  const used = new Set(out.filter((x): x is string => !!x));
  if (used.size < 2) return out;
  const upcoming = new Map<string, Programme[]>();
  for (const p of programmes) {
    if (!used.has(p.channelId) || p.stop <= now) continue;
    const l = upcoming.get(p.channelId);
    if (l) l.push(p); else upcoming.set(p.channelId, [p]);
  }
  const fingerprint = new Map<string, string>();
  for (const [id, l] of upcoming) {
    l.sort((a, b) => a.start - b.start);
    // A guide listing each programme once per stream that shares the id (Xtream panels): one per start time.
    for (let k = l.length - 1; k > 0; k--) if (l[k]!.start === l[k - 1]!.start) l.splice(k, 1);
    if (l.length < 3) continue;
    // The programme on now and the next two: three identical titles at identical times are no coincidence, and later
    // programmes may differ (a guide filled only for the next hours from its sibling).
    fingerprint.set(id, l.slice(0, 3).map((p) => `${p.start}|${p.title.trim().replace(/\s+/g, ' ').toLowerCase()}`).join('\n'));
  }
  const namesOf = new Map<string, string[]>();
  for (const c of channels) {
    const l = namesOf.get(c.id) ?? [guideIdAlias(c.id)];
    for (const n of c.names) { const k = normalizeChannelName(n); if (k) l.push(k); }
    namesOf.set(c.id, l);
  }
  // Per family: the guide ids its channels use, with their channels' numbers.
  const families = new Map<string, Map<string, { nums: Set<string | undefined>; idx: number[] }>>();
  const families0: (string | undefined)[] = [];
  out.forEach((id, i) => {
    if (!id || !fingerprint.has(id)) return;
    const fam = familyOf(normalizeChannelName(wanted[i]!.name));
    families0[i] = fam.num;
    let ids = families.get(fam.base);
    if (!ids) families.set(fam.base, (ids = new Map()));
    const e = ids.get(id) ?? { nums: new Set<string | undefined>(), idx: [] };
    e.nums.add(fam.num); e.idx.push(i); ids.set(id, e);
  });
  for (const [base, ids] of families) {
    if (ids.size < 2) continue;
    const names = (id: string) => namesOf.get(id) ?? [guideIdAlias(id)];
    const namesOwn = (id: string, e: { nums: Set<string | undefined> }) => names(id).some((s) => { const n = numberAfter(base, s); return !!n && e.nums.has(n); });
    const byPrint = new Map<string, string[]>();
    for (const id of ids.keys()) { const f = fingerprint.get(id)!; const l = byPrint.get(f); if (l) l.push(id); else byPrint.set(f, [id]); }
    for (const same of byPrint.values()) {
      if (same.length < 2) continue;
      const nums = new Set(same.flatMap((id) => [...ids.get(id)!.nums]));
      if (nums.size < 2) continue; // one channel number: versions of one channel, not a copy
      // The owner: an id used only by channels of one number, which the id names ("ESPN 2" for ESPN 2's versions).
      // Providers also put a stray stream of that number on the copied id ("ESPN 2 SD" on "ESPN"): that one keeps the
      // (right) schedule; the channels of any other number on these ids get no guide.
      const ownerNums = new Set<string>();
      for (const id of same) {
        const e = ids.get(id)!;
        if (e.nums.size !== 1) continue;
        const [n] = [...e.nums];
        if (n !== undefined && namesOwn(id, e)) ownerNums.add(n);
      }
      if (ownerNums.size !== 1) continue;
      const [owner] = [...ownerNums];
      for (const id of same) for (const i of ids.get(id)!.idx) if (families0[i] !== owner) out[i] = '';
    }
  }
  return out;
}

export interface NowNext {
  now?: Programme;
  next?: Programme;
  /** 0..1 progress through the current programme. */
  progress: number;
}

const progressOf = (p: Programme | undefined, at: number) =>
  p ? Math.min(1, Math.max(0, (at - p.start) / (p.stop - p.start))) : 0;

/**
 * Finds the current and next programme for a channel. `programmes` need not be sorted.
 * O(n) per call — for lists or UIs use EpgIndex instead.
 */
export function nowNext(programmes: readonly Programme[], channelId: string, at: number = Date.now()): NowNext {
  const list = programmes.filter((p) => p.channelId === channelId).sort((a, b) => a.start - b.start);
  const idx = list.findIndex((p) => p.start <= at && at < p.stop);
  const now = idx >= 0 ? list[idx] : undefined;
  const next = idx >= 0 ? list[idx + 1] : list.find((p) => p.start > at);
  return { now, next, progress: progressOf(now, at) };
}

/**
 * A channel's programmes (sorted by start) with no overlaps: a programme that runs past the start of the next one ends
 * where the next one starts, and of several starting at the same time only the last listed is kept. Device test: the
 * guide had "NBB: Minas x Botafogo 23:00–01:30" and then "Olheiros Olímpicos 00:30–01:00"; the player showed the game
 * until 01:30 ("faltam 65 min" at 00:25) with the next programme starting before it ended.
 */
function withoutOverlaps(list: Programme[]): Programme[] {
  const out: Programme[] = [];
  for (let k = 0; k < list.length; k++) {
    const p = list[k]!;
    const next = list[k + 1];
    if (next && next.start === p.start) continue;
    out.push(next && next.start < p.stop ? { ...p, stop: next.start } : p);
  }
  return out;
}

/**
 * Programme guide indexed by channel, sorted by start time.
 * nowNext() is O(log n) per channel, so a 10k-channel list stays responsive.
 */
export class EpgIndex {
  private readonly byChannel = new Map<string, Programme[]>();
  readonly size: number;

  constructor(programmes: Iterable<Programme> = []) {
    let n = 0;
    for (const p of programmes) {
      const list = this.byChannel.get(p.channelId);
      if (list) list.push(p); else this.byChannel.set(p.channelId, [p]);
      n++;
    }
    for (const [id, list] of this.byChannel) {
      list.sort((a, b) => a.start - b.start);
      const clean = withoutOverlaps(list);
      n -= list.length - clean.length;
      this.byChannel.set(id, clean);
    }
    this.size = n;
  }

  static readonly EMPTY = new EpgIndex();

  get channelCount(): number {
    return this.byChannel.size;
  }

  has(channelId: string | undefined): boolean {
    return !!channelId && this.byChannel.has(channelId);
  }

  /** Index of the last programme starting at or before `at`, or -1. */
  private floor(list: Programme[], at: number): number {
    let lo = 0, hi = list.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.start <= at) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  nowNext(channelId: string | undefined, at: number = Date.now()): NowNext {
    const list = channelId ? this.byChannel.get(channelId) : undefined;
    if (!list) return { progress: 0 };
    const i = this.floor(list, at);
    const cur = i >= 0 && at < list[i]!.stop ? list[i] : undefined;
    const next = list[i + 1];
    return { now: cur, next, progress: progressOf(cur, at) };
  }

  /** Programmes overlapping [from, to), in order. */
  range(channelId: string | undefined, from: number, to: number): Programme[] {
    const list = channelId ? this.byChannel.get(channelId) : undefined;
    if (!list) return [];
    const i = Math.max(0, this.floor(list, from));
    const out: Programme[] = [];
    for (let k = i; k < list.length && list[k]!.start < to; k++) if (list[k]!.stop > from) out.push(list[k]!);
    return out;
  }

  /** Merges several indexes (one per source). */
  static merge(indexes: readonly EpgIndex[]): EpgIndex {
    if (indexes.length === 1) return indexes[0]!;
    return new EpgIndex(indexes.flatMap((x) => [...x.byChannel.values()].flat()));
  }

  /** All programmes (for persistence). */
  toArray(): Programme[] {
    return [...this.byChannel.values()].flat();
  }

  /** The programme airing on `channelId` at `at` (details: title, description, category, subtitle, episode). */
  programmeAt(channelId: string | undefined, at: number): Programme | undefined {
    const list = channelId ? this.byChannel.get(channelId) : undefined;
    if (!list) return undefined;
    const i = this.floor(list, at);
    return i >= 0 && at < list[i]!.stop ? list[i] : undefined;
  }

  /** Guide channel ids present in the index. */
  channelIds(): string[] {
    return [...this.byChannel.keys()];
  }

  /**
   * Programme search: title (or subtitle) contains `query`, ignoring case and accents.
   * `when`: 'now' (on air at `now`), 'upcoming' (starts after `now`), 'all' (default: not yet ended).
   * Restrict to `channelIds` (e.g. the visible channels' epgIds). Sorted by start time, then title.
   */
  search(query: string, { now = Date.now(), when = 'all', channelIds, limit = 100 }: ProgrammeSearchOptions = {}): Programme[] {
    const q = foldText(query);
    if (!q) return [];
    const out: Programme[] = [];
    const ids = channelIds ? [...new Set(channelIds)].filter(Boolean) : [...this.byChannel.keys()];
    for (const id of ids) {
      const list = this.byChannel.get(id);
      if (!list) continue;
      for (const p of list) {
        if (p.stop <= now) continue;
        if (when === 'now' && p.start > now) break;
        if (when === 'upcoming' && p.start <= now) continue;
        if (foldText(p.title).includes(q) || (p.subtitle && foldText(p.subtitle).includes(q))) out.push(p);
      }
    }
    return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title)).slice(0, limit);
  }
}

export interface ProgrammeSearchOptions {
  now?: number;
  when?: 'now' | 'upcoming' | 'all';
  channelIds?: readonly string[];
  limit?: number;
}

const foldText = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Shifts programme times by `minutes` (per-source manual correction for providers with wrong times). */
export function shiftProgrammes(programmes: readonly Programme[], minutes: number): Programme[] {
  if (!minutes) return programmes as Programme[];
  const d = minutes * 60_000;
  return programmes.map((p) => ({ ...p, start: p.start + d, stop: p.stop + d }));
}
