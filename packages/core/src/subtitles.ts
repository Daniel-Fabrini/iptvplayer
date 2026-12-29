import { parseTitleVersion } from './langVersions';

/**
 * Online subtitles from OpenSubtitles.com (REST API v1, https://api.opensubtitles.com/api/v1).
 *
 * The search and the download run natively in the Android shell (apps/android OpenSubtitles.kt): the API key lives only
 * there and never reaches the page. This module decides WHAT is searched and how the results read, for the page's
 * requests to the shell, and is mirrored there (OpenSubtitlesLogic.kt) where the shell builds the request itself:
 *
 * - `subtitleSearchParams`: a film by its TMDB id when the provider sent one, else its IMDb id, else its title (tags and
 *   provider prefixes removed) and year; an episode by its series' TMDB id (or IMDb id, or title) + season + episode.
 * - `subtitleLanguages`: the profile's subtitle language (Settings → Player), then the app language, then Portuguese
 *   (Brazil), Portuguese (Portugal), English and Spanish — OpenSubtitles codes, no duplicates.
 * - `subtitleQueryString`: the help centre's rules — parameters in alphabetical order, lower-case values, "+" for spaces,
 *   the languages comma-separated in alphabetical order (the API redirects anything else to that form).
 * - `rankSubtitles`: the viewer's language order first, AI / machine translations after human ones of the same language,
 *   then the most downloaded, then those not made for the hearing impaired.
 * - `srtToVtt`: SubRip → WebVTT, for the web player's <track> (browsers only read WebVTT).
 *
 * API shapes relied on — NOT verified against the live service (there is no key in development; the search and the
 * download answer 403 without one). Taken from two clients' sources, which agree: the `opensubtitlescom` 0.1.5 Python
 * package (responses.py: Subtitle, DownloadResponse) and the `opensubtitles.com` 1.1.0 npm package (methods.json):
 *   GET  /subtitles?… → { total_pages, total_count, per_page, page, data: [{ id, type: "subtitle", attributes: {
 *          language, download_count, hearing_impaired, ai_translated, machine_translated, release, files: [{ file_id,
 *          file_name }], feature_details: { … } } }] }
 *   POST /download { file_id } → { link, file_name, requests, remaining, message, reset_time, reset_time_utc }
 */

/** OpenSubtitles codes every search includes after the viewer's own languages (owner's choice). */
export const BASE_SUBTITLE_LANGUAGES: readonly string[] = ['pt-br', 'pt-pt', 'en', 'es'];
/** Languages in one search at most. */
export const MAX_SUBTITLE_LANGUAGES = 6;
/** Results kept from one search (the API pages by 60). */
export const MAX_SUBTITLE_RESULTS = 50;

/** Every language code OpenSubtitles knows (GET /infos/languages; lower case). */
export const OPEN_SUBTITLES_LANGUAGES: ReadonlySet<string> = new Set((
  'af sq ar an hy at eu be bn bs br bg my ca zh-cn zh-tw ze cs da nl en eo et fi fr ka de gl el he hi hr hu is id it ja kk km ko lv '
  + 'lt lb mk ml ms ma mn me no nb oc fa pl pt-pt pt-br ro ru se sr si sk sl es sw sv sy ta te tl th tr uk ur uz vi'
).split(' '));
/** ISO 639-2 codes Settings → Player may hold, read as their ISO 639-1 code. */
const ISO3: Record<string, string> = {
  por: 'pt', eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', dut: 'nl', nld: 'nl', chi: 'zh', zho: 'zh',
};

/** True for a code the search may send ("en", "pt-br"…). */
export const isSubtitleLanguage = (code: string): boolean => OPEN_SUBTITLES_LANGUAGES.has(code);

/**
 * OpenSubtitles codes for one language tag: an app locale ("pt-PT", "pt-BR", "en", "es"), or what Settings → Player
 * holds (ISO 639-1 / 639-2 or BCP 47: "pt", "por", "en-GB", "es-419"). OpenSubtitles has no plain "pt": Portuguese
 * without a region gives both variants, Portugal's first in the pt-PT app, Brazil's first otherwise. Empty when there is
 * no code for the tag.
 */
