import {
  SourceError, XtreamClient, channelStats, decodePayload, diagnose, fetchBytes, isUnsupportedScheme, mapConcurrent, measureLatency,
  parseM3U, probeStream, REDACTED, redactText, sampleChannels, toSourceError, xtreamXmltvUrl,
  type Channel, type ChannelStats, type DiagnosticFacts, type FetchLike, type LatencyResult, type ProbeOutcome, type SourceErrorCode, type SourceErrorInfo,
  type SourceRecord, type SourceSecret, type Verdict,
} from '@nexus/core';
import { headerGuideUrl, looksLikeM3U, type SourceManager } from '../sources/SourceManager';
import { channelPrefs } from './channelPrefs';

/**
 * "Test my list": a step-by-step, read-only check of one source. Nothing is written; results describe
 * this moment only. At most `concurrency` requests run at once, each with its own timeout, and the
 * whole run can be cancelled. Stream checks read a few bytes of at most `sampleSize` channels sampled
 * across groups; they never download a whole stream.
 */

export type StepId = 'server' | 'login' | 'playlist' | 'channels' | 'streams' | 'epg' | 'lastSync';
export type StepState = 'pending' | 'running' | 'ok' | 'warn' | 'fail' | 'skipped';
export const STEP_ORDER: readonly StepId[] = ['server', 'login', 'playlist', 'channels', 'streams', 'epg', 'lastSync'];

export interface ProbeRow { name: string; group: string; outcome: ProbeOutcome; status?: number; ms?: number }

export interface DiagnosticRun {
  running: boolean;
  cancelled?: boolean;
  startedAt: number;
  finishedAt?: number;
  steps: Record<StepId, StepState>;
  latency?: LatencyResult;
  login?: { ok: boolean; error?: SourceErrorCode; info?: SourceErrorInfo; status?: string; expiresAt?: number; maxConnections?: number; activeConnections?: number };
  playlist?: { ok: boolean; error?: SourceErrorCode; info?: SourceErrorInfo; from: 'download' | 'file' | 'stored' };
  stats?: ChannelStats;
  probes?: ProbeRow[];
  epg?: { configured: boolean; reachable?: boolean; status?: number; error?: SourceErrorCode; programmes?: number; matched?: number; matchedPercent?: number; matchedWithNow?: number };
  lastSyncAt?: number;
  verdicts?: Verdict[];
  /** Set when the run itself failed unexpectedly (bug, storage). */
  error?: string;
}

export interface DiagnosticOptions {
  fetch?: FetchLike;
  signal?: AbortSignal;
  now?: () => number;
  /** navigator.onLine at start (false = offline). */
  online?: boolean;
  timeoutMs?: number;
  probeTimeoutMs?: number;
  concurrency?: number;
  sampleSize?: number;
  onUpdate?: (run: DiagnosticRun) => void;
}

const PLAYABLE: readonly ProbeOutcome[] = ['hls', 'ts', 'other-media'];
const codeOf = (e: unknown): SourceErrorCode => toSourceError(e).code;
const isCancel = (e: unknown, signal?: AbortSignal) => !!signal?.aborted || (e instanceof SourceError && e.code === 'cancelled');
const originOf = (url: string) => { try { return `${new URL(url).origin}/`; } catch { return undefined; } };

