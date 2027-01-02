import type { CatchupInfo, Channel, Episode, MediaDetails, MediaItem } from './types';
import { decodePayload } from './bytes';
import { fetchBytes, SourceError, type FetchOptions } from './net';

/**
 * Xtream Codes-compatible API client, URL builders and response types.
 * NEXUS only talks to servers the user configures; credentials stay on the device.
 */
export interface XtreamCredentials {
  server: string;
  username: string;
  password: string;
}

export type XtreamAction =
  | 'get_live_categories' | 'get_live_streams'
  | 'get_vod_categories' | 'get_vod_streams' | 'get_vod_info'
  | 'get_series_categories' | 'get_series' | 'get_series_info'
  | 'get_short_epg' | 'get_simple_data_table';

export function normalizeServer(server: string): string {
  let base = server.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
  return base;
}

/**
 * Recognises Xtream login details inside something the user pasted: a provider link such as
 * `http://host:8080/get.php?username=U&password=P&type=m3u_plus`, `player_api.php?…`, `xmltv.php?…`,
 * or a stream URL `http://host:8080/live/U/P/123.ts`. Returns undefined when it is not one.
 * Never logs the input (it contains the password).
 */
export function parseXtreamLink(input: string): XtreamCredentials | undefined {
  const raw = input.trim();
  if (!raw) return undefined;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`); } catch { return undefined; }
  if (!/^https?:$/.test(u.protocol)) return undefined;
  const username = u.searchParams.get('username') ?? u.searchParams.get('user') ?? '';
  const password = u.searchParams.get('password') ?? u.searchParams.get('pass') ?? '';
  if (username && password) {
    const dir = u.pathname.replace(/\/[^/]*\.php$/i, '').replace(/\/+$/, '');
    return { server: `${u.protocol}//${u.host}${dir}`, username, password };
  }
  const seg = u.pathname.split('/').filter(Boolean);
  const kinds = ['live', 'movie', 'series', 'timeshift'];
  if (seg.length >= 4 && kinds.includes(seg[0]!) && /^\d+(\.\w+)?$/.test(seg[seg.length - 1]!)) {
    const dec = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
    return { server: `${u.protocol}//${u.host}`, username: dec(seg[1]!), password: dec(seg[2]!) };
  }
  return undefined;
}

/** player_api.php URL. With no action it returns user_info/server_info (login check). */
export function xtreamApiUrl(c: XtreamCredentials, action?: XtreamAction, params: Record<string, string | number> = {}): string {
  const q = new URLSearchParams({ username: c.username, password: c.password });
  if (action) q.set('action', action);
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  return `${normalizeServer(c.server)}/player_api.php?${q}`;
}

export function xtreamM3UUrl(c: XtreamCredentials, output: 'm3u8' | 'ts' = 'm3u8'): string {
  const q = new URLSearchParams({ username: c.username, password: c.password, type: 'm3u_plus', output });
  return `${normalizeServer(c.server)}/get.php?${q}`;
}

export function xtreamXmltvUrl(c: XtreamCredentials): string {
  const q = new URLSearchParams({ username: c.username, password: c.password });
  return `${normalizeServer(c.server)}/xmltv.php?${q}`;
}

const enc = encodeURIComponent;

export function xtreamLiveUrl(c: XtreamCredentials, streamId: number | string, ext: 'm3u8' | 'ts' = 'm3u8'): string {
  return `${normalizeServer(c.server)}/live/${enc(c.username)}/${enc(c.password)}/${streamId}.${ext}`;
}

export function xtreamMovieUrl(c: XtreamCredentials, streamId: number | string, containerExt: string): string {
  return `${normalizeServer(c.server)}/movie/${enc(c.username)}/${enc(c.password)}/${streamId}.${containerExt}`;
}

export function xtreamEpisodeUrl(c: XtreamCredentials, episodeId: number | string, containerExt: string): string {
  return `${normalizeServer(c.server)}/series/${enc(c.username)}/${enc(c.password)}/${episodeId}.${containerExt}`;
}