export function openSubtitlesCodes(tag: string | undefined, appLocale = 'pt-PT'): string[] {
  const raw = String(tag ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!raw) return [];
  const [first = '', region = ''] = raw.split('-');
  const base = ISO3[first] ?? first;
  if (base === 'pt') {
    if (region === 'br') return ['pt-br'];
    if (region === 'pt') return ['pt-pt'];
    return appLocale.toLowerCase() === 'pt-pt' ? ['pt-pt', 'pt-br'] : ['pt-br', 'pt-pt'];
  }
  if (base === 'zh') return [region === 'tw' || region === 'hk' || region === 'hant' ? 'zh-tw' : 'zh-cn'];
  return isSubtitleLanguage(base) ? [base] : [];
}

/** The languages one search asks for, in the viewer's order of preference (see the module notes). */
export function subtitleLanguages(subtitlePref: string | undefined, appLocale: string): string[] {
  const out: string[] = [];
  for (const code of [...openSubtitlesCodes(subtitlePref, appLocale), ...openSubtitlesCodes(appLocale, appLocale), ...BASE_SUBTITLE_LANGUAGES]) {
    if (isSubtitleLanguage(code) && !out.includes(code)) out.push(code);
  }
  return out.slice(0, MAX_SUBTITLE_LANGUAGES);
}

/** What the app knows about the film or episode being played. */
export interface SubtitleFacts {
  kind: 'movie' | 'episode';
  /** The film's title, or the series' title for an episode, as the provider wrote it (tags are removed here). */
  title: string;
  year?: number;
  /** TMDB id of the film, or of the series for an episode (Xtream `tmdb` / `tmdb_id`). */
  tmdbId?: string;
  /** IMDb id ("tt0133093" or "133093") of the film, or of the series for an episode. */
  imdbId?: string;
  season?: number;
  episode?: number;
}

/** Country / language prefixes providers put before titles: "PT: Filme", "|BR| Filme" (only these codes: "CSI: Miami" stays). */
const PREFIX = /^(?:\|\s*(?:PT|BR|EN|ES|US|UK|FR|IT|DE|LAT|MX|AR)\s*\|\s*|(?:PT|BR|EN|ES|US|UK|FR|IT|DE|LAT|MX|AR)\s*[:|]\s*)/i;

/** The title as searched: language / quality tags, a trailing year and a provider prefix removed, in lower case. */
export function subtitleSearchTitle(title: string): string {
  const base = parseTitleVersion(title).base;
  return base.replace(PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A TMDB / IMDb id as the API wants it: digits only, no leading zeroes ("tt0133093" → "133093"). */
function numericId(v: string | undefined): string | undefined {
  const s = String(v ?? '').trim().replace(/^tt/i, '');
  return /^\d{1,10}$/.test(s) && Number(s) > 0 ? String(Number(s)) : undefined;
}

/**
 * The search parameters for an item (without `languages`), or undefined when there is nothing to search with.
 * Films: `tmdb_id`, else `imdb_id`, else `query` (+ `year`). Episodes: `parent_tmdb_id`, else `parent_imdb_id`, else the
 * series' title as `query`; always with `season_number` and `episode_number`.
 */
export function subtitleSearchParams(f: SubtitleFacts): Record<string, string> | undefined {
  const tmdb = numericId(f.tmdbId);
  const imdb = numericId(f.imdbId);
  const query = subtitleSearchTitle(f.title ?? '');
  if (f.kind === 'episode') {
    const season = f.season;
    const episode = f.episode;
    if (season === undefined || !Number.isInteger(season) || season < 0 || season > 999) return undefined;
    if (episode === undefined || !Number.isInteger(episode) || episode < 1 || episode > 9999) return undefined;
    const ep = { episode_number: String(episode), season_number: String(season), type: 'episode' };
    if (tmdb) return { parent_tmdb_id: tmdb, ...ep };
    if (imdb) return { parent_imdb_id: imdb, ...ep };
    return query ? { query, ...ep } : undefined;
  }
  if (tmdb) return { tmdb_id: tmdb, type: 'movie' };
  if (imdb) return { imdb_id: imdb, type: 'movie' };
  const year = f.year && Number.isInteger(f.year) && f.year >= 1900 && f.year <= 2100 ? String(f.year) : undefined;
  return query ? { query, type: 'movie', ...(year ? { year } : {}) } : undefined;
}

/**
 * Form encoding exactly as java.net.URLEncoder writes it (space → "+"; only A–Z, a–z, 0–9 and . - * _ kept), so the
 * page and the shell write the same query.
 */
export function formEncode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
}

/**
 * The query string of a search, in the form the API asks for: parameters in alphabetical order, lower-case values
 * form-encoded ("+" for spaces), the languages comma-separated in alphabetical order (the viewer's order is kept
 * apart, for `rankSubtitles`). Mirrored by OpenSubtitlesLogic.queryString in the shell.
 */
export function subtitleQueryString(params: Readonly<Record<string, string>>, languages: readonly string[]): string {
  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (k !== 'languages' && /^[a-z_]{1,32}$/.test(k) && v !== '') all[k] = formEncode(String(v).toLowerCase());
  const langs = [...new Set(languages.map((l) => l.toLowerCase()).filter(isSubtitleLanguage))].sort();
  if (langs.length) all.languages = langs.join(',');
  return Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join('&');
}

/** One subtitle found (the first file of an OpenSubtitles result). */
export interface SubtitleResult {
  /** The file to download (`files[0].file_id`). */
  fileId: number;
  /** OpenSubtitles language code, lower case ("pt-br"). */
  language: string;
  /** The release it was made for, e.g. "Movie.2019.1080p.WEBRip.x264". */
  release: string;
  downloads: number;
  hearingImpaired: boolean;
  /** Translated by AI or by machine (`ai_translated` / `machine_translated`): ranked after human subtitles. */
  machineTranslated: boolean;
  fileName?: string;
}

/**
 * Results in the order they are offered: the viewer's language order first (languages not asked for last), AI /
 * machine translations after human ones of the same language, then the most downloaded, then those not made for the
 * hearing impaired, then the API's own order. One entry per file, at most MAX_SUBTITLE_RESULTS.
 */
export function rankSubtitles(results: readonly SubtitleResult[], languages: readonly string[]): SubtitleResult[] {
  const order = languages.map((l) => l.toLowerCase());
  const rank = (r: SubtitleResult) => { const i = order.indexOf(r.language.toLowerCase()); return i < 0 ? order.length : i; };
  const seen = new Set<number>();
  return results
    .filter((r) => { if (seen.has(r.fileId)) return false; seen.add(r.fileId); return true; })
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r)
      || Number(a.r.machineTranslated) - Number(b.r.machineTranslated)
      || b.r.downloads - a.r.downloads
      || Number(a.r.hearingImpaired) - Number(b.r.hearingImpaired)
      || a.i - b.i)
    .slice(0, MAX_SUBTITLE_RESULTS)
    .map((x) => x.r);
}

