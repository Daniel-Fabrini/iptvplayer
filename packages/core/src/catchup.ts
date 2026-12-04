import type { CatchupInfo, CatchupType, Channel, Programme } from './types';

/**
 * Catch-up (replay of past programmes) — data model and URL building only.
 *
 * A channel has catch-up ONLY when its provider declares it:
 * - Xtream: `tv_archive=1` + `tv_archive_duration` (days) → `channel.catchup = { type: 'xtream', days }`.
 * - M3U: `catchup` / `catchup-type` (`default`, `append`, `shift`, `flussonic`, `xc`), `catchup-days`,
 *   `catchup-source`, or `timeshift` (days; implies `shift` when no mode is given).
 * Having a guide never implies catch-up.
 *
 * NOT validated against real providers: URL conventions follow the de-facto formats documented by
 * Kodi's IPTV Simple client and the Xtream Codes panel; providers vary.
 */

const M3U_TYPES: readonly CatchupType[] = ['default', 'append', 'shift', 'flussonic', 'xc'];
/** Some providers write `flussonic-hls`, `fs`, or `xtream`. */
const TYPE_ALIASES: Record<string, CatchupType> = { 'flussonic-hls': 'flussonic', 'flussonic-ts': 'flussonic', fs: 'flussonic', xtream: 'xc', vod: 'default' };
/** Archive length assumed when a playlist declares catch-up without a number of days (conservative). */
export const DEFAULT_CATCHUP_DAYS = 1;
const MAX_DAYS = 60;
const DAY = 86_400_000;

/** Catch-up capability of a channel, or undefined when the provider declares none. */
export function catchupInfo(channel: Pick<Channel, 'catchup' | 'attrs'>): CatchupInfo | undefined {
  if (channel.catchup) return channel.catchup.days > 0 ? channel.catchup : undefined;
  const a = channel.attrs;
  if (!a) return undefined;
  const rawMode = (a['catchup'] ?? a['catchup-type'] ?? '').trim().toLowerCase();
  const timeshift = Number.parseInt(a['timeshift'] ?? a['tvg-rec'] ?? '', 10);
  let type: CatchupType | undefined = (M3U_TYPES as readonly string[]).includes(rawMode) ? (rawMode as CatchupType) : TYPE_ALIASES[rawMode];
  if (!rawMode && Number.isFinite(timeshift) && timeshift > 0) type = 'shift';
  if (!type) return undefined;
  const source = a['catchup-source']?.trim() || undefined;
  if ((type === 'default' || type === 'append') && !source) return undefined; // nothing to build a URL from
  const declared = Number.parseInt(a['catchup-days'] ?? '', 10);
  const days = Number.isFinite(declared) && declared > 0 ? declared : Number.isFinite(timeshift) && timeshift > 0 ? timeshift : DEFAULT_CATCHUP_DAYS;
  return { type, days: Math.min(days, MAX_DAYS), ...(source ? { source } : {}) };
}

/**
 * Whether `programme` can be replayed at `now`: the channel declares catch-up, the programme has
 * started (ended or on air), and it started within the archive window. Future programmes never qualify.
 */
export function isCatchupAvailable(channel: Pick<Channel, 'catchup' | 'attrs'>, programme: Pick<Programme, 'start' | 'stop'>, now: number): boolean {
  const info = catchupInfo(channel);
  if (!info) return false;
  if (!(programme.start < now) || !(programme.stop > programme.start)) return false;
  return programme.start >= now - info.days * DAY;
}

/** Calendar parts of `ms` in `tz` (IANA), falling back to UTC for unknown zones. */
export function zonedParts(ms: number, tz?: string): { Y: string; m: string; d: string; H: string; M: string; S: string } {
  const utc = () => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return { Y: String(d.getUTCFullYear()), m: p(d.getUTCMonth() + 1), d: p(d.getUTCDate()), H: p(d.getUTCHours()), M: p(d.getUTCMinutes()), S: p(d.getUTCSeconds()) };
  };
  if (!tz || /^(utc|gmt|z)$/i.test(tz)) return utc();
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '00';
    return { Y: get('year'), m: get('month'), d: get('day'), H: get('hour'), M: get('minute'), S: get('second') };
  } catch {
    return utc();
  }
}

/**
 * Replaces catch-up placeholders. Times are Unix seconds unless noted.
 * `{utc}` `{start}` `${start}` start · `{utcend}` `{end}` `${end}` end · `{lutc}` `${now}` `${timestamp}` now ·
 * `{duration}` `${duration}` seconds (`{duration:60}` → minutes) · `{offset}` `${offset}` now − start ·
 * `{Y}{m}{d}{H}{M}{S}` start in the provider time zone (UTC by default).
 */
export function fillCatchupTemplate(template: string, start: number, stop: number, now: number, tz?: string): string {
  const s = Math.floor(start / 1000), e = Math.floor(stop / 1000), n = Math.floor(now / 1000);
  const dur = Math.max(0, e - s);
  const parts = zonedParts(start, tz);
  return template
    .replace(/\$\{start\}|\{utc\}|\{start\}/g, String(s))
    .replace(/\$\{end\}|\{utcend\}|\{end\}/g, String(e))
    .replace(/\$\{now\}|\$\{timestamp\}|\{lutc\}/g, String(n))
    .replace(/\$\{offset\}|\{offset\}/g, String(Math.max(0, n - s)))
    .replace(/\{duration:(\d+)\}/g, (_, div: string) => String(Math.floor(dur / Math.max(1, Number(div)))))
    .replace(/\$\{duration\}|\{duration\}/g, String(dur))
    .replace(/\{([YmdHMS])\}/g, (_, k: keyof typeof parts) => parts[k]);
}