export interface XtreamUserInfo {
  username: string;
  auth?: number | string;
  status: string;
  exp_date: string | null;
  is_trial: string;
  active_cons: string;
  max_connections: string;
  allowed_output_formats: string[];
  message?: string;
}

export interface XtreamServerInfo {
  url?: string;
  port?: string;
  https_port?: string;
  server_protocol?: string;
  timezone?: string;
  time_now?: string;
}

export interface XtreamLiveStream {
  num: number | string;
  name: string;
  stream_id: number | string;
  stream_icon?: string | null;
  epg_channel_id?: string | null;
  category_id?: string | number | null;
  tv_archive?: number | string;
  tv_archive_duration?: number | string;
}

export interface XtreamCategory {
  category_id: string;
  category_name: string;
  parent_id: number;
}

/** get_short_epg returns base64-encoded title/description. */
export function decodeXtreamEpgField(value: string): string {
  try {
    const bin = atob(value);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return value;
  }
}

export interface XtreamAccount {
  username: string;
  status: string;
  /** Epoch ms, or undefined for unlimited. */
  expiresAt?: number;
  isTrial: boolean;
  activeConnections: number;
  maxConnections: number;
  outputFormats: string[];
  /** Free-text notice from the provider (shown verbatim, e.g. a simulated-account warning). */
  message?: string;
  /** Provider server time zone (IANA name from `server_info.timezone`), used to format catch-up start times. */
  timezone?: string;
}

export interface XtreamShortEpgEntry {
  title: string;
  description: string;
  start: number;
  stop: number;
}

/**
 * Minimal, defensive Xtream Codes client. Providers differ in field types (numbers vs strings),
 * so every response is validated and coerced.
 */
export class XtreamClient {
  constructor(private readonly creds: XtreamCredentials, private readonly opts: FetchOptions & { now?: () => number } = {}) {}

