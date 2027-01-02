import type { Channel } from './types';
import { normalizeChannelName } from './epg';
import { SourceError, toSourceError, type FetchLike, type SourceErrorCode } from './net';

/**
 * "Test my list" building blocks: pure, platform-neutral, tested with fake fetches.
 * Principle: a provider failure is never blamed on the player; when we cannot tell, we say so.
 */

// ---------------------------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------------------------

export const REDACTED = '•••';

export interface RedactOptions {
  /** Literal secrets to hide wherever they appear (username, password, tokens). */
  secrets?: readonly string[];
  /** Also hide host names (and ports) of URLs. */
  hideHost?: boolean;
}

const STREAM_PATH_ROOTS = new Set(['live', 'movie', 'series', 'timeshift']);

/** Redacts one URL: user-info, every query value, Xtream credential path segments and known secrets. */
export function redactUrl(url: string, opts: RedactOptions = {}): string {
  let u: URL;
  try { u = new URL(url); } catch { return redactSecrets(url, opts.secrets); }
  const secrets = (opts.secrets ?? []).filter((s) => s.length >= 2);
  const host = opts.hideHost ? REDACTED : u.host;
  const auth = u.username || u.password ? `${REDACTED}@` : '';
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const segs = u.pathname.split('/');
  const out = segs.map((seg, i) => {
    const d = dec(seg);
    if (seg && secrets.some((s) => d === s)) return REDACTED;
    // /live/{user}/{pass}/… and /timeshift/{user}/{pass}/…
    const root = segs[1];
    if (root && STREAM_PATH_ROOTS.has(root) && (i === 2 || i === 3) && segs.length > 4) return REDACTED;
    return seg;
  }).join('/');
  const query = [...u.searchParams.keys()].length ? `?${[...new Set(u.searchParams.keys())].map((k) => `${k}=${REDACTED}`).join('&')}` : '';
  return redactSecrets(`${u.protocol}//${auth}${host}${out}${query}${u.hash ? '#' + REDACTED : ''}`, secrets);
}

function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of [...secrets].filter((x) => x.length >= 2).sort((a, b) => b.length - a.length)) {
    out = out.split(s).join(REDACTED);
    const enc = encodeURIComponent(s);
    if (enc !== s) out = out.split(enc).join(REDACTED);
  }
  return out;
}

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;

/** Redacts every URL in free text, then any remaining literal secret. */
export function redactText(text: string, opts: RedactOptions = {}): string {
  return redactSecrets(text.replace(URL_IN_TEXT, (m) => redactUrl(m, opts)), opts.secrets);
}

// ---------------------------------------------------------------------------------------------
// Playlist statistics and sampling
// ---------------------------------------------------------------------------------------------

const UNSUPPORTED_SCHEMES = /^(rtmp[a-z]*|rtsp|udp|rtp|mms[a-z]*|srt|igmp):/i;
export const isHttpUrl = (url: string) => /^https?:\/\/[^\s/]+/i.test(url);
export const isUnsupportedScheme = (url: string) => UNSUPPORTED_SCHEMES.test(url);

export interface ChannelStats {
  total: number;
  /** Not a valid http(s) URL (includes unsupported schemes). */
  withoutHttpUrl: number;
  /** rtmp://, udp://, rtsp://… — need a player that supports them. */
  unsupportedScheme: number;
  /** Channels that duplicate another (same normalised name + group, or same URL). */
  duplicates: number;
  groups: number;
}

export function channelStats(channels: readonly Pick<Channel, 'name' | 'group' | 'url'>[]): ChannelStats {
  const names = new Set<string>();
  const urls = new Set<string>();
  let withoutHttpUrl = 0, unsupportedScheme = 0, duplicates = 0;
  for (const c of channels) {
    if (!isHttpUrl(c.url)) withoutHttpUrl++;
    if (isUnsupportedScheme(c.url)) unsupportedScheme++;
    const n = `${c.group.toLowerCase()}\u0000${normalizeChannelName(c.name)}`;
    if (names.has(n) || urls.has(c.url)) duplicates++;
    names.add(n);
    urls.add(c.url);
  }
  return { total: channels.length, withoutHttpUrl, unsupportedScheme, duplicates, groups: new Set(channels.map((c) => c.group)).size };
}

