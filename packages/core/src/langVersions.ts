import type { LanguageVersion, MediaItem, MediaVersion } from './types';
import { titleYear } from './xtream';

/**
 * Language versions of films and series. Brazilian / Portuguese providers list one title several times, one file
 * per language version, each with a single audio track: "Filme (Dublado)", "Filme (Legendado)", "Filme [DUAL]",
 * "Filme - LEG", "Filme DUB", "Filme (Nacional)", "Filme [Dual Áudio]", "Filme 4K Dublado", or the same name in a
 * category called "Filmes Legendados" / "Dublados". These helpers read what the provider wrote (never guess), and
 * gather such entries into one title with its versions.
 *
 * Detection (`parseTitleVersion`, `categoryLanguage`, `detectLanguageVersion`):
 * - A tag is read from a bracketed group anywhere in the title ("(Dublado)", "[DUAL]", "(Leg.)", "(L)", "[PT-BR]",
 *   "(Dublado e Legendado)"), from a segment after a dash / bar at the end ("Filme - LEG", "Filme | Dual Áudio") or
 *   from the last words: the full words ("Dublado", "Legendada", "Dobrado", "Subtitulado", "Dual Áudio", "Áudio
 *   Original") in any case; the short codes LEG / DUB / DUAL / MULTI only in capitals ("Dual", a film, stays a title).
 *   "Original" and "Nacional" alone count only bracketed or after a dash ("Pecado Original" is a title).
 * - Quality words (4K, UHD, FHD, 1080p, HD, SD, HDR, HEVC…) are removed from the title too, and kept as the version's
 *   claimed quality: a quality is never a language version.
 * - Dub + subtitles in one title ("Dub/Leg", "Dublado e Legendado") is dual audio. A title without a tag takes the
 *   tag of its category ("Filmes Legendados"), when that category names exactly one.
 *
 * Identity (`versionTitleKey`, `collapseLanguageVersions`): entries are the same title when they come from the same
 * source, are the same kind, have the same normalised title (accents, case and punctuation ignored, the tags above
 * and a trailing year removed) and either the same TMDB id, or — without TMDB ids — the same year. Conservative on
 * purpose: a different year (a remake), a number ("Filme 2", "Filme II", "Parte 1") or a different TMDB id keep
 * titles apart; an entry whose year is unknown joins only entries whose year is unknown too.
 *
 * A group is formed only when its entries carry at least two different language tags, one of them said by the
 * provider (two untagged copies of a title, or two "Dublado" copies, are left as they are). Adult and non-adult
 * entries are never grouped together (the caller's `partition`).
 */