  private async getJson<T>(action?: XtreamAction, params?: Record<string, string | number>): Promise<T> {
    const text = await decodePayload(await fetchBytes(xtreamApiUrl(this.creds, action, params), this.opts));
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new SourceError('invalid', 'The server did not return an Xtream Codes API response. Check the server address.', undefined, { reason: 'not-xtream' });
    }
  }

  /** Validates credentials and returns the account state. Throws SourceError('auth' | 'expired'). */
  async login(): Promise<XtreamAccount> {
    const r = await this.getJson<{ user_info?: XtreamUserInfo; server_info?: XtreamServerInfo } | unknown[]>();
    if (Array.isArray(r) || !r || typeof r !== 'object' || !('user_info' in r) || !r.user_info) {
      throw new SourceError('auth', 'The username or password was not accepted.', undefined, { reason: 'credentials-rejected' });
    }
    const u = r.user_info;
    if (String(u.auth ?? '1') === '0') throw new SourceError('auth', 'The username or password was not accepted.', undefined, { reason: 'credentials-rejected' });
    const exp = u.exp_date ? Number(u.exp_date) * 1000 : undefined;
    const status = String(u.status ?? 'Active');
    if (status.toLowerCase() !== 'active') throw new SourceError('expired', `The provider reports this account as "${status}".`, undefined, { reason: 'account-status', params: { status: status.slice(0, 40) } });
    if (exp && exp < (this.opts.now ?? Date.now)()) throw new SourceError('expired', 'This provider account has expired.', undefined, { reason: 'account-expired', params: { date: exp } });
    const tz = typeof r.server_info?.timezone === 'string' && r.server_info.timezone.trim() ? r.server_info.timezone.trim() : undefined;
    return {
      username: u.username,
      status,
      expiresAt: exp,
      isTrial: String(u.is_trial) === '1',
      activeConnections: Number(u.active_cons) || 0,
      maxConnections: Number(u.max_connections) || 0,
      outputFormats: Array.isArray(u.allowed_output_formats) ? u.allowed_output_formats : [],
      message: typeof u.message === 'string' && u.message.trim() ? u.message.trim().slice(0, 200) : undefined,
      ...(tz ? { timezone: tz } : {}),
    };
  }

  async liveCategories(): Promise<XtreamCategory[]> {
    const r = await this.getJson<unknown>('get_live_categories');
    return Array.isArray(r) ? (r as XtreamCategory[]) : [];
  }

  async liveStreams(): Promise<XtreamLiveStream[]> {
    const r = await this.getJson<unknown>('get_live_streams');
    if (!Array.isArray(r)) throw new SourceError('invalid', 'Unexpected response for the live channel list.', undefined, { reason: 'unexpected-response' });
    return r as XtreamLiveStream[];
  }

  /** Now/next fallback when no XMLTV guide is available (titles are base64 on most servers). */
  async shortEpg(streamId: number | string, limit = 2): Promise<XtreamShortEpgEntry[]> {
    const r = await this.getJson<{ epg_listings?: { title: string; description: string; start_timestamp: string; stop_timestamp: string }[] }>('get_short_epg', { stream_id: streamId, limit });
    return (r.epg_listings ?? []).map((e) => ({
      title: decodeXtreamEpgField(e.title),
      description: decodeXtreamEpgField(e.description ?? ''),
      start: Number(e.start_timestamp) * 1000,
      stop: Number(e.stop_timestamp) * 1000,
    }));
  }

  async vodCategories(): Promise<XtreamCategory[]> {
    const r = await this.getJson<unknown>('get_vod_categories');
    return Array.isArray(r) ? (r as XtreamCategory[]) : [];
  }

  async vodStreams(): Promise<XtreamVodStream[]> {
    const r = await this.getJson<unknown>('get_vod_streams');
    if (!Array.isArray(r)) throw new SourceError('invalid', 'Unexpected response for the movie list.', undefined, { reason: 'unexpected-response' });
    return r as XtreamVodStream[];
  }

  async seriesCategories(): Promise<XtreamCategory[]> {
    const r = await this.getJson<unknown>('get_series_categories');
    return Array.isArray(r) ? (r as XtreamCategory[]) : [];
  }

  async series(): Promise<XtreamSeries[]> {
    const r = await this.getJson<unknown>('get_series');
    if (!Array.isArray(r)) throw new SourceError('invalid', 'Unexpected response for the series list.', undefined, { reason: 'unexpected-response' });
    return r as XtreamSeries[];
  }

  /** Episodes of one series (fetched on demand when a series is opened). */
  async seriesInfo(seriesId: number | string): Promise<XtreamSeriesInfo> {
    const r = await this.getJson<XtreamSeriesInfo>('get_series_info', { series_id: seriesId });
    if (!r || typeof r !== 'object') throw new SourceError('invalid', 'Unexpected response for the series details.', undefined, { reason: 'unexpected-response' });
    return r;
  }

  /** Details of one movie (plot, cast, duration…), fetched when its detail panel opens. */
  async vodInfo(vodId: number | string): Promise<XtreamVodInfo> {
    const r = await this.getJson<XtreamVodInfo>('get_vod_info', { vod_id: vodId });
    if (!r || typeof r !== 'object') throw new SourceError('invalid', 'Unexpected response for the movie details.', undefined, { reason: 'unexpected-response' });
    return r;
  }

  /** Movies and series as NEXUS media items (series episodes are loaded later with seriesInfo). */
  async catalogue(): Promise<MediaItem[]> {
    const [vc, vs, sc, ss] = await Promise.all([this.vodCategories(), this.vodStreams(), this.seriesCategories(), this.series()]);
    return [...xtreamVodToMedia(this.creds, vs, vc), ...xtreamSeriesToMedia(ss, sc)];
  }

  /** Imports live channels. Prefers HLS output when the account allows it (playable on every platform). */
  async liveChannels(account?: XtreamAccount): Promise<Channel[]> {
    const [cats, streams] = await Promise.all([this.liveCategories(), this.liveStreams()]);
    const ext = !account || account.outputFormats.length === 0 || account.outputFormats.includes('m3u8') ? 'm3u8' : 'ts';
    return xtreamStreamsToChannels(this.creds, streams, cats, ext, account?.timezone);
  }
}