/**
 * Up to `max` channels stratified across groups (round-robin over groups, in playlist order) —
 * deterministic, so two runs test the same streams.
 */
export function sampleChannels<T extends Pick<Channel, 'group'>>(channels: readonly T[], max = 20): T[] {
  const byGroup = new Map<string, T[]>();
  for (const c of channels) { const g = byGroup.get(c.group); if (g) g.push(c); else byGroup.set(c.group, [c]); }
  const lists = [...byGroup.values()];
  // Quotas: one slot per group per round while groups still have channels.
  const quota = lists.map(() => 0);
  for (let given = 0, progress = true; given < max && progress;) {
    progress = false;
    for (let i = 0; i < lists.length && given < max; i++) {
      if (quota[i]! < lists[i]!.length) { quota[i]!++; given++; progress = true; }
    }
  }
  // Evenly spaced picks inside each group (not always the first rows).
  const out: T[] = [];
  lists.forEach((l, i) => {
    const q = quota[i]!;
    for (let k = 0; k < q; k++) out.push(l[Math.floor((k * l.length) / q)]!);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Network probes
// ---------------------------------------------------------------------------------------------

/** Runs `fn` over `items` with at most `limit` in flight. Stops starting new work when `signal` aborts. */
export async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export type ContentKind = 'hls' | 'ts' | 'other-media' | 'unknown';

/** Recognises what the first bytes of a stream are: HLS playlist, MPEG-TS (sync byte 0x47), other media, or unknown. */
export function classifyStreamBytes(bytes: Uint8Array, contentType = ''): ContentKind {
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).replace(/^﻿/, '').trimStart();
  if (head.startsWith('#EXTM3U')) return 'hls';
  if (bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47)) return 'ts';
  const ascii = (from: number, n: number) => String.fromCharCode(...bytes.subarray(from, from + n));
  if (ascii(0, 3) === 'FLV' || ascii(4, 4) === 'ftyp' || ascii(0, 4) === '\u001aEß£' /* Matroska */ || ascii(0, 3) === 'ID3') return 'other-media';
  if (/^(video|audio)\//i.test(contentType) && !/mpegurl/i.test(contentType)) return 'other-media';
  if (/mpegurl/i.test(contentType) && head.startsWith('#')) return 'hls';
  return 'unknown';
}

export type ProbeOutcome =
  | 'hls' | 'ts' | 'other-media'   // playable formats (as far as a probe can tell)
  | 'unknown-content'              // answered, but not a recognised stream
  | 'auth' | 'not-found' | 'server' | 'http-error'   // provider answered with an error
  | 'network' | 'timeout'          // no answer (offline, DNS, CORS, slow)
  | 'unsupported-scheme';          // rtmp/udp/… not testable here

export interface ProbeResult {
  outcome: ProbeOutcome;
  status?: number;
  contentType?: string;
  ms?: number;
}

export interface ProbeOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Max bytes read before aborting the download. */
  maxBytes?: number;
  now?: () => number;
}

/**
 * Lightweight stream probe: GET with a Range header, read only the first bytes, then abort.
 * Never downloads a whole stream. The URL is never put in the result.
 */
export async function probeStream(url: string, { fetch: f = globalThis.fetch.bind(globalThis), timeoutMs = 8000, signal, maxBytes = 2048, now = () => Date.now() }: ProbeOptions = {}): Promise<ProbeResult> {
  if (!isHttpUrl(url)) return { outcome: isUnsupportedScheme(url) ? 'unsupported-scheme' : 'http-error' };
  if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  const t0 = now();
  try {
    const res = await f(url, { signal: ctrl.signal, headers: { Range: `bytes=0-${maxBytes - 1}` } });
    const ms = now() - t0;
    const contentType = res.headers.get('content-type') ?? undefined;
    const status = res.status;
    if (status === 401 || status === 403) return { outcome: 'auth', status, ms };
    if (status === 404 || status === 410) return { outcome: 'not-found', status, ms };
    if (status >= 500 || status === 429) return { outcome: 'server', status, ms };
    if (!res.ok) return { outcome: 'http-error', status, ms };
    const bytes = await readFirstBytes(res, maxBytes);
    ctrl.abort(); // stop the (possibly endless) live download
    const kind = classifyStreamBytes(bytes, contentType);
    return { outcome: kind === 'unknown' ? 'unknown-content' : kind, status, contentType, ms };
  } catch {
    if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
    return { outcome: timedOut ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function readFirstBytes(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer()).subarray(0, max);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    while (n < max) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      n += value.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(n, max));
  let o = 0;
  for (const c of chunks) { const part = c.subarray(0, out.length - o); out.set(part, o); o += part.length; if (o >= out.length) break; }
  return out;
}

export interface LatencyResult {
  /** Median of the successful samples, ms. */
  medianMs?: number;
  samples: number[];
  /** HTTP status of the last answer (any status counts as "reachable"). */
  status?: number;
  error?: SourceErrorCode;
}

/** Measures round-trip time `n` times (any HTTP answer, even 404, proves the server is reachable). */
export async function measureLatency(url: string, { fetch: f = globalThis.fetch.bind(globalThis), n = 3, timeoutMs = 8000, signal, now = () => Date.now() }: ProbeOptions & { n?: number } = {}): Promise<LatencyResult> {
  const samples: number[] = [];
  let status: number | undefined;
  let error: SourceErrorCode | undefined;
  for (let i = 0; i < n; i++) {
    if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    const t0 = now();
    try {
      const res = await f(url, { signal: ctrl.signal, headers: { Range: 'bytes=0-0' } });
      samples.push(now() - t0);
      status = res.status;
      res.body?.cancel().catch(() => {});
    } catch (e) {
      if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
      error = timedOut ? 'network' : toSourceError(e).code === 'unknown' ? 'network' : toSourceError(e).code;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  return { medianMs: median(samples), samples, status, ...(samples.length ? {} : { error: error ?? 'network' }) };
}

export function median(values: readonly number[]): number | undefined {
  if (!values.length) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
}

// ---------------------------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------------------------

export type VerdictCategory = 'provider' | 'playlist' | 'auth' | 'connectivity' | 'player' | 'inconclusive';

export type VerdictCode =
  | 'device-offline' | 'all-requests-failed'
  | 'server-error' | 'server-not-found' | 'streams-failing' | 'streams-denied' | 'epg-unreachable' | 'epg-no-current-programmes'
  | 'not-a-playlist' | 'playlist-empty' | 'invalid-urls' | 'duplicates' | 'epg-low-match'
  | 'credentials-rejected' | 'account-expired' | 'connection-limit'
  | 'unsupported-scheme' | 'unknown-content'
  | 'streams-unreachable' | 'no-streams-tested' | 'unknown-error';

export interface Verdict {
  category: VerdictCategory;
  code: VerdictCode;
  severity: 'error' | 'warning' | 'info';
  params?: Record<string, number | string>;
}

/** Everything a diagnostic run observed. Undefined = the step did not run. */
export interface DiagnosticFacts {
  /** navigator.onLine === false at the time of the test. */
  deviceOffline?: boolean;
  server?: { reachable: boolean; error?: SourceErrorCode; status?: number; latencyMs?: number };
  login?: { ok: boolean; error?: SourceErrorCode; activeConnections?: number; maxConnections?: number };
  playlist?: { ok: boolean; error?: SourceErrorCode };
  stats?: ChannelStats;
  probes?: ProbeResult[];
  epg?: { reachable: boolean; error?: SourceErrorCode; programmes?: number; matchedPercent?: number; matchedWithNow?: number; matched?: number };
}

const isNoAnswer = (code?: SourceErrorCode) => code === 'network';

/**
 * Turns observations into categorised verdicts (empty list = no problem found).
 * Server/HTTP errors are always the provider's; formats only blame the player when the server
 * answered successfully with something we cannot play; when every request got no answer at all,
 * the result is connectivity/inconclusive rather than a guess.
 */
export function diagnose(f: DiagnosticFacts): Verdict[] {
  const out: Verdict[] = [];
  const add = (category: VerdictCategory, code: VerdictCode, severity: Verdict['severity'], params?: Verdict['params']) => out.push({ category, code, severity, ...(params ? { params } : {}) });

  if (f.deviceOffline) { add('connectivity', 'device-offline', 'error'); return out; }

  const answered = (s?: { ok: boolean; error?: SourceErrorCode }) => (s === undefined ? undefined : s.ok || !isNoAnswer(s.error));
  const answers = [f.server?.reachable, answered(f.login), answered(f.playlist),
    ...(f.probes ?? []).filter((p) => p.outcome !== 'unsupported-scheme').map((p) => p.outcome !== 'network' && p.outcome !== 'timeout'), f.epg?.reachable];
  const tried = answers.filter((a) => a !== undefined);
  if (tried.length > 0 && tried.every((a) => a === false)) { add('connectivity', 'all-requests-failed', 'error'); return out; }

  const serverErr = [f.server?.error, f.login?.error, f.playlist?.error];
  if (serverErr.includes('server')) add('provider', 'server-error', 'error');
  if (f.playlist?.error === 'not-found' || f.login?.error === 'not-found') add('provider', 'server-not-found', 'error');
  if (f.login?.error === 'auth' || f.playlist?.error === 'auth') add('auth', 'credentials-rejected', 'error');
  if (f.login?.error === 'expired') add('auth', 'account-expired', 'error');
  if (f.playlist?.error === 'invalid-playlist' || f.login?.error === 'invalid-playlist') add('playlist', 'not-a-playlist', 'error');
  if (f.playlist?.error === 'empty') add('playlist', 'playlist-empty', 'error');
  if (f.playlist?.error === 'unknown' || f.login?.error === 'unknown') add('inconclusive', 'unknown-error', 'warning');

  if (f.stats) {
    const badUrls = f.stats.withoutHttpUrl - f.stats.unsupportedScheme;
    if (badUrls > 0) add('playlist', 'invalid-urls', 'warning', { count: badUrls });
    if (f.stats.unsupportedScheme > 0) add('player', 'unsupported-scheme', 'warning', { count: f.stats.unsupportedScheme });
    if (f.stats.duplicates > 0) add('playlist', 'duplicates', 'info', { count: f.stats.duplicates });
  }

  const probes = f.probes ?? [];
  const tested = probes.filter((p) => p.outcome !== 'unsupported-scheme');
  if (f.probes && tested.length === 0 && (f.playlist?.ok || f.login?.ok)) add('inconclusive', 'no-streams-tested', 'info');
  if (tested.length) {
    const count = (o: ProbeOutcome[]) => tested.filter((p) => o.includes(p.outcome)).length;
    const failing = count(['not-found', 'server', 'http-error']);
    const denied = count(['auth']);
    const noAnswer = count(['network', 'timeout']);
    const unknown = count(['unknown-content']);
    const total = tested.length;
    if (failing > 0) add('provider', 'streams-failing', failing * 2 >= total ? 'error' : 'warning', { count: failing, total });
    if (denied > 0) {
      const limit = f.login?.maxConnections && f.login.activeConnections !== undefined && f.login.activeConnections >= f.login.maxConnections;
      add(limit ? 'auth' : 'provider', limit ? 'connection-limit' : 'streams-denied', denied * 2 >= total ? 'error' : 'warning', { count: denied, total });
    }
    if (noAnswer > 0) add('inconclusive', 'streams-unreachable', noAnswer * 2 >= total ? 'error' : 'warning', { count: noAnswer, total });
    if (unknown > 0) add('player', 'unknown-content', 'warning', { count: unknown, total });
  }

  if (f.epg) {
    if (!f.epg.reachable) add(isNoAnswer(f.epg.error) ? 'inconclusive' : 'provider', 'epg-unreachable', 'warning');
    else {
      if (f.epg.matchedPercent !== undefined && f.epg.matchedPercent < 50) add('playlist', 'epg-low-match', 'warning', { percent: Math.round(f.epg.matchedPercent) });
      if (f.epg.matched && f.epg.matched > 0 && (f.epg.matchedWithNow ?? 0) === 0) add('provider', 'epg-no-current-programmes', 'warning');
    }
  }
  return out;
}