const withQuery = (url: string, query: string) => {
  const hash = url.indexOf('#');
  const [base, frag] = hash >= 0 ? [url.slice(0, hash), url.slice(hash)] : [url, ''];
  return `${base}${base.includes('?') ? '&' : '?'}${query.replace(/^[?&]/, '')}${frag}`;
};

/** Parses an Xtream live URL: `{server}/live/{user}/{pass}/{id}.{ext}` or `{server}/{user}/{pass}/{id}`. */
export function parseXtreamLiveUrl(url: string): { server: string; username: string; password: string; streamId: string } | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  const seg = u.pathname.split('/').filter(Boolean);
  const live = seg[0] === 'live' ? seg.slice(1) : seg;
  if (live.length !== 3) return undefined;
  const id = live[2]!.replace(/\.[a-z0-9]+$/i, '');
  if (!/^\d+$/.test(id)) return undefined;
  const dec = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
  return { server: `${u.protocol}//${u.host}`, username: dec(live[0]!), password: dec(live[1]!), streamId: id };
}

/** Xtream timeshift URLs: `/timeshift/...` (primary) and `streaming/timeshift.php` (alternative). */
export function xtreamTimeshiftUrls(liveUrl: string, start: number, stop: number, tz?: string): string[] {
  const x = parseXtreamLiveUrl(liveUrl);
  if (!x) return [];
  const minutes = Math.max(1, Math.ceil((stop - start) / 60_000));
  const p = zonedParts(start, tz);
  const startStr = `${p.Y}-${p.m}-${p.d}:${p.H}-${p.M}`;
  const enc = encodeURIComponent;
  const q = new URLSearchParams({ username: x.username, password: x.password, stream: x.streamId, start: startStr, duration: String(minutes) });
  return [
    `${x.server}/timeshift/${enc(x.username)}/${enc(x.password)}/${minutes}/${startStr}/${x.streamId}.ts`,
    `${x.server}/streaming/timeshift.php?${q}`,
  ];
}

function flussonicUrl(url: string, start: number, stop: number): string | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  const s = Math.floor(start / 1000), dur = Math.max(0, Math.floor((stop - start) / 1000));
  const path = u.pathname;
  let next: string;
  const m3u8 = path.match(/^(.*\/)([\w-]+)\.m3u8$/);
  if (m3u8) {
    const [, dir, name] = m3u8;
    next = name === 'index' || name === 'video' || name === 'mono' ? `${dir}${name}-${s}-${dur}.m3u8` : `${dir}archive-${s}-${dur}.m3u8`;
  } else if (/\/mpegts$/.test(path)) {
    next = path.replace(/\/mpegts$/, `/timeshift_abs-${s}.ts`);
  } else {
    next = `${path.replace(/\/$/, '')}/archive-${s}-${dur}.m3u8`;
  }
  u.pathname = next;
  return u.toString();
}

/**
 * Every URL that may replay `programme` (primary first), or [] when catch-up is unavailable.
 * `baseUrl` defaults to the channel URL; pass another when the playable URL differs (e.g. a resolved redirect).
 * The result embeds the provider's credentials when the channel URL does: never log it.
 */
export function catchupUrls(channel: Pick<Channel, 'catchup' | 'attrs' | 'url'>, programme: Pick<Programme, 'start' | 'stop'>, now: number, baseUrl: string = channel.url): string[] {
  const info = catchupInfo(channel);
  if (!info || !isCatchupAvailable(channel, programme, now)) return [];
  const { start, stop } = programme;
  switch (info.type) {
    case 'xtream':
    case 'xc':
      return xtreamTimeshiftUrls(baseUrl, start, stop, info.tz);
    case 'default':
      return info.source ? [fillCatchupTemplate(info.source, start, stop, now, info.tz)] : [];
    case 'append':
      return info.source ? [`${baseUrl}${fillCatchupTemplate(info.source, start, stop, now, info.tz)}`] : [];
    case 'shift':
      return [withQuery(baseUrl, fillCatchupTemplate('utc={utc}&lutc={lutc}', start, stop, now))];
    case 'flussonic': {
      const u = flussonicUrl(baseUrl, start, stop);
      return u ? [u] : [];
    }
  }
}

/** Primary replay URL, or undefined. See catchupUrls. */
export function catchupUrl(channel: Pick<Channel, 'catchup' | 'attrs' | 'url'>, programme: Pick<Programme, 'start' | 'stop'>, now: number, baseUrl?: string): string | undefined {
  return catchupUrls(channel, programme, now, baseUrl)[0];
}

/** Why a programme can or cannot be replayed (the UI explains each case). */
export type CatchupAvailability =
  | { status: 'available'; days: number }
  /** Not started yet: nothing to replay. */
  | { status: 'future' }
  /** The provider declares no catch-up for this channel. */
  | { status: 'no-catchup' }
  /** Started before the archive window (`days`). */
  | { status: 'outside-window'; days: number };

/** Same rule as isCatchupAvailable, with the reason when it is not. */
export function catchupAvailability(channel: Pick<Channel, 'catchup' | 'attrs'>, programme: Pick<Programme, 'start' | 'stop'>, now: number): CatchupAvailability {
  if (!(programme.start < now)) return { status: 'future' };
  const info = catchupInfo(channel);
  if (!info) return { status: 'no-catchup' };
  return isCatchupAvailable(channel, programme, now) ? { status: 'available', days: info.days } : { status: 'outside-window', days: info.days };
}