export function xtreamStreamsToChannels(
  creds: XtreamCredentials, streams: readonly XtreamLiveStream[], categories: readonly XtreamCategory[], ext: 'm3u8' | 'ts' = 'm3u8',
  /** Provider time zone (login `server_info.timezone`), kept on catch-up info for timeshift URLs. */
  timezone?: string,
): Channel[] {
  const catName = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return streams
    .filter((s) => s && s.stream_id !== undefined && s.name)
    .map((s) => {
      const num = Number(s.num);
      const archiveDays = Number(s.tv_archive_duration);
      const catchup: CatchupInfo | undefined = Number(s.tv_archive) === 1 && archiveDays > 0
        ? { type: 'xtream', days: Math.min(archiveDays, 60), ...(timezone ? { tz: timezone } : {}) }
        : undefined;
      return {
        key: `xt:${s.stream_id}`,
        epgId: s.epg_channel_id ?? '',
        name: String(s.name).trim(),
        number: Number.isFinite(num) && num > 0 ? num : undefined,
        logo: s.stream_icon || undefined,
        group: catName.get(String(s.category_id)) ?? 'Uncategorized',
        url: xtreamLiveUrl(creds, s.stream_id, ext),
        attrs: { 'xtream-stream-id': String(s.stream_id) },
        ...(catchup ? { catchup } : {}),
      };
    });
}

export interface XtreamVodStream {
  stream_id: number | string;
  name: string;
  stream_icon?: string;
  category_id?: string | number;
  container_extension?: string;
  rating?: string | number;
  added?: string;
  year?: string | number;
  releaseDate?: string;
  releasedate?: string;
  release_date?: string;
  genre?: string;
  plot?: string;
  /** TMDB id, sent in the list by some panels (XUI: `tmdb`; others `tmdb_id`). */
  tmdb?: string | number;
  tmdb_id?: string | number;
}

export interface XtreamSeries {
  series_id: number | string;
  name: string;
  cover?: string;
  category_id?: string | number;
  plot?: string;
  genre?: string;
  releaseDate?: string;
  release_date?: string;
  rating?: string | number;
  cast?: string;
  tmdb?: string | number;
  tmdb_id?: string | number;
}

/** A TMDB id as panels write it (number or digits); anything else (empty, "0", "null", text) is left out. */
function tmdbOf(v: unknown, w?: unknown): { tmdbId: string } | Record<string, never> {
  for (const x of [v, w]) {
    const s = typeof x === 'number' && Number.isFinite(x) ? String(x) : typeof x === 'string' ? x.trim() : '';
    if (/^\d{1,10}$/.test(s) && Number(s) > 0) return { tmdbId: String(Number(s)) };
  }
  return {};
}

export interface XtreamEpisode {
  id: number | string;
  episode_num: number | string;
  title?: string;
  container_extension?: string;
  season?: number | string;
  stream_icon?: unknown;
  still_path?: unknown;
  thumbnail?: unknown;
  cover?: unknown;
  info?: {
    duration_secs?: number | string; duration?: string; plot?: string; overview?: string;
    movie_image?: unknown; cover_big?: unknown; cover?: unknown; thumbnail?: unknown; still_path?: unknown; backdrop_path?: unknown;
  };
}

