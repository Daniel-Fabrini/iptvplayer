import type { Channel } from './types';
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
  constructor(private readonly creds: XtreamCredentials, private readonly opts: FetchOptions = {}) {}

  private async getJson<T>(action?: XtreamAction, params?: Record<string, string | number>): Promise<T> {
    const text = await decodePayload(await fetchBytes(xtreamApiUrl(this.creds, action, params), this.opts));
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new SourceError('invalid', 'The server did not return an Xtream Codes API response. Check the server address.');
    }
  }

  /** Validates credentials and returns the account state. Throws SourceError('auth' | 'expired'). */
  async login(): Promise<XtreamAccount> {
    const r = await this.getJson<{ user_info?: XtreamUserInfo; server_info?: XtreamServerInfo } | unknown[]>();
    if (Array.isArray(r) || !r || typeof r !== 'object' || !('user_info' in r) || !r.user_info) {
      throw new SourceError('auth', 'The username or password was not accepted.');
    }
    const u = r.user_info;
    if (String(u.auth ?? '1') === '0') throw new SourceError('auth', 'The username or password was not accepted.');
    const exp = u.exp_date ? Number(u.exp_date) * 1000 : undefined;
    const status = String(u.status ?? 'Active');
    if (status.toLowerCase() !== 'active') throw new SourceError('expired', `The provider reports this account as "${status}".`);
    if (exp && exp < Date.now()) throw new SourceError('expired', 'This provider account has expired.');
    return {
      username: u.username,
      status,
      expiresAt: exp,
      isTrial: String(u.is_trial) === '1',
      activeConnections: Number(u.active_cons) || 0,
      maxConnections: Number(u.max_connections) || 0,
      outputFormats: Array.isArray(u.allowed_output_formats) ? u.allowed_output_formats : [],
      message: typeof u.message === 'string' && u.message.trim() ? u.message.trim().slice(0, 200) : undefined,
    };
  }

  async liveCategories(): Promise<XtreamCategory[]> {
    const r = await this.getJson<unknown>('get_live_categories');
    return Array.isArray(r) ? (r as XtreamCategory[]) : [];
  }

  async liveStreams(): Promise<XtreamLiveStream[]> {
    const r = await this.getJson<unknown>('get_live_streams');
    if (!Array.isArray(r)) throw new SourceError('invalid', 'Unexpected response for the live channel list.');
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

  /** Imports live channels. Prefers HLS output when the account allows it (playable on every platform). */
  async liveChannels(account?: XtreamAccount): Promise<Channel[]> {
    const [cats, streams] = await Promise.all([this.liveCategories(), this.liveStreams()]);
    const ext = !account || account.outputFormats.length === 0 || account.outputFormats.includes('m3u8') ? 'm3u8' : 'ts';
    return xtreamStreamsToChannels(this.creds, streams, cats, ext);
  }
}

export function xtreamStreamsToChannels(
  creds: XtreamCredentials, streams: readonly XtreamLiveStream[], categories: readonly XtreamCategory[], ext: 'm3u8' | 'ts' = 'm3u8',
): Channel[] {
  const catName = new Map(categories.map((c) => [String(c.category_id), c.category_name]));
  return streams
    .filter((s) => s && s.stream_id !== undefined && s.name)
    .map((s) => {
      const num = Number(s.num);
      return {
        key: `xt:${s.stream_id}`,
        epgId: s.epg_channel_id ?? '',
        name: String(s.name).trim(),
        number: Number.isFinite(num) && num > 0 ? num : undefined,
        logo: s.stream_icon || undefined,
        group: catName.get(String(s.category_id)) ?? 'Uncategorized',
        url: xtreamLiveUrl(creds, s.stream_id, ext),
        attrs: { 'xtream-stream-id': String(s.stream_id), ...(Number(s.tv_archive) ? { catchup: 'xc', 'catchup-days': String(s.tv_archive_duration ?? '') } : {}) },
      };
    });
}