const TIMING = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}[,.]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}[,.]\d{1,3})/;

/** "1:02:03,4" → "01:02:03.400"; "02:03,456" → "00:02:03.456". */
function vttTime(t: string): string {
  const [clock = '', frac = ''] = t.split(/[,.]/);
  const parts = clock.split(':').map((p) => p.padStart(2, '0'));
  while (parts.length < 3) parts.unshift('00');
  return `${parts.join(':')}.${frac.padEnd(3, '0').slice(0, 3)}`;
}

/** Cue text for WebVTT: <b> <i> <u> kept, other tags (SubRip <font>) and ASS overrides ({\an8}) dropped, & and < escaped. */
function vttText(line: string): string {
  return line
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?font[^>]*>/gi, '')
    .replace(/&(?!(?:amp|lt|gt|nbsp|lrm|rlm|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/<(?!\/?[biu]>)/gi, '&lt;')
    .replace(/-->/g, '--&gt;');
}

/**
 * SubRip (.srt) → WebVTT, for a <track> in the web player. Cue numbers and SubRip position settings are dropped,
 * times get WebVTT's form, a text that already is WebVTT is returned as it is (without a byte-order mark).
 */
export function srtToVtt(srt: string): string {
  const text = String(srt ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT(?:[ \t\n]|$)/.test(text)) return text;
  const lines = text.split('\n');
  const cues: string[] = [];
  let cue: string[] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const timing = TIMING.exec(line);
    if (timing) {
      if (cue) cues.push(cue.join('\n'));
      cue = [`${vttTime(timing[1]!)} --> ${vttTime(timing[2]!)}`];
      continue;
    }
    if (!cue) continue;
    if (!line.trim()) {
      // A blank line ends the cue; a lone number right before the next timing line is the next cue's index.
      cues.push(cue.join('\n'));
      cue = undefined;
      continue;
    }
    if (/^\d+$/.test(line.trim()) && TIMING.test(lines[i + 1] ?? '')) continue;
    cue.push(vttText(line));
  }
  if (cue) cues.push(cue.join('\n'));
  return ['WEBVTT', '', ...cues.filter((c) => c.includes('\n')).map((c) => `${c}\n`)].join('\n');
}
