import { useSyncExternalStore } from 'react';
import { canSync, sleep, toSourceError, withRetry, type SourceErrorInfo, type SourceRecord } from '@nexus/core';
import type { SourceManager, SyncPhase } from '../sources/SourceManager';
import { playbackGate, whenIdle } from './playbackGate';

/**
 * Automatic and manual source refresh.
 *
 * Two schedules: the channel list / catalogue (default every 12 h) and the guide on its own (default
 * every 6 h, a guide-only sync). Automatic runs wait for an idle moment, never start while a stream is
 * starting (playbackGate), skip checks while the app is hidden (e.g. the native player is in front),
 * and swap data atomically (SourceManager is transactional; screens keep showing the old data until
 * the new data is in).
 *
 * HONEST SCOPE: updates run only while the app is open (a periodic check every few minutes) or when
 * it starts / comes back to the foreground. There are NO background updates: the data layer lives in
 * the web UI (also inside the Android WebView), and Android WorkManager is not implemented.
 *
 * Rules:
 * - Interval chosen by the user: Off / 6 h / 12 h / daily (default daily), from the last successful sync.
 * - At least 15 minutes between two automatic attempts for one source (failures don't hammer the provider).
 * - Transient failures (network, server) are retried a limited number of times with backoff.
 * - One source is never synced twice at the same time (SourceManager shares the running sync).
 * - A failure never deletes stored data (SourceManager is transactional).
 */

export type RefreshInterval = 'off' | '6h' | '12h' | 'daily';
export type GuideInterval = 'off' | '3h' | '6h' | '12h' | 'daily';
export interface RefreshSettings {
  /** Channel list and catalogue. */
  interval: RefreshInterval;
  /** Guide (EPG) only, between full updates. */
  guideInterval: GuideInterval;
  /** Check (and update what is due) when the app starts or returns to the foreground. */
  onStart: boolean;
}

export const REFRESH_SETTINGS_KEY = 'nexus.refresh.v1';
export const DEFAULT_REFRESH_SETTINGS: RefreshSettings = { interval: '12h', guideInterval: '6h', onStart: true };
export const INTERVAL_MS: Record<Exclude<RefreshInterval, 'off'>, number> = { '6h': 6 * 3600_000, '12h': 12 * 3600_000, daily: 24 * 3600_000 };
export const GUIDE_INTERVAL_MS: Record<Exclude<GuideInterval, 'off'>, number> = { '3h': 3 * 3600_000, ...INTERVAL_MS };
/** When a playback start blocks an automatic run, try again after this long. */
export const BUSY_RETRY_MS = 30_000;
/** Minimum time between two automatic attempts for one source. */
export const MIN_ATTEMPT_GAP_MS = 15 * 60_000;
/** While the app is open, how often due sources are checked. */
export const CHECK_EVERY_MS = 5 * 60_000;

const INTERVALS: readonly RefreshInterval[] = ['off', '6h', '12h', 'daily'];
const GUIDE_INTERVALS: readonly GuideInterval[] = ['off', '3h', '6h', '12h', 'daily'];

function readSettings(): RefreshSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(REFRESH_SETTINGS_KEY) ?? 'null') as Partial<RefreshSettings> | null;
    return {
      interval: raw && INTERVALS.includes(raw.interval as RefreshInterval) ? (raw.interval as RefreshInterval) : DEFAULT_REFRESH_SETTINGS.interval,
      guideInterval: raw && GUIDE_INTERVALS.includes(raw.guideInterval as GuideInterval) ? (raw.guideInterval as GuideInterval) : DEFAULT_REFRESH_SETTINGS.guideInterval,
      onStart: typeof raw?.onStart === 'boolean' ? raw.onStart : DEFAULT_REFRESH_SETTINGS.onStart,
    };
  } catch {
    return DEFAULT_REFRESH_SETTINGS;
  }
}

let settings = readSettings();
const settingsListeners = new Set<() => void>();