const TMDB_STILL = 'https://image.tmdb.org/t/p/w300';
/** One image candidate: trims, unwraps arrays, maps TMDB relative paths ("/abc.jpg"), drops "null"/garbage. */
export function imageUrl(v: unknown, tmdbBase = TMDB_STILL): string | undefined {
  if (Array.isArray(v)) { for (const x of v) { const u = imageUrl(x, tmdbBase); if (u) return u; } return undefined; }
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || /^(null|undefined|none|n\/a|false|0)$/i.test(s)) return undefined;
  if (/^https?:\/\/[^\s/]+/i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  if (/^\/[\w.-]+\.(jpe?g|png|webp)$/i.test(s)) return `${tmdbBase}${s}`;
  return undefined;
}

/** Episode artwork: providers fill different fields per episode, so every known one is read. */
export function xtreamEpisodeImage(e: XtreamEpisode): string | undefined {
  const i = e.info ?? {};
  for (const v of [i.movie_image, i.still_path, i.cover_big, i.cover, i.thumbnail, i.backdrop_path, e.still_path, e.thumbnail, e.cover, e.stream_icon]) {
    const u = imageUrl(v);
    if (u) return u;
  }
  return undefined;
}

/** Common detail fields of get_vod_info `info` and get_series_info `info` (providers vary). */
export interface XtreamDetailInfo {
  name?: string;
  o_name?: string;
  original_name?: string;
  plot?: string;
  description?: string;
  genre?: string;
  releasedate?: string;
  releaseDate?: string;
  release_date?: string;
  rating?: string | number;
  duration_secs?: number | string;
  duration?: string;
  episode_run_time?: string | number;
  cast?: string;
  actors?: string;
  director?: string;
  movie_image?: string;
  cover_big?: string;
  cover?: string;
  backdrop_path?: string | string[];
  video?: { width?: number | string; height?: number | string; codec_name?: string };
  youtube_trailer?: string;
  trailer?: string;
  age?: string | number;
  mpaa_rating?: string;
  certification?: string;
  tmdb_id?: string | number;
}

export interface XtreamVodInfo {
  info?: XtreamDetailInfo | unknown[];
  movie_data?: { name?: string };
}

export interface XtreamSeriesInfo {
  info?: XtreamDetailInfo;
  episodes?: Record<string, XtreamEpisode[]> | XtreamEpisode[][];
}

const MIN_YEAR = 1900;
const maxYear = (now: Date) => now.getFullYear();
const plausible = (y: number, now: Date) => Number.isInteger(y) && y >= MIN_YEAR && y <= maxYear(now);

/**
 * Year from a provider metadata field: a bare year (2017, "2017") or a date ("2017-05-01",
 * "2017/05/01", "01/05/2017", "01.05.2017"). Anything else, or a year outside 1900..current year, is 0.
 */
export function metadataYear(value: string | number | undefined, now = new Date()): number {
  if (value === undefined || value === null) return 0;
  const s = String(value).trim();
  const m = s.match(/^(\d{4})(?:[-/.]\d{1,2}[-/.]\d{1,2}(?:[T ].*)?)?$/) ?? s.match(/^\d{1,2}[-/.]\d{1,2}[-/.](\d{4})$/);
  const y = m ? Number(m[1]) : 0;
  return plausible(y, now) ? y : 0;
}

/** Release tags that providers append after the year: (L), [PT], UHD 4K, FHD, HDR, (Leg), … */
const TRAILING_TAG = /\s*(?:\([^()]*[A-Za-z][^()]*\)|\[[^\]]*\]|\b(?:UHD|FHD|HD|SD|4K|8K|HDR10\+?|HDR|DV|HEVC|H\.?26[45]|1080p|720p|2160p|LEG|DUB|DUAL|MULTI)\b)\s*$/i;

/** The title without trailing release tags (used only to look for the year at the very end). */
function stripTrailingTags(name: string): string {
  let s = name.trim();
  for (let i = 0; i < 8; i++) {
    const next = s.replace(TRAILING_TAG, '').replace(/[\s|\-–:,]+$/, '').trim();
    if (next === s) break;
    s = next;
  }
  return s;
}