export async function runDiagnostics(manager: SourceManager, sourceId: string, opts: DiagnosticOptions = {}): Promise<DiagnosticRun> {
  const now = opts.now ?? Date.now;
  const f = opts.fetch ?? manager.fetcher ?? globalThis.fetch.bind(globalThis);
  const { signal } = opts;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const probeTimeoutMs = opts.probeTimeoutMs ?? 8000;
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 4));
  const run: DiagnosticRun = {
    running: true, startedAt: now(),
    steps: Object.fromEntries(STEP_ORDER.map((s) => [s, 'pending'])) as Record<StepId, StepState>,
  };
  const emit = () => opts.onUpdate?.({ ...run, steps: { ...run.steps } });
  const step = (id: StepId, state: StepState) => { run.steps[id] = state; emit(); };
  const facts: DiagnosticFacts = {};
  if (opts.online === false) facts.deviceOffline = true;
  emit();

  try {
    const r = await manager.get(sourceId);
    if (!r) throw new SourceError('invalid', 'This source no longer exists.', undefined, { code: 'invalid-input', reason: 'source-missing' });
    const secret = await manager.connectionFor(sourceId);
    const fetchOpts = { fetch: f, signal, timeoutMs };
    let list: Channel[] | undefined;
    let header: Record<string, string> = {};

    // 1. Server reachable (latency: median of 3).
    const base = secret?.type === 'xtream' ? originOf(/^https?:\/\//i.test(secret.server) ? secret.server : `http://${secret.server}`)
      : secret?.type === 'm3u-url' ? originOf(secret.url) : undefined;
    if (!base) step('server', 'skipped');
    else {
      step('server', 'running');
      run.latency = await measureLatency(base, { fetch: f, n: 3, timeoutMs: probeTimeoutMs, signal, now });
      const reachable = run.latency.samples.length > 0;
      facts.server = { reachable, error: run.latency.error, status: run.latency.status, latencyMs: run.latency.medianMs };
      if (reachable && (run.latency.status ?? 0) >= 500) facts.server.error = 'server';
      step('server', reachable ? ((run.latency.status ?? 0) >= 500 ? 'warn' : 'ok') : 'fail');
    }

    // 2. Account login (Xtream) and 3. channel list.
    let client: XtreamClient | undefined;
    if (secret?.type === 'xtream') {
      step('login', 'running');
      client = new XtreamClient(secret, { ...fetchOpts, now });
      try {
        const acc = await client.login();
        run.login = { ok: true, status: acc.status, expiresAt: acc.expiresAt, maxConnections: acc.maxConnections, activeConnections: acc.activeConnections };
        facts.login = { ok: true, maxConnections: acc.maxConnections, activeConnections: acc.activeConnections };
        step('login', 'ok');
        step('playlist', 'running');
        try {
          list = await client.liveChannels(acc);
          run.playlist = { ok: true, from: 'download' };
          if (!list.length) { run.playlist = { ok: false, error: 'empty', from: 'download' }; facts.playlist = { ok: false, error: 'empty' }; }
          else facts.playlist = { ok: true };
        } catch (e) {
          if (isCancel(e, signal)) throw e;
          run.playlist = { ok: false, error: codeOf(e), info: toSourceError(e).toInfo(), from: 'download' };
          facts.playlist = { ok: false, error: codeOf(e) };
        }
      } catch (e) {
        if (isCancel(e, signal)) throw e;
        run.login = { ok: false, error: codeOf(e), info: toSourceError(e).toInfo() };
        facts.login = { ok: false, error: codeOf(e) };
        step('login', 'fail');
      }
    } else {
      step('login', 'skipped');
      step('playlist', 'running');
      if (secret?.type === 'm3u-url') {
        try {
          const text = await decodePayload(await fetchBytes(secret.url, fetchOpts));
          if (!looksLikeM3U(text)) throw new SourceError('invalid', 'The address did not return an M3U playlist.', undefined, { reason: 'not-m3u' });
          const parsed = parseM3U(text);
          header = parsed.header;
          list = parsed.channels;
          run.playlist = list.length ? { ok: true, from: 'download' } : { ok: false, error: 'empty', from: 'download' };
          facts.playlist = list.length ? { ok: true } : { ok: false, error: 'empty' };
        } catch (e) {
          if (isCancel(e, signal)) throw e;
          run.playlist = { ok: false, error: codeOf(e), info: toSourceError(e).toInfo(), from: 'download' };
          facts.playlist = { ok: false, error: codeOf(e) };
        }
      } else {
        list = await manager.channels(sourceId);
        run.playlist = { ok: list.length > 0, from: 'file', ...(list.length ? {} : { error: 'empty' as const }) };
      }
    }
    if (run.steps.playlist !== 'skipped') step('playlist', run.playlist?.ok ? 'ok' : run.login?.ok === false ? 'skipped' : 'fail');

    // Couldn't download now: check the list from the last successful update instead.
    if (!list?.length && secret?.type !== 'm3u-file' && r.lastSyncAt) {
      const stored = await manager.channels(sourceId);
      if (stored.length) { list = stored; run.playlist = { ok: false, error: run.playlist?.error ?? run.login?.error, info: run.playlist?.info ?? run.login?.info, from: 'stored' }; emit(); }
    }

    // 4. Channel check: counts, invalid addresses, duplicates.
    if (!list?.length) step('channels', 'skipped');
    else {
      run.stats = channelStats(list);
      facts.stats = run.stats;
      step('channels', run.stats.withoutHttpUrl > 0 ? 'warn' : 'ok');
    }

    // 5. A sample of streams (≤ sampleSize, stratified across groups), ≤ 4 at a time.
    if (!list?.length) step('streams', 'skipped');
    else {
      step('streams', 'running');
      const sample = sampleChannels(list, opts.sampleSize ?? 20);
      run.probes = [];
      const results = await mapConcurrent(sample, concurrency, async (c) => {
        const res = isUnsupportedScheme(c.url) ? { outcome: 'unsupported-scheme' as const } : await probeStream(c.url, { fetch: f, timeoutMs: probeTimeoutMs, signal, now });
        run.probes = [...(run.probes ?? []), { name: c.name, group: c.group, ...res }];
        emit();
        return res;
      }, signal);
      facts.probes = results;
      const tested = results.filter((p) => p.outcome !== 'unsupported-scheme');
      const ok = tested.filter((p) => PLAYABLE.includes(p.outcome)).length;
      step('streams', tested.length === 0 ? 'warn' : ok === tested.length ? 'ok' : ok === 0 ? 'fail' : 'warn');
    }

    // 6. Guide: address reachable now, and what is stored (programmes, linked channels, "now" sanity).
    const mode = r.settings?.guideMode ?? (secret?.epgUrl ? 'custom' : 'auto');
    const guideUrl = mode === 'none' ? undefined : mode === 'custom' || secret?.type === 'm3u-file' ? secret?.epgUrl
      : secret?.type === 'xtream' ? xtreamXmltvUrl(secret) : headerGuideUrl(header);
    if (!guideUrl && !r.epgProgrammeCount) { run.epg = { configured: false }; step('epg', 'skipped'); }
    else {
      step('epg', 'running');
      run.epg = { configured: !!guideUrl };
      if (guideUrl) {
        const probe = await measureLatency(guideUrl, { fetch: f, n: 1, timeoutMs, signal, now });
        const ok = probe.status !== undefined && probe.status >= 200 && probe.status < 300;
        run.epg = { ...run.epg, reachable: ok, status: probe.status, error: ok ? undefined : probe.error ?? (probe.status === 404 ? 'not-found' : probe.status === 401 || probe.status === 403 ? 'auth' : 'server') };
      }
      const [programmes, stored] = await Promise.all([manager.programmes(sourceId), manager.channels(sourceId)]);
      const t = now();
      const withProg = new Set(programmes.map((p) => p.channelId));
      const nowOn = new Set(programmes.filter((p) => p.start <= t && p.stop > t).map((p) => p.channelId));
      const map = channelPrefs.forSource(sourceId).epgMap ?? {};
      const ids = stored.map((c) => (map[c.key] === undefined ? c.epgId : map[c.key] ?? ''));
      const matched = ids.filter((x) => x && withProg.has(x)).length;
      run.epg = {
        ...run.epg, programmes: programmes.length, matched,
        matchedPercent: stored.length ? (matched / stored.length) * 100 : undefined,
        matchedWithNow: ids.filter((x) => x && nowOn.has(x)).length,
      };
      facts.epg = { reachable: run.epg.reachable ?? programmes.length > 0, error: run.epg.error, programmes: programmes.length, matched, matchedPercent: run.epg.matchedPercent, matchedWithNow: run.epg.matchedWithNow };
      const healthy = facts.epg.reachable && matched > 0 && (run.epg.matchedWithNow ?? 0) > 0;
      step('epg', healthy ? 'ok' : facts.epg.reachable ? 'warn' : 'fail');
    }

    // 7. Last successful update.
    run.lastSyncAt = r.lastSyncAt;
    step('lastSync', r.lastSyncAt ? (r.status === 'error' ? 'warn' : 'ok') : 'warn');
    run.verdicts = diagnose(facts);
  } catch (e) {
    if (isCancel(e, signal)) {
      run.cancelled = true;
      for (const id of STEP_ORDER) if (run.steps[id] === 'pending' || run.steps[id] === 'running') run.steps[id] = 'skipped';
    } else {
      run.error = toSourceError(e).message;
      run.verdicts = [...diagnose(facts), { category: 'inconclusive', code: 'unknown-error', severity: 'warning' }];
    }
  }
  run.running = false;
  run.finishedAt = now();
  emit();
  return run;
}