export const refreshSettings = {
  get: (): RefreshSettings => settings,
  set(patch: Partial<RefreshSettings>) {
    settings = { ...settings, ...patch };
    try { localStorage.setItem(REFRESH_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* memory only */ }
    settingsListeners.forEach((l) => l());
  },
  subscribe(l: () => void) { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; },
  reload() { settings = readSettings(); settingsListeners.forEach((l) => l()); },
};

export function useRefreshSettings(): RefreshSettings {
  return useSyncExternalStore(refreshSettings.subscribe, refreshSettings.get, refreshSettings.get);
}

/** Sources the scheduler may update: enabled, not the demo, authorised, with connection details. */
export const isRefreshable = (s: SourceRecord) => s.enabled && s.type !== 'demo' && canSync(s.authorization) && s.status !== 'needs-credentials';

/** When the next automatic update of `s` is planned, or undefined (off / not refreshable). */
export function nextUpdateAt(s: SourceRecord, cfg: RefreshSettings = settings): number | undefined {
  if (cfg.interval === 'off' || !isRefreshable(s)) return undefined;
  const due = (s.lastSyncAt ?? 0) + INTERVAL_MS[cfg.interval];
  return Math.max(due, (s.lastAttemptAt ?? 0) + MIN_ATTEMPT_GAP_MS);
}

/** When the next guide-only update of `s` is planned (undefined: off, no guide, or not refreshable). */
export function nextGuideUpdateAt(s: SourceRecord, cfg: RefreshSettings = settings): number | undefined {
  if (cfg.guideInterval === 'off' || !isRefreshable(s) || s.settings?.guideMode === 'none') return undefined;
  const last = Math.max(s.epgSyncAt ?? 0, s.lastSyncAt ?? 0);
  return Math.max(last + GUIDE_INTERVAL_MS[cfg.guideInterval], (s.lastAttemptAt ?? 0) + MIN_ATTEMPT_GAP_MS);
}

export const isGuideDue = (s: SourceRecord, now: number, cfg: RefreshSettings = settings): boolean => {
  const at = nextGuideUpdateAt(s, cfg);
  return at !== undefined && at <= now;
};

/** Whether an automatic update of `s` is due at `now`. */
export const isDue = (s: SourceRecord, now: number, cfg: RefreshSettings = settings): boolean => {
  const at = nextUpdateAt(s, cfg);
  return at !== undefined && at <= now;
};

export type RunReason = 'start' | 'resume' | 'periodic' | 'manual';
export interface RefreshProgress {
  running: boolean;
  reason?: RunReason;
  guideOnly?: boolean;
  /** 1-based position of the source being updated, and how many are in this run. */
  index: number;
  total: number;
  currentId?: string;
  currentName?: string;
  phase?: SyncPhase;
  /** Retry attempt number (2, 3…) while retrying a transient failure. */
  attempt?: number;
  /** Outcome of the last run per source id. */
  results: Record<string, 'ok' | 'error' | 'cancelled'>;
  errors: Record<string, SourceErrorInfo>;
  finishedAt?: number;
}

const IDLE: RefreshProgress = { running: false, index: 0, total: 0, results: {}, errors: {} };

export interface SchedulerDeps {
  now?: () => number;
  /** Retry policy for transient failures (attempts include the first). */
  attempts?: number;
  baseDelayMs?: number;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  settings?: () => RefreshSettings;
  /** Waits for an idle moment before automatic work (default: requestIdleCallback). */
  idle?: () => Promise<void>;
  /** True while a stream is starting (default: playbackGate). */
  busy?: () => boolean;
  /** Whether the app is in front (default: document.visibilityState). */
  visible?: () => boolean;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

/**
 * Runs updates one source at a time (gentle on providers and on low-end devices), with progress and
 * cancellation. Use `start()` once when the app mounts; `stop()` on unmount.
 */
export class RefreshScheduler {
  private state: RefreshProgress = IDLE;
  private readonly listeners = new Set<() => void>();
  private ctrl?: AbortController;
  private current?: Promise<RefreshProgress>;
  private timer?: unknown;
  private readonly now: () => number;
  private readonly cfg: () => RefreshSettings;
  private unsubscribeProgress?: () => void;
  private retryTimer?: unknown;

  constructor(private readonly manager: SourceManager, private readonly deps: SchedulerDeps = {}) {
    this.now = deps.now ?? Date.now;
    this.cfg = deps.settings ?? refreshSettings.get;
  }

  getState = (): RefreshProgress => this.state;
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  private set(patch: Partial<RefreshProgress>) { this.state = { ...this.state, ...patch }; this.listeners.forEach((l) => l()); }

  /** Starts automatic updates: a check now (if "update on app start" is on), on resume, and every few minutes. */
  start() {
    if (this.timer !== undefined) return;
    const si = this.deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
    this.timer = si(() => void this.checkDue('periodic'), CHECK_EVERY_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    this.unsubscribeProgress = this.manager.subscribeProgress(() => {
      if (this.state.running && this.state.currentId) this.set({ phase: this.manager.syncPhase(this.state.currentId) ?? this.state.phase });
    });
    if (this.cfg().onStart) void this.checkDue('start');
  }

  stop() {
    if (this.timer !== undefined) (this.deps.clearInterval ?? ((h: unknown) => globalThis.clearInterval(h as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = undefined;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribeProgress?.();
    this.clearRetry();
  }

  private clearRetry() {
    if (this.retryTimer !== undefined) (this.deps.clearTimeout ?? ((h: unknown) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>)))(this.retryTimer);
    this.retryTimer = undefined;
  }

  private busy = () => (this.deps.busy ?? (() => playbackGate.busy()))();
  private visible = () => (this.deps.visible ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden'))();

  /** A stream is starting: check again a little later instead of competing for bandwidth and CPU. */
  private retryLater(reason: Exclude<RunReason, 'manual'>) {
    if (this.retryTimer !== undefined) return;
    const st = this.deps.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
    this.retryTimer = st(() => { this.retryTimer = undefined; void this.checkDue(reason); }, BUSY_RETRY_MS);
  }

  private onVisibility = () => {
    if (document.visibilityState === 'visible' && this.cfg().onStart) void this.checkDue('resume');
  };

  /**
   * Updates what is due: full updates (list + catalogue + guide) and, for the others, guide-only
   * updates. No-op while a run is in progress or the app is hidden; deferred while a stream starts;
   * starts only once the main thread is idle.
   */
  async checkDue(reason: Exclude<RunReason, 'manual'>): Promise<RefreshProgress> {
    const cfg = this.cfg();
    if (this.current || (cfg.interval === 'off' && cfg.guideInterval === 'off')) return this.state;
    if (!this.visible()) return this.state;
    if (this.busy()) { this.retryLater(reason); return this.state; }
    const now = this.now();
    const all = (await this.manager.list()).filter((s) => !this.manager.isSyncing(s.id));
    const jobs: Job[] = [];
    for (const s of all) {
      if (isDue(s, now, cfg)) jobs.push({ s, guideOnly: false });
      else if (isGuideDue(s, now, cfg)) jobs.push({ s, guideOnly: true });
    }
    if (!jobs.length) return this.state;
    await (this.deps.idle ?? whenIdle)();
    if (this.current) return this.state;
    if (this.busy()) { this.retryLater(reason); return this.state; }
    return this.runJobs(jobs, reason, jobs.every((j) => j.guideOnly));
  }

  /** "Update all now": every refreshable source, regardless of schedule. */
  refreshAll(opts: { guideOnly?: boolean } = {}): Promise<RefreshProgress> {
    if (this.current) return this.current;
    return this.manager.list().then((all) => this.run(all.filter(isRefreshable), 'manual', !!opts.guideOnly));
  }

  /** Update one source now (manual): channels and guide, or the guide only. */
  async refreshOne(id: string, opts: { guideOnly?: boolean } = {}): Promise<RefreshProgress> {
    if (this.current) {
      // Another run is active: if it includes this source, wait for it; otherwise queue after it.
      await this.current.catch(() => undefined);
    }
    const s = await this.manager.get(id);
    if (!s) return this.state;
    // One source, watched by the user: no silent retry; they see the error at once and can try again.
    return this.run([s], 'manual', !!opts.guideOnly, 1);
  }

  /** Cancels the run in progress; sources not yet updated are left untouched. */
  cancel() { this.ctrl?.abort(); }

  private run(list: SourceRecord[], reason: RunReason, guideOnly: boolean, maxAttempts?: number): Promise<RefreshProgress> {
    return this.runJobs(list.map((s) => ({ s, guideOnly })), reason, guideOnly, maxAttempts);
  }

  private runJobs(list: Job[], reason: RunReason, guideOnly: boolean, maxAttempts?: number): Promise<RefreshProgress> {
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const results: RefreshProgress['results'] = {};
    const errors: RefreshProgress['errors'] = {};
    this.set({ running: true, reason, guideOnly, total: list.length, index: 0, results, errors, attempt: undefined, finishedAt: undefined });
    const attempts = maxAttempts ?? this.deps.attempts ?? (reason === 'manual' ? 2 : 3);
    const baseDelayMs = this.deps.baseDelayMs ?? (reason === 'manual' ? 3000 : 20_000);
    const p = (async () => {
      for (let i = 0; i < list.length; i++) {
        const { s, guideOnly: onlyGuide } = list[i]!;
        if (ctrl.signal.aborted) { results[s.id] = 'cancelled'; continue; }
        // Automatic runs: between sources, let a stream that is starting go first, then wait for idle.
        if (reason !== 'manual' && i > 0) {
          while (this.busy() && !ctrl.signal.aborted) await (this.deps.wait ?? sleep)(BUSY_RETRY_MS / 6, ctrl.signal).catch(() => undefined);
          await (this.deps.idle ?? whenIdle)();
        }
        this.set({ index: i + 1, currentId: s.id, currentName: s.name, phase: 'connecting', attempt: undefined });
        try {
          await withRetry(() => this.manager.sync(s.id, { signal: ctrl.signal, guideOnly: onlyGuide }), {
            attempts, baseDelayMs, signal: ctrl.signal, wait: this.deps.wait ?? sleep,
            onRetry: (attempt) => this.set({ attempt }),
          });
          results[s.id] = 'ok';
        } catch (e) {
          const err = toSourceError(e);
          results[s.id] = err.code === 'cancelled' ? 'cancelled' : 'error';
          if (err.code !== 'cancelled') errors[s.id] = err.toInfo();
        }
      }
      this.set({ running: false, currentId: undefined, currentName: undefined, phase: undefined, attempt: undefined, results: { ...results }, errors: { ...errors }, finishedAt: this.now() });
      return this.state;
    })().finally(() => { if (this.current === p) this.current = undefined; if (this.ctrl === ctrl) this.ctrl = undefined; });
    this.current = p;
    return p;
  }
}

interface Job { s: SourceRecord; guideOnly: boolean }

/** Live progress of a scheduler (re-renders on changes). */
export function useRefreshProgress(s: RefreshScheduler | undefined): RefreshProgress {
  return useSyncExternalStore(s?.subscribe ?? noopSubscribe, s?.getState ?? idle, s?.getState ?? idle);
}
const noopSubscribe = () => () => {};
const idle = () => IDLE;