/**
 * Year written at the end of a title: "Title - 2017", "Title (2017)", "Title 2017", ignoring trailing
 * tags such as "(L)", "[PT]" or "UHD 4K". Numbers that are part of the name ("Blade Runner 2049",
 * "2073") never count: the year must follow some other text, and lie in 1900..current year.
 */
export function titleYear(name: string | undefined, now = new Date()): number {
  const raw = String(name ?? '');
  // Most titles hold no four digits, or none at the end: nothing to read, without the costly patterns below (a
  // catalogue of tens of thousands of titles is read on every sync and when its language versions are gathered).
  if (!/\d{4}/.test(raw)) return 0;
  const s = stripTrailingTags(raw);
  if (!/\d{4}\s*\)?$/.test(s)) return 0;
  const m = s.match(/\S.*?(?:\s+[-–]\s*|\s*\(\s*|\s+)(\d{4})\s*\)?$/);
  if (!m) return 0;
  // "(2017" without the closing bracket, or "2017)" without the opening one, is not a year tag.
  const tail = s.slice(s.length - m[0].length);
  if (/\(\s*\d{4}\s*$/.test(tail) || (/\d{4}\s*\)$/.test(tail) && !/\(\s*\d{4}\s*\)$/.test(tail))) return 0;
  const y = Number(m[1]);
  return plausible(y, now) ? y : 0;
}

/**
 * Year of a catalogue entry: metadata fields first (in the order given), then the title fallback.
 * The last candidate is treated as the title.
 */
/**
 * Re-checks the year of catalogue entries already stored (possibly parsed by older rules): a stored
 * year in 1900..current year is kept; otherwise the year is re-derived from the title, or cleared (0).
 */
export function normalizeMediaYears<T extends { title: string; year: number }>(items: T[], now = new Date()): T[] {
  let changed = false;
  const out = items.map((it) => {
    if (plausible(it.year, now) || !it.year) return it;
    changed = true;
    return { ...it, year: titleYear(it.title, now) };
  });
  return changed ? out : items;
}

export function extractYear(...candidates: (string | number | undefined)[]): number {
  if (!candidates.length) return 0;
  const now = new Date();
  const title = candidates.length > 1 ? candidates[candidates.length - 1] : undefined;
  const meta = candidates.length > 1 ? candidates.slice(0, -1) : candidates;
  for (const c of meta) { const y = metadataYear(c, now); if (y) return y; }
  return typeof title === 'string' ? titleYear(title, now) : metadataYear(title, now);
}

const SAFE_EXT = /^[a-z0-9]{2,5}$/i;
const genresOf = (genre: string | undefined, category: string | undefined) =>
  [...new Set([...(genre ?? '').split(/[,/|]/), category ?? ''].map((g) => g.trim()).filter(Boolean))];
/**
 * The provider's score out of 10 ("7.4" → "★ 7.4"). Anything else is left out rather than shown as a score: some
 * panels put an age rating ("16") or a 0–100 value in this field, and "★ 16.0" means nothing to a viewer. A perfect
 * 10 is left out too: panels give it to new releases nobody has rated yet (device test: a row of 2026 films at
 * "10.0"), and no averaged score is really 10.
 */