// ---------------------------------------------------------------------------------------------
// Report (plain text, redacted)
// ---------------------------------------------------------------------------------------------

export interface ReportContext {
  source: Pick<SourceRecord, 'name' | 'type' | 'displayHost'>;
  secret?: SourceSecret;
  hideHost: boolean;
  appVersion: string;
  /** Translated labels (the report is in the user's language). */
  lines: (run: DiagnosticRun) => string[];
}

/** Literal values that must never appear in a report. */
export function secretsOf(secret?: SourceSecret): string[] {
  if (!secret) return [];
  const out: string[] = [];
  if (secret.type === 'xtream') out.push(secret.username, secret.password);
  const urls = [secret.type === 'm3u-url' ? secret.url : undefined, secret.epgUrl].filter((u): u is string => !!u);
  for (const u of urls) {
    try {
      const url = new URL(u);
      if (url.username) out.push(decodeURIComponent(url.username));
      if (url.password) out.push(decodeURIComponent(url.password));
      url.searchParams.forEach((v) => { if (v) out.push(v); });
    } catch { /* not a URL */ }
  }
  return out.filter((s) => s.length >= 2);
}

/**
 * Builds the shareable text report. Passwords, usernames, tokens and every URL query value are
 * replaced with •••; the server address too when `hideHost`.
 */
export function buildReport(run: DiagnosticRun, ctx: ReportContext): string {
  const secrets = secretsOf(ctx.secret);
  let out = redactText(ctx.lines(run).join('\n'), { secrets, hideHost: ctx.hideHost });
  if (ctx.hideHost && ctx.source.displayHost) out = out.split(ctx.source.displayHost).join(REDACTED);
  return out;
}