/** Plain ASCII: no accents to remove (most titles; skipping the Unicode work keeps a large catalogue cheap). */
const ASCII = /^[\x00-\x7f]*$/;
const fold = (s: string) => (ASCII.test(s) ? s.toLowerCase() : s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

interface Word { lang?: LanguageVersion; dubLang?: 'pt' | 'es'; quality?: string; /** Portuguese marker: a dub only alone ("[PT]"), else it qualifies subtitles. */ pt?: true }

const L = (lang: LanguageVersion, dubLang?: 'pt' | 'es'): Word => (dubLang ? { lang, dubLang } : { lang });
const Q = (quality?: string): Word => (quality ? { quality } : {});

/** Every word a tag group may hold (folded). */
const WORDS: Record<string, Word> = {
  // dubbed
  dublado: L('dub', 'pt'), dublada: L('dub', 'pt'), dublados: L('dub', 'pt'), dubladas: L('dub', 'pt'), dubl: L('dub', 'pt'),
  dobrado: L('dub', 'pt'), dobrada: L('dub', 'pt'), dobrados: L('dub', 'pt'), dobradas: L('dub', 'pt'),
  doblado: L('dub', 'es'), doblada: L('dub', 'es'), doblados: L('dub', 'es'), dobladas: L('dub', 'es'),
  dub: L('dub'), dubbed: L('dub'),
  ptbr: { pt: true }, ptpt: { pt: true }, pt: { pt: true }, br: { pt: true }, portugues: { pt: true },
  // subtitled
  legendado: L('sub'), legendada: L('sub'), legendados: L('sub'), legendadas: L('sub'), leg: L('sub'), legend: L('sub'), legendas: L('sub'),
  subtitulado: L('sub'), subtitulada: L('sub'), subtitulados: L('sub'), subtituladas: L('sub'), subtitled: L('sub'), subbed: L('sub'),
  sub: L('sub'), subs: L('sub'), vose: L('sub'), vos: L('sub'), vost: L('sub'),
  // dual / multi audio
  dual: L('dual'), dualaudio: L('dual'), multi: L('dual'), multiaudio: L('dual'),
  // original audio
  original: L('original'), audiooriginal: L('original'), vo: L('original'),
  // national production
  nacional: L('national'), nacionais: L('national'), nac: L('national'),
  // claimed quality (resolution kept as a label; codecs / release kinds only removed)
  uhd: Q('4K'), '4k': Q('4K'), '2160p': Q('4K'), '8k': Q('8K'), '4320p': Q('8K'),
  fhd: Q('FHD'), '1080p': Q('FHD'), '1080': Q('FHD'), hd: Q('HD'), '720p': Q('HD'), '720': Q('HD'),
  sd: Q('SD'), '480p': Q('SD'), '576p': Q('SD'),
  hdr: Q(), hdr10: Q(), dv: Q(), hevc: Q(), h264: Q(), h265: Q(), x264: Q(), x265: Q(), '10bit': Q(),
  webdl: Q(), webrip: Q(), web: Q(), bluray: Q(), brrip: Q(), bdrip: Q(), hdrip: Q(), remux: Q(), dvdrip: Q(), hdtv: Q(),
};
/** Words that only join tags inside a group ("Dublado e Legendado", "Áudio Dual"). Never a tag alone. */
const FILLER = new Set(['e', 'y', 'and', 'audio', 'audios', 'versao', 'version', 'idioma', 'com']);
/** Full words read at the very end of a title in any case ("Filme Dublado"). */
const STRONG = new Set([
  'dublado', 'dublada', 'dublados', 'dubladas', 'dobrado', 'dobrada', 'dobrados', 'dobradas', 'doblado', 'doblada', 'doblados', 'dobladas',
  'legendado', 'legendada', 'legendados', 'legendadas', 'subtitulado', 'subtitulada', 'subtitulados', 'subtituladas', 'dubbed', 'subtitled',
]);
/** Short codes read at the end of a title only in capitals ("Filme LEG"; "Dual", the film, is a title). */
const CAPS = new Set(['leg', 'dub', 'dual', 'multi', 'vose']);
/** Quality words read at the end of a title in any case (as the year reader already does). */
const BARE_QUALITY = new Set(['uhd', 'fhd', 'hd', 'sd', '4k', '8k', 'hdr', 'hdr10', 'hevc', '1080p', '720p', '2160p', 'h264', 'h265']);
const QUALITY_RANK: Record<string, number> = { '8K': 5, '4K': 4, FHD: 3, HD: 2, SD: 1 };

interface Found { langs: Set<LanguageVersion>; dubLang?: 'pt' | 'es'; pt: boolean; quality?: string }
const emptyFound = (): Found => ({ langs: new Set(), pt: false });

function addWord(f: Found, w: Word) {
  if (w.lang) f.langs.add(w.lang);
  if (w.dubLang && !f.dubLang) f.dubLang = w.dubLang;
  if (w.pt) f.pt = true;
  if (w.quality && (!f.quality || (QUALITY_RANK[w.quality] ?? 0) > (QUALITY_RANK[f.quality] ?? 0))) f.quality = w.quality;
}

/** Joins multi-word tags into one token ("pt-br" → "ptbr", "dual áudio" → "dualaudio", "v.o." → "vo"). */
function joinPhrases(folded: string): string {
  return folded
    .replace(/\bpt[\s._-]?br\b/g, 'ptbr').replace(/\bpt[\s._-]pt\b/g, 'ptpt')
    .replace(/\b(dual|multi)[\s-]?audios?\b/g, '$1audio')
    .replace(/\b(?:audio|versao|version|idioma)\s+original\b/g, 'audiooriginal').replace(/\boriginal\s+audio\b/g, 'audiooriginal')
    .replace(/(^|\s)v\.\s?o\.?(?=\s|$)/g, '$1vo')
    .replace(/\bh\.\s?26([45])\b/g, 'h26$1').replace(/\bweb[\s-]dl\b/g, 'webdl').replace(/hdr10\+/g, 'hdr10');
}

const isYear = (tok: string, now: Date) => /^\d{4}$/.test(tok) && Number(tok) >= 1900 && Number(tok) <= now.getFullYear() + 1;

/**
 * What a bracketed group / trailing segment says, when every word in it is a tag, a joining word or a year (and at
 * least one is a tag). `(L)` alone is "Legendado". Undefined for anything else ("(2019)", "(Parte 2)", "(Director's
 * Cut)") — that text stays in the title.
 */
function readGroup(inner: string, now: Date): Found | undefined {
  const f = joinPhrases(fold(inner).trim());
  if (!f) return undefined;
  if (f === 'l') { const out = emptyFound(); out.langs.add('sub'); return out; }
  const out = emptyFound();
  let hits = 0;
  for (const tok of f.split(/[\s,/|+&;:._-]+/).filter(Boolean)) {
    const w = WORDS[tok];
    if (w) { addWord(out, w); hits++; continue; }
    if (FILLER.has(tok) || isYear(tok, now)) continue;
    return undefined;
  }
  return hits ? out : undefined;
}

/** One word at the end of a title: a full tag word, a capitalised code, a quality word, or a year ("2019", "(2019)"). */
function readBare(raw: string, now: Date): Found | 'year' | undefined {
  const word = raw.replace(/[.,;:!]+$/, '');
  const f = fold(word);
  if (STRONG.has(f) || (CAPS.has(f) && word === word.toUpperCase()) || BARE_QUALITY.has(f)) { const out = emptyFound(); addWord(out, WORDS[f]!); return out; }
  const y = word.match(/^(?:\((\d{4})\)|\[(\d{4})\]|(\d{4}))$/);
  const year = y ? Number(y[1] ?? y[2] ?? y[3]) : 0;
  return year >= 1900 && year <= now.getFullYear() ? 'year' : undefined;
}

/** The one language a set of tags names: dub + subtitles is dual audio; subtitles over original audio is "subtitled". */
function resolveLang(f: Found): { lang: LanguageVersion; dubLang?: 'pt' | 'es' } {
  const s = f.langs;
  if (s.has('dual') || (s.has('dub') && s.has('sub'))) return { lang: 'dual' };
  if (s.has('sub')) return { lang: 'sub' };
  if (s.has('dub')) return f.dubLang ? { lang: 'dub', dubLang: f.dubLang } : { lang: 'dub' };
  if (f.pt && !s.size) return { lang: 'dub', dubLang: 'pt' }; // "[PT-BR]", "[PT]" alone: Portuguese audio
  if (s.has('national')) return { lang: 'national' };
  if (s.has('original')) return { lang: 'original' };
  return { lang: 'unknown' };
}

export interface TitleVersion {
  /** The title without its language / quality tags and without a trailing year (the provider's spelling otherwise). */
  base: string;
  lang: LanguageVersion;
  dubLang?: 'pt' | 'es';
  quality?: string;
}

/**
 * Reads the language version and claimed quality a provider wrote in a title, and the title without them:
 * "Filme (2019) [Dual Áudio] 1080p" → { base: "Filme", lang: "dual", quality: "FHD" }. Titles that say nothing are
 * `unknown`, with the base equal to the title minus a trailing year.
 */
export function parseTitleVersion(title: string, now = new Date()): TitleVersion {
  const original = String(title ?? '').replace(/\s+/g, ' ').trim();
  const found = emptyFound();
  const merge = (f: Found) => {
    for (const l of f.langs) found.langs.add(l);
    addWord(found, { ...(f.dubLang ? { dubLang: f.dubLang } : {}), ...(f.quality ? { quality: f.quality } : {}), ...(f.pt ? { pt: true as const } : {}) });
  };
  // 1. Bracketed groups anywhere: "[DUB] Filme", "Filme (Dublado) (2019)".
  let s = original.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (whole: string, inner: string) => {
    const f = readGroup(inner, now);
    if (!f) return whole;
    merge(f);
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  // 2. The end of the title, repeatedly: a segment after a dash / bar, a two-word tag, one tag word or a year (the
  //    year is a separate field: "Filme Dublado (2019)" reads the tag before it).
  for (let i = 0; i < 12 && s; i++) {
    s = s.replace(/[\s|\-–—:,]+$/, '');
    const seg = s.match(/^(.*\S)\s+[-–—|]\s+([^-–—|]+)$/);
    const segFound = seg ? readGroup(seg[2]!, now) : undefined;
    if (seg && segFound) { merge(segFound); s = seg[1]!; continue; }
    const phrase = s.match(/^(.*\S)\s+((?:dual|multi)[\s-]?[aá]udios?|[aá]udio\s+original|vers[aã]o\s+original|versi[oó]n\s+original)$/i);
    const phraseFound = phrase ? readGroup(phrase[2]!, now) : undefined;
    if (phrase && phraseFound) { merge(phraseFound); s = phrase[1]!; continue; }
    const last = s.match(/^(.*\S)\s+(\S+)$/);
    const bare = last ? readBare(last[2]!, now) : undefined;
    if (!last || !bare) break;
    if (bare !== 'year') merge(bare);
    s = last[1]!;
  }
  // 3. A trailing year ("Filme (2019)", "Filme - 2019") left by a title with no tag after it.
  s = s.replace(/[\s|\-–—:,]+$/, '').trim();
  if (titleYear(s, now)) s = s.replace(/(?:\s*[-–]\s*|\s*\(\s*|\s+)\d{4}\s*\)?$/, '').replace(/[\s|\-–—:,]+$/, '').trim();
  if (!s) return { base: original, lang: 'unknown' };
  return { base: s, ...resolveLang(found), ...(found.quality ? { quality: found.quality } : {}) };
}

const categoryCache = new Map<string, { lang: LanguageVersion; dubLang?: 'pt' | 'es' } | undefined>();
/**
 * The language a provider category names ("Filmes Legendados", "FILMES | DUBLADOS", "Séries Dubladas", "Filmes Dual
 * Áudio", "Cinema Nacional"). Undefined when it names none or several ("Dublados e Legendados" is a mixed category,
 * not a version). "Original" is not read from categories ("Netflix Originals" is not original audio).
 */
export function categoryLanguage(category: string): { lang: LanguageVersion; dubLang?: 'pt' | 'es' } | undefined {
  // Thousands of titles share a few dozen categories: each name is read once.
  if (categoryCache.has(category)) return categoryCache.get(category);
  const out = readCategoryLanguage(category);
  if (categoryCache.size >= 5_000) categoryCache.clear();
  categoryCache.set(category, out);
  return out;
}

function readCategoryLanguage(category: string): { lang: LanguageVersion; dubLang?: 'pt' | 'es' } | undefined {
  const f = joinPhrases(fold(category));
  const found: { lang: LanguageVersion; dubLang?: 'pt' | 'es' }[] = [];
  if (/\b(?:dublad[oa]s?|dobrad[oa]s?)\b/.test(f)) found.push({ lang: 'dub', dubLang: 'pt' });
  if (/\bdoblad[oa]s?\b/.test(f)) found.push({ lang: 'dub', dubLang: 'es' });
  if (/\b(?:legendad[oa]s?|subtitulad[oa]s?)\b/.test(f)) found.push({ lang: 'sub' });
  if (/\b(?:dual|dualaudio|multiaudio)\b/.test(f)) found.push({ lang: 'dual' });
  if (/\bnaciona(?:l|is)\b/.test(f)) found.push({ lang: 'national' });
  return found.length === 1 ? found[0] : undefined;
}

export interface DetectedVersion extends TitleVersion {
  /** Where the tag was read: the title itself, or its category. Absent for `unknown`. */
  from?: 'title' | 'category';
}

/**
 * The language version of a catalogue entry: its title's tag first, else the single tag its categories agree on
 * (several categories naming different languages say nothing).
 */
export function detectLanguageVersion(item: Pick<MediaItem, 'title' | 'genres'>, now = new Date()): DetectedVersion {
  const t = parseTitleVersion(item.title, now);
  if (t.lang !== 'unknown') return { ...t, from: 'title' };
  let cat: { lang: LanguageVersion; dubLang?: 'pt' | 'es' } | undefined;
  for (const g of item.genres ?? []) {
    const c = categoryLanguage(g);
    if (!c) continue;
    if (cat && (cat.lang !== c.lang || cat.dubLang !== c.dubLang)) return t; // categories disagree: nothing said
    cat = c;
  }
  return cat ? { ...t, ...cat, from: 'category' } : t;
}

/**
 * The comparable form of a title: accents, case and punctuation ignored, "&" read as "e". Numbers are kept as written
 * ("filme 2" ≠ "filme ii" ≠ "filme"), so sequels and parts never meet.
 */
export function versionTitleKey(base: string): string {
  // Plain ASCII: its letters and digits are [a-z0-9] once lower-cased (the same key, without the Unicode classes).
  if (ASCII.test(base)) return base.toLowerCase().replace(/&/g, ' e ').replace(/['`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return fold(base).replace(/&/g, ' e ').replace(/['’`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Display order of versions on a title's page: Dublado · Legendado · Dual áudio · Original · Nacional · other. */
export const LANGUAGE_VERSION_ORDER: readonly LanguageVersion[] = ['dub', 'sub', 'dual', 'original', 'national', 'unknown'];

/**
 * How well a version suits a viewer by default (lower first): a dub in the viewer's language (Portuguese locales:
 * "Dublado" / "Dobrado"; Spanish: "Doblado"), then dual audio, then subtitled, then the rest.
 */
export function versionDefaultRank(v: Pick<MediaVersion, 'lang' | 'dubLang'>, locale: string): number {
  const lang = locale.slice(0, 2).toLowerCase();
  if (v.lang === 'dub' && (v.dubLang ? v.dubLang === lang : lang === 'pt')) return 0;
  return ({ dual: 1, sub: 2, original: 3, national: 4, dub: 5, unknown: 6 } as const)[v.lang];
}

/** The version a viewer gets when they chose none: the best `versionDefaultRank`, ties in display order. */
export function defaultVersion<V extends Pick<MediaVersion, 'lang' | 'dubLang'>>(versions: readonly V[], locale: string): V | undefined {
  let best: V | undefined;
  let rank = Infinity;
  for (const v of versions) { const r = versionDefaultRank(v, locale); if (r < rank) { rank = r; best = v; } }
  return best;
}

/** How much a catalogue entry tells about its title: the version whose artwork, score and details stand for all. */
function richness(m: MediaItem): number {
  return (m.poster ? 8 : 0) + (m.rating ? 4 : 0) + (m.synopsis?.trim() ? 2 : 0) + (m.year > 0 ? 1 : 0) + (m.credits ? 1 : 0)
    + (m.durationSec ? 1 : 0) + (m.episodes?.length ? 2 : 0);
}

export interface CollapseOptions {
  /** Entries in different partitions are never versions of each other (the app keeps adult entries apart). */
  partition?: (m: MediaItem) => string;
  now?: Date;
}

interface Entry { item: MediaItem; index: number; info: DetectedVersion }

/**
 * What an entry's title and categories say (`detectLanguageVersion`, `versionTitleKey`), read once per title: the
 * catalogue is gathered again for every snapshot (a sync, a series' episodes arriving, another profile) and every
 * screen, and reading tens of thousands of titles each time was the slowest part. Keyed by what the reading depends
 * on (the title, the categories and the current year: a year tag is only a year up to the current one).
 */
const readings = new Map<string, { info: DetectedVersion; key: string }>();
let readingsYear = 0;
function readEntry(item: MediaItem, now: Date): { info: DetectedVersion; key: string } {
  const year = now.getFullYear();
  if (year !== readingsYear) { readings.clear(); readingsYear = year; }
  const id = item.genres?.length ? `${String(item.title ?? '')}\u0001${item.genres.join('\u0001')}` : String(item.title ?? '');
  let r = readings.get(id);
  if (!r) {
    const info = detectLanguageVersion(item, now);
    r = { info, key: versionTitleKey(info.base) };
    if (readings.size >= 200_000) readings.clear();
    readings.set(id, r);
  }
  return r;
}

/** Within one title bucket: clusters by TMDB id, then by year (an entry without a TMDB id joins the only TMDB cluster of its year). */
function clusters(entries: readonly Entry[]): Entry[][] {
  const byTmdb = new Map<string, Entry[]>();
  const byYear = new Map<number, Entry[]>();
  for (const e of entries) {
    const id = e.item.tmdbId;
    if (id) { const list = byTmdb.get(id); if (list) list.push(e); else byTmdb.set(id, [e]); continue; }
    const list = byYear.get(e.item.year);
    if (list) list.push(e); else byYear.set(e.item.year, [e]);
  }
  const tmdbClusters = [...byTmdb.values()];
  const out = [...tmdbClusters];
  for (const [year, list] of byYear) {
    const targets = tmdbClusters.filter((c) => c.some((e) => e.item.year === year));
    if (targets.length === 1) targets[0]!.push(...list); else out.push(list);
  }
  return out;
}

/** A cluster is a set of language versions when it holds two different tags, at least one said by the provider. */
function isVersionSet(c: Entry[]): boolean {
  if (c.length < 2) return false;
  const langs = new Set(c.map((e) => e.info.lang));
  return langs.size >= 2 && [...langs].some((l) => l !== 'unknown');
}

/**
 * The item that stands for a title's versions in a catalogue: the best-populated version's fields (its id, artwork,
 * score, synopsis, stream) completed with what another version has, the title without tags, the genres / categories
 * of every version, and `versions` in display order (Dublado · Legendado · Dual áudio · Original · Nacional · other;
 * higher claimed quality first; then catalogue order).
 */
function representative(c: Entry[], kindKey: string): MediaItem {
  const ordered = [...c].sort((a, b) => a.index - b.index);
  const best = ordered.reduce((acc, e) => (richness(e.item) > richness(acc.item) ? e : acc), ordered[0]!);
  const pick = <K extends keyof MediaItem>(k: K): MediaItem[K] | undefined => {
    const own = best.item[k];
    if (own !== undefined && own !== '' && own !== 0) return own;
    return ordered.find((e) => e.item[k] !== undefined && e.item[k] !== '' && e.item[k] !== 0)?.item[k];
  };
  const versions: MediaVersion[] = ordered.map((e) => ({
    item: e.item, lang: e.info.lang,
    ...(e.info.dubLang ? { dubLang: e.info.dubLang } : {}),
    ...(e.info.quality ? { quality: e.info.quality } : {}),
  }));
  const pos = new Map(ordered.map((e, i) => [e.item, i]));
  versions.sort((a, b) => LANGUAGE_VERSION_ORDER.indexOf(a.lang) - LANGUAGE_VERSION_ORDER.indexOf(b.lang)
    || (QUALITY_RANK[b.quality ?? ''] ?? 0) - (QUALITY_RANK[a.quality ?? ''] ?? 0) || pos.get(a.item)! - pos.get(b.item)!);
  const tmdb = ordered.find((e) => e.item.tmdbId)?.item.tmdbId;
  const year = pick('year') ?? 0;
  const synopsis = best.item.synopsis?.trim() || ordered.map((e) => e.item.synopsis?.trim() ?? '').reduce((a, b) => (b.length > a.length ? b : a), '');
  const out: MediaItem = {
    ...best.item,
    title: best.info.base,
    year,
    genres: [...new Set([...best.item.genres, ...ordered.flatMap((e) => e.item.genres)])],
    synopsis,
    versions,
    versionKey: `${kindKey}:${tmdb ? `tmdb${tmdb}` : `y${year}`}`,
  };
  for (const k of ['rating', 'poster', 'credits', 'durationSec'] as const) {
    const v = pick(k);
    if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  }
  if (tmdb && !out.tmdbId) out.tmdbId = tmdb;
  return out;
}

/**
 * A catalogue with each title's language versions gathered into one item (see the module notes for the rules):
 * the item takes the place of its first version, everything else keeps its order and identity. Items already standing
 * for versions are passed through. One linear pass plus small per-title buckets.
 */
export function collapseLanguageVersions(items: readonly MediaItem[], opts: CollapseOptions = {}): MediaItem[] {
  const steps = collapseLanguageVersionsSteps(items, opts, 0);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/**
 * `collapseLanguageVersions` in steps, for a caller that spreads the work over idle moments (an app gathering a large
 * catalogue at start-up without holding up its screen): it pauses (yields) after every `slice` entries read or titles
 * formed, and returns the same catalogue once done. `slice` 0 never pauses.
 */
export function* collapseLanguageVersionsSteps(items: readonly MediaItem[], opts: CollapseOptions = {}, slice = 500): Generator<void, MediaItem[], void> {
  const now = opts.now ?? new Date();
  let work = 0;
  const buckets = new Map<string, Entry[]>();
  for (let index = 0; index < items.length; index++) {
    if (slice && ++work >= slice) { work = 0; yield; }
    if (!(index in items)) continue; // (a hole, as forEach skips it)
    const item = items[index]!;
    if (item.versions || (item.kind !== 'movie' && item.kind !== 'series')) continue;
    const { info, key } = readEntry(item, now);
    if (!key) continue;
    const bucket = `${item.sourceId ?? ''}\u0001${opts.partition?.(item) ?? ''}\u0001${item.kind}\u0001${key}`;
    const e = { item, index, info };
    const list = buckets.get(bucket);
    if (list) list.push(e); else buckets.set(bucket, [e]);
  }
  const replace = new Map<number, MediaItem>();
  const drop = new Set<number>();
  for (const [bucket, entries] of buckets) {
    if (entries.length < 2 || !entries.some((e) => e.info.lang !== 'unknown')) continue;
    if (slice && ++work >= slice / 10) { work = 0; yield; }
    const parts = bucket.split('\u0001');
    const kindKey = `${parts[2]}:${parts[3]}`;
    for (const c of clusters(entries)) {
      if (!isVersionSet(c)) continue;
      const first = Math.min(...c.map((e) => e.index));
      replace.set(first, representative(c, kindKey));
      for (const e of c) if (e.index !== first) drop.add(e.index);
    }
  }
  if (!replace.size) return items as MediaItem[];
  const out: MediaItem[] = [];
  for (let i = 0; i < items.length; i++) {
    if (slice && ++work >= slice * 4) { work = 0; yield; }
    if (i in items && !drop.has(i)) out.push(replace.get(i) ?? items[i]!);
  }
  return out;
}