const ratingOf = (r: string | number | undefined) => {
  const n = typeof r === 'number' ? r : typeof r === 'string' && r.trim() ? Number(r.trim().replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 && n < 9.95 ? `★ ${n.toFixed(1)}` : undefined;
};

export function xtreamVodToMedia(creds: XtreamCredentials, streams: readonly XtreamVodStream[], categories: readonly XtreamCategory[]): MediaItem[] {
  const catName = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return streams
    .filter((s) => s && s.stream_id !== undefined && s.name)
    .map((s) => {
      const ext = s.container_extension && SAFE_EXT.test(s.container_extension) ? s.container_extension : 'mp4';
      return {
        id: `xtvod:${s.stream_id}`,
        kind: 'movie' as const,
        title: String(s.name).replace(/\s*\((19|20)\d{2}\)\s*$/, '').trim(),
        year: extractYear(s.year, s.releaseDate, s.releasedate, s.release_date, s.name),
        genres: genresOf(s.genre, catName.get(String(s.category_id))),
        synopsis: s.plot?.trim() ?? '',
        rating: ratingOf(s.rating),
        poster: s.stream_icon || undefined,
        url: xtreamMovieUrl(creds, s.stream_id, ext),
        ...tmdbOf(s.tmdb, s.tmdb_id),
      };
    });
}

export function xtreamSeriesToMedia(series: readonly XtreamSeries[], categories: readonly XtreamCategory[]): MediaItem[] {
  const catName = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return series
    .filter((s) => s && s.series_id !== undefined && s.name)
    .map((s) => ({
      id: `xtseries:${s.series_id}`,
      kind: 'series' as const,
      title: String(s.name).trim(),
      year: extractYear(s.releaseDate, s.release_date, s.name),
      genres: genresOf(s.genre, catName.get(String(s.category_id))),
      synopsis: s.plot?.trim() ?? '',
      rating: ratingOf(s.rating),
      poster: s.cover || undefined,
      credits: s.cast?.trim() || undefined,
      ...tmdbOf(s.tmdb, s.tmdb_id),
    }));
}

/** Flattens get_series_info episodes (object keyed by season, or array of seasons) into NEXUS episodes. */
export function xtreamEpisodes(creds: XtreamCredentials, info: XtreamSeriesInfo): Episode[] {
  const groups = info.episodes ? Object.entries(info.episodes as Record<string, XtreamEpisode[]>) : [];
  const out: Episode[] = [];
  for (const [seasonKey, list] of groups) {
    if (!Array.isArray(list)) continue;
    for (const e of list) {
      if (!e || e.id === undefined) continue;
      const ext = e.container_extension && SAFE_EXT.test(e.container_extension) ? e.container_extension : 'mp4';
      const season = Number(e.season ?? seasonKey) || 1;
      const episode = Number(e.episode_num) || out.filter((x) => x.season === season).length + 1;
      out.push({
        id: `xtep:${e.id}`,
        season,
        episode,
        title: e.title?.trim() || `Episode ${episode}`,
        durationSec: Number(e.info?.duration_secs) || parseDuration(e.info?.duration) || 0,
        url: xtreamEpisodeUrl(creds, e.id, ext),
        ...(text(e.info?.plot ?? e.info?.overview) ? { synopsis: text(e.info?.plot ?? e.info?.overview) } : {}),
        ...(xtreamEpisodeImage(e) ? { thumbnail: xtreamEpisodeImage(e) } : {}),
      });
    }
  }
  return out.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "01:42:10" / "1:42:10" / "95 min" / "95" → seconds (0 when unknown). */
export function parseDuration(v: unknown): number {
  const s = text(typeof v === 'number' ? String(v) : v);
  if (!s) return 0;
  const hms = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (hms) return hms[3] !== undefined ? Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]) : Number(hms[1]) * 3600 + Number(hms[2]) * 60;
  const min = s.match(/^(\d{1,3})\s*(m|min|mins|minutes)?$/i);
  return min ? Number(min[1]) * 60 : 0;
}

/**
 * Normalises a get_vod_info / get_series_info `info` block. Only fields the provider actually sent
 * are returned (nothing is invented); empty strings, "0" ratings and non-http images are dropped.
 */
