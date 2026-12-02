/**
 * Xtream Codes-compatible API helpers (URL builders + response types).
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
  status: string;
  exp_date: string | null;
  is_trial: string;
  active_cons: string;
  max_connections: string;
  allowed_output_formats: string[];
}

export interface XtreamLiveStream {
  num: number;
  name: string;
  stream_id: number;
  stream_icon: string;
  epg_channel_id: string | null;
  category_id: string;
  tv_archive: number;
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