export function xtreamDetails(raw: XtreamDetailInfo | unknown[] | undefined): MediaDetails {
  if (!raw || Array.isArray(raw) || typeof raw !== 'object') return {};
  const i = raw;
  const out: MediaDetails = {};
  const synopsis = text(i.plot) || text(i.description);
  if (synopsis) out.synopsis = synopsis;
  const name = text(i.name);
  const original = text(i.o_name) || text(i.original_name);
  if (original && original.toLocaleLowerCase() !== name.toLocaleLowerCase()) out.originalTitle = original;
  const genres = text(i.genre).split(/[,/|]/).map((g) => g.trim()).filter(Boolean);
  if (genres.length) out.genres = [...new Set(genres)];
  const release = text(i.releasedate) || text(i.releaseDate) || text(i.release_date);
  if (release) { out.releaseDate = release; const y = metadataYear(release); if (y) out.year = y; }
  const rating = ratingOf(i.rating);
  if (rating) out.rating = rating;
  const duration = Number(i.duration_secs) || parseDuration(i.duration) || (Number(i.episode_run_time) > 0 ? Number(i.episode_run_time) * 60 : 0);
  if (duration > 0) out.durationSec = duration;
  const cast = text(i.cast) || text(i.actors);
  if (cast) out.cast = cast;
  const director = text(i.director);
  if (director) out.director = director;
  const poster = imageUrl(i.movie_image, 'https://image.tmdb.org/t/p/w342') ?? imageUrl(i.cover_big, 'https://image.tmdb.org/t/p/w342') ?? imageUrl(i.cover, 'https://image.tmdb.org/t/p/w342');
  if (poster) out.poster = poster;
  const backdrop = imageUrl(i.backdrop_path, 'https://image.tmdb.org/t/p/w780');
  if (backdrop) out.backdrop = backdrop;
  const h = Number(i.video?.height);
  const codec = text(i.video?.codec_name).toUpperCase().replace(/^H264$/, 'H.264').replace(/^HEVC$|^H265$/, 'HEVC');
  const res = h >= 2000 ? '4K' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h > 0 ? `${h}p` : '';
  const quality = [res, codec].filter(Boolean).join(' · ');
  if (quality) out.quality = quality;
  const trailer = youtubeId(i.youtube_trailer) ?? youtubeId(i.trailer);
  if (trailer) out.trailer = trailer;
  const backdrops = imageUrls(i.backdrop_path, 'https://image.tmdb.org/t/p/w780');
  if (backdrops.length) out.backdrops = backdrops;
  const certification = certificate(i.certification) ?? certificate(i.mpaa_rating) ?? certificate(i.age);
  if (certification) out.certification = certification;
  const tmdb = text(typeof i.tmdb_id === 'number' ? String(i.tmdb_id) : i.tmdb_id);
  if (/^\d{1,10}$/.test(tmdb) && Number(tmdb) > 0) out.tmdbId = tmdb;
  return out;
}

/** Every image candidate of a field (a string or an array of strings), resolved like `imageUrl` and deduplicated. */
export function imageUrls(v: unknown, tmdbBase = TMDB_STILL): string[] {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : [v]) {
    const u = imageUrl(x, tmdbBase);
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

const YOUTUBE_ID = /^[\w-]{11}$/;
/**
 * A YouTube video id from what panels put in `youtube_trailer`: a bare id ("dQw4w9WgXcQ"), a watch URL
 * (youtube.com/watch?v=…), a youtu.be link, an embed / shorts / v/ URL (with or without scheme, www or m.).
 * Anything else (empty, "null", other sites, wrong length) is undefined.
 */
export function youtubeId(v: unknown): string | undefined {
  const s = text(v);
  if (!s) return undefined;
  if (YOUTUBE_ID.test(s)) return s;
  const m = s.match(/^(?:https?:)?(?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|v\/|live\/)|youtu\.be\/)([\w-]{11})(?:[?&#/].*)?$/i);
  return m ? m[1] : undefined;
}

/** An age certificate as written by the provider; empty, "0", "N/A" and long free text are ignored. */
function certificate(v: unknown): string | undefined {
  const s = (typeof v === 'number' && Number.isFinite(v) ? String(v) : text(v)).replace(/\s+/g, ' ');
  if (!s || s.length > 16 || /^(0|n\/?a|null|undefined|none|nr|not rated|unrated|-+)$/i.test(s)) return undefined;
  return s;
}
