import Hls, { type ErrorData, type HlsConfig, type MediaPlaylist } from 'hls.js';
import type Mpegts from 'mpegts.js';
import {
  DEFAULT_RECOVERY, INITIAL_SNAPSHOT, RecoveryPolicy, detectStreamKind,
  type PlaybackErrorKind, type PlayerEngine, type PlayerSnapshot, type QualityLevel, type Track,
} from '@nexus/core';

/** Buffer management for live IPTV + VOD. Tuned conservatively for mobile memory budgets. */
export const BUFFER_CONFIG: Partial<HlsConfig> = {
  enableWorker: true,
  maxBufferLength: 30,          // seconds of forward buffer targeted
  maxMaxBufferLength: 60,       // hard cap
  backBufferLength: 30,         // keep 30s behind playhead (cheap rewind, bounded memory)
  maxBufferSize: 60 * 1000 * 1000,
  liveSyncDurationCount: 3,     // stay ~3 segments behind live edge
  liveMaxLatencyDurationCount: 10,
  capLevelToPlayerSize: true,   // don't fetch 4K into a phone-sized view
  startLevel: -1,
  // Per-request retries use hls.js defaults; RecoveryPolicy handles fatal errors.
};

type HlsCtor = typeof Hls;
export type MpegtsModule = typeof Mpegts;

/** Live MPEG-TS / FLV over MSE (Xtream "ts" output, many M3U providers). Low-latency live settings. */
export const MPEGTS_CONFIG: Mpegts.Config = {
  enableWorker: true,
  enableStashBuffer: true,
  stashInitialSize: 384 * 1024,
  lazyLoad: false,
  liveBufferLatencyChasing: true,
  liveBufferLatencyMaxLatency: 8,
  liveBufferLatencyMinRemain: 2,
  autoCleanupSourceBuffer: true,
  autoCleanupMaxBackwardDuration: 60,
  autoCleanupMinBackwardDuration: 30,
};

export interface EngineDeps {
  Hls: HlsCtor;
  /** Loaded on demand so HLS-only users never download it. */
  loadMpegts: () => Promise<MpegtsModule>;
  /** Healthy playback time before the retry budget resets. */
  healthyAfterMs: number;
  /** A stream that has not started playing after this long is treated as a (retried) slow start. */
  startTimeoutMs: number;
}

/**
 * Why playback failed, attributed honestly (mirrors PlaybackCause in the Android player):
 * provider/server problems are never blamed on the player, and only player-side causes say "this device".
 */
export type FailureCause =
  | 'access-denied' | 'not-found' | 'server' | 'bad-manifest' | 'stream-ended'
  | 'network' | 'slow-start' | 'decoder' | 'unsupported' | 'unknown';
export type FailureSource = 'provider' | 'network' | 'player' | 'unknown';

export const FAILURE_SOURCE: Record<FailureCause, FailureSource> = {
  'access-denied': 'provider', 'not-found': 'provider', server: 'provider', 'bad-manifest': 'provider', 'stream-ended': 'provider',
  network: 'network', 'slow-start': 'network', decoder: 'player', unsupported: 'player', unknown: 'unknown',
};

/** Causes that are retried with backoff; the others stop with a final message and a Retry button. */
export const isRecoverable = (c: FailureCause) => c !== 'access-denied' && c !== 'not-found' && c !== 'unsupported';

/** HTTP status of a failed manifest/segment request: cause (0 / missing = no HTTP answer = network). */
export function causeFromHttpStatus(status: number | undefined): FailureCause {
  if (!status) return 'network';
  if (status === 401 || status === 403) return 'access-denied';
  if (status === 404 || status === 410) return 'not-found';
  return 'server'; // 5xx and unexpected 4xx: the provider's server
}

/** Classifies a fatal hls.js error (type/details are hls.js ErrorTypes / ErrorDetails string values). */
export function classifyHlsFailure(type: string, details: string, status: number | undefined): FailureCause {
  if (details === 'bufferIncompatibleCodecsError' || details === 'manifestIncompatibleCodecsError') return 'unsupported';
  if (type === 'mediaError') return 'decoder';
  if (type === 'muxError') return 'unsupported';
  if (type === 'networkError') {
    if (details === 'manifestParsingError' || details === 'levelEmptyError' || details === 'levelParsingError') return 'bad-manifest';
    return causeFromHttpStatus(status);
  }
  return 'unknown';
}

/** The RecoveryPolicy kind for a cause (decoder: in-place media recovery first). */
export function kindOfCause(c: FailureCause): PlaybackErrorKind {
  switch (c) {
    case 'access-denied': return 'forbidden';
    case 'not-found': return 'not-found';
    case 'unsupported': return 'unsupported';
    case 'decoder': return 'media';
    case 'unknown': return 'unknown';
    default: return 'network';
  }
}

const causeOfKind = (k: PlaybackErrorKind): FailureCause =>
  k === 'forbidden' ? 'access-denied' : k === 'not-found' ? 'not-found' : k === 'unsupported' ? 'unsupported' : k === 'media' ? 'decoder' : k === 'network' ? 'network' : 'unknown';

/** Snapshot with the classified cause of the last failure. */
export interface WebPlayerSnapshot extends PlayerSnapshot { cause?: FailureCause }

export interface LoadOptions {
  startAt?: number;
  live?: boolean;
  /** Preferred audio / subtitle language (ISO 639, e.g. "pt"), from Settings, Player. */
  audioLanguage?: string;
  subtitleLanguage?: string;
}

const langMatches = (track?: string, wanted?: string) => !!track && !!wanted && track.toLowerCase().split('-')[0] === wanted.toLowerCase().split('-')[0];

const languageName = (code?: string) => {
  if (!code) return undefined;
  try { return new Intl.DisplayNames(undefined, { type: 'language' }).of(code); } catch { return code; }
};

const toAudioTrack = (t: MediaPlaylist, i: number): Track => {
  const channels = t.attrs?.CHANNELS;
  const surround = channels && Number.parseInt(channels, 10) > 2 ? ` · ${channels === '6' ? '5.1' : `${channels}ch`}` : '';
  return { id: i, language: t.lang, label: `${languageName(t.lang) ?? t.name ?? `Track ${i + 1}`}${surround}` };
};

const toSubtitleTrack = (t: MediaPlaylist, i: number): Track => ({
  id: i, language: t.lang, label: `${languageName(t.lang) ?? t.name ?? `Subtitles ${i + 1}`}${t.forced ? ' (forced)' : ''}`,
});

/**
 * Web implementation of the cross-platform PlayerEngine contract (@nexus/core).
 * HLS via hls.js (MSE), native <video> for Safari HLS and progressive files.
 */
export class WebPlayerEngine implements PlayerEngine {
  private hls?: Hls;
  private ts?: Mpegts.Player;
  /** Increments on every (re)start so late async work for an old stream is ignored. */
  private generation = 0;
  private snap: WebPlayerSnapshot = INITIAL_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private readonly policy = new RecoveryPolicy();
  private readonly deps: EngineDeps;
  private url = '';
  private opts: LoadOptions = {};
  /** The current stream reached 'playing' at least once since the last (re)start. */
  private started = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private healthyTimer?: ReturnType<typeof setTimeout>;
  private readonly unbind: () => void;

  constructor(private readonly video: HTMLVideoElement, deps: Partial<EngineDeps> = {}) {
    this.deps = { Hls, healthyAfterMs: 8000, startTimeoutMs: 30_000, loadMpegts: () => import('mpegts.js').then((m) => m.default), ...deps };
    const unbindVideo = this.bindVideo();
    const unbindNet = this.bindNetwork();
    this.unbind = () => { unbindVideo(); unbindNet(); };
  }

  // ---------- public API ----------
  load(url: string, opts: LoadOptions = {}): void {
    this.url = url;
    this.opts = opts;
    this.policy.reset();
    this.start();
  }

  play(): Promise<void> {
    return this.video.play().catch((e: unknown) => {
      // Autoplay blocked: surface as paused so the UI shows the play button.
      if (e instanceof DOMException && e.name === 'NotAllowedError') this.update({ status: 'paused' });
    });
  }

  pause(): void { this.video.pause(); }

  seek(seconds: number): void {
    const d = this.video.duration;
    const max = Number.isFinite(d) ? d - 0.5 : seconds;
    this.video.currentTime = Math.max(0, Math.min(max, seconds));
  }

  /** Jump to the live edge. */
  goLive(): void {
    const edge = this.hls?.liveSyncPosition;
    if (edge != null) this.video.currentTime = edge;
    else if (this.video.seekable.length) this.video.currentTime = this.video.seekable.end(this.video.seekable.length - 1);
  }

  setAudioTrack(id: number): void {
    if (this.hls) this.hls.audioTrack = id;
  }

  setSubtitleTrack(id: number): void {
    if (!this.hls) return;
    this.hls.subtitleDisplay = id >= 0;
    this.hls.subtitleTrack = id;
    this.update({ subtitleTrack: id });
  }

  setQuality(id: number): void {
    if (!this.hls) return;
    this.hls.currentLevel = id; // -1 = ABR auto
    this.update({ quality: id });
  }

  retry(): void {
    this.policy.reset();
    this.start();
  }

  getSnapshot = (): WebPlayerSnapshot => this.snap;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };

  destroy(): void {
    this.generation++;
    this.clearTimers();
    this.teardownHls();
    this.unbind();
    this.video.removeAttribute('src');
    this.video.load();
    this.listeners.clear();
  }

  // ---------- internals ----------
  private update(patch: Partial<WebPlayerSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  private clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    clearTimeout(this.healthyTimer);
  }

  private teardownHls() {
    this.hls?.destroy();
    this.hls = undefined;
    if (this.ts) {
      const p = this.ts;
      this.ts = undefined;
      try { p.pause(); p.unload(); p.detachMediaElement(); p.destroy(); } catch { /* already torn down */ }
    }
  }

  private start() {
    this.generation++;
    this.clearTimers();
    this.teardownHls();
    this.started = false;
    this.update({
      ...INITIAL_SNAPSHOT, status: 'loading', isLive: !!this.opts.live, offline: this.snap.offline,
      currentTime: this.opts.startAt ?? 0,
    });
    // Slow-starting stream: retried like a drop, with a clear message once the budget is spent.
    const gen = this.generation;
    this.timers.push(setTimeout(() => {
      if (gen === this.generation && !this.started && this.snap.status !== 'error') this.recover('slow-start', 'start timeout');
    }, this.deps.startTimeoutMs));

    const kind = detectStreamKind(this.url);
    const { Hls: H } = this.deps;
    const nativeHls = this.video.canPlayType('application/vnd.apple.mpegurl') !== '';

    if ((kind === 'hls' || kind === 'unknown') && H.isSupported()) return this.startHls();
    if (kind === 'hls' && nativeHls) return this.startNative();
    if (kind === 'progressive') return this.startNative();
    if (kind === 'mpegts' || kind === 'flv') return void this.startMpegts(kind);
    if (kind === 'dash') {
      // Planned: dash.js engine (Phase 2B).
      return this.fail('unsupported', 'This player supports HLS, MPEG-TS, FLV and progressive streams. DASH support is planned.');
    }
    this.startNative();
  }

  private startHls() {
    const { Hls: H } = this.deps;
    const hls = new H(BUFFER_CONFIG);
    this.hls = hls;
    const E = H.Events;

    hls.on(E.MANIFEST_PARSED, (_e, data) => {
      const qualities: QualityLevel[] = data.levels.map((l, i) => ({
        id: i, height: l.height, bitrate: l.bitrate,
        label: l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps`,
      }));
      // Highest first for the settings sheet.
      qualities.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bitrate ?? 0) - (a.bitrate ?? 0));
      this.update({ qualities, quality: -1 });
      if (this.opts.startAt) this.video.currentTime = this.opts.startAt;
      void this.play();
    });
    hls.on(E.LEVEL_LOADED, (_e, data) => { if (data.details.live !== this.snap.isLive) this.update({ isLive: data.details.live }); });
    hls.on(E.LEVEL_SWITCHED, (_e, data) => {
      const l = hls.levels[data.level];
      if (l) this.update({ activeQuality: { id: data.level, height: l.height, bitrate: l.bitrate, label: l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps` } });
    });
    hls.on(E.AUDIO_TRACKS_UPDATED, (_e, data) => {
      const wanted = data.audioTracks.findIndex((t) => langMatches(t.lang, this.opts.audioLanguage));
      if (wanted >= 0 && wanted !== hls.audioTrack) hls.audioTrack = wanted;
      this.update({ audioTracks: data.audioTracks.map(toAudioTrack), audioTrack: hls.audioTrack });
    });
    hls.on(E.AUDIO_TRACK_SWITCHED, (_e, data) => this.update({ audioTrack: data.id }));
    hls.on(E.SUBTITLE_TRACKS_UPDATED, (_e, data) => {
      this.update({ subtitleTracks: data.subtitleTracks.map(toSubtitleTrack), subtitleTrack: hls.subtitleTrack });
      const wanted = data.subtitleTracks.findIndex((t) => langMatches(t.lang, this.opts.subtitleLanguage));
      if (wanted >= 0 && hls.subtitleTrack < 0) this.setSubtitleTrack(wanted);
    });
    hls.on(E.SUBTITLE_TRACK_SWITCH, (_e, data) => this.update({ subtitleTrack: data.id }));
    hls.on(E.ERROR, (_e, data) => this.onHlsError(data));

    hls.loadSource(this.url);
    hls.attachMedia(this.video);
  }

  private async startMpegts(kind: 'mpegts' | 'flv') {
    const gen = ++this.generation;
    let M: MpegtsModule;
    try {
      M = await this.deps.loadMpegts();
    } catch {
      if (gen === this.generation) this.recover('network', 'mpegts.js could not be loaded');
      return;
    }
    if (gen !== this.generation) return; // a newer load() won
    // mpegts.js logs request URLs (which embed provider credentials) to the console: keep it silent.
    M.LoggingControl?.applyConfig({ enableAll: false, enableDebug: false, enableVerbose: false, enableInfo: false, enableWarn: false, enableError: false });
    if (!M.isSupported() || !M.getFeatureList().mseLivePlayback) {
      return this.fail('unsupported', 'This browser cannot play MPEG-TS streams (Media Source Extensions unavailable). On iPhone, choose HLS (m3u8) output for this source.');
    }
    const player = M.createPlayer({ type: kind, isLive: this.opts.live ?? true, url: this.url }, MPEGTS_CONFIG);
    this.ts = player;
    player.on(M.Events.ERROR, (type: string, detail: string, info?: { code?: number; msg?: string }) => {
      if (this.ts !== player) return;
      let cause: FailureCause = 'unknown';
      if (type === M.ErrorTypes.NETWORK_ERROR) cause = detail === M.ErrorDetails.NETWORK_STATUS_CODE_INVALID ? causeFromHttpStatus(info?.code) : 'network';
      else if (type === M.ErrorTypes.MEDIA_ERROR) cause = detail === M.ErrorDetails.MEDIA_CODEC_UNSUPPORTED || detail === M.ErrorDetails.MEDIA_FORMAT_UNSUPPORTED ? 'unsupported' : 'decoder';
      // mpegts.js has no in-place media recovery: decoder errors restart the stream through the retry path.
      this.recover(cause, `${detail}${info?.msg ? `: ${info.msg}` : ''}`, { restartOnly: true });
    });
    player.attachMediaElement(this.video);
    player.load();
    void this.play();
  }

  private startNative() {
    this.video.src = this.url;
    if (this.opts.startAt) this.video.currentTime = this.opts.startAt;
    void this.play();
  }

  private onHlsError(data: ErrorData) {
    if (!data.fatal) return;
    this.recover(classifyHlsFailure(data.type, data.details, data.response?.code), data.details);
  }

  private recover(cause: FailureCause, detail: string, opts: { restartOnly?: boolean } = {}) {
    const kind: PlaybackErrorKind = cause === 'decoder' && opts.restartOnly ? 'network' : kindOfCause(cause);
    const action = this.policy.next(kind);
    if (action.type === 'recover-media' && this.hls) {
      this.update({ status: 'recovering' });
      this.hls.recoverMediaError();
      return;
    }
    if (action.type === 'retry' || action.type === 'recover-media') {
      const delayMs = action.type === 'retry' ? action.delayMs : 0;
      const attempt = action.type === 'retry' ? action.attempt : this.policy.attempts;
      this.teardownHls();
      this.update({ status: 'recovering', retry: { attempt, max: DEFAULT_RECOVERY.maxRetries, inMs: delayMs }, error: { kind, message: detail }, cause });
      this.timers.push(setTimeout(() => this.restartKeepingBudget(), delayMs));
      return;
    }
    this.fail(action.reason, detail, cause);
  }

  /** Restart without resetting the retry budget; resume VOD where we were. */
  private restartKeepingBudget() {
    const resumeAt = this.snap.isLive ? undefined : this.video.currentTime || this.opts.startAt;
    this.opts = { ...this.opts, startAt: resumeAt };
    this.start();
  }

  private fail(kind: PlaybackErrorKind, detail: string, cause: FailureCause = causeOfKind(kind)) {
    this.clearTimers();
    this.teardownHls();
    const message = {
      network: 'The stream could not be reached. Check your connection or the source.',
      media: 'The stream could not be decoded on this device.',
      unsupported: 'This stream format is not supported on this device.',
      forbidden: 'The source refused access to this stream (401/403).',
      'not-found': 'The stream was not found at the source (404).',
      unknown: 'Playback failed unexpectedly.',
    }[kind];
    this.update({ status: 'error', retry: undefined, cause, error: { kind, message: kind === 'unsupported' && /planned|browser/.test(detail) ? detail : message } });
  }

  /**
   * Network loss: hls.js keeps retrying quietly, so the UI would show a bare spinner. Report it,
   * and resume as soon as the connection returns instead of waiting for the next backoff step.
   */
  private bindNetwork(): () => void {
    if (typeof window === 'undefined') return () => {};
    const offline = () => this.update({ offline: true });
    const online = () => {
      this.update({ offline: false });
      if (!this.url) return;
      if (this.snap.status === 'error' && this.snap.error?.kind === 'network') return this.retry();
      if (this.snap.status === 'recovering' && this.snap.retry) { this.clearTimers(); return this.restartKeepingBudget(); }
      this.hls?.startLoad();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) this.snap = { ...this.snap, offline: true };
    return () => { window.removeEventListener('offline', offline); window.removeEventListener('online', online); };
  }

  private bindVideo(): () => void {
    const v = this.video;
    const on: [keyof HTMLMediaElementEventMap, () => void][] = [
      ['playing', () => {
        this.started = true;
        this.update({ status: 'playing', error: undefined, retry: undefined, cause: undefined });
        clearTimeout(this.healthyTimer);
        this.healthyTimer = setTimeout(() => this.policy.reset(), this.deps.healthyAfterMs);
      }],
      ['pause', () => { if (this.snap.status !== 'error' && !v.ended) this.update({ status: 'paused' }); }],
      ['waiting', () => { if (this.snap.status !== 'error') this.update({ status: 'buffering' }); }],
      // A live stream has no end: treat it as a drop and reconnect.
      ['ended', () => { if (this.snap.isLive && this.url) this.recover('stream-ended', 'live stream ended'); else this.update({ status: 'ended' }); }],
      ['durationchange', () => this.update({ duration: v.duration, isLive: this.snap.isLive || v.duration === Infinity })],
      ['timeupdate', () => this.update({ currentTime: v.currentTime, bufferedAhead: bufferedAheadOf(v) })],
      // Media arriving before the first frame too (the channel-version rule tells a slow start from a stuck one).
      ['progress', () => { const ahead = bufferedAheadOf(v); if (ahead !== this.snap.bufferedAhead) this.update({ bufferedAhead: ahead }); }],
      ['error', () => {
        if (this.hls || this.ts) return; // hls.js / mpegts.js report their own errors
        const code = v.error?.code;
        const cause: FailureCause = code === 2 ? 'network' : code === 3 ? 'decoder' : code === 4 ? 'unsupported' : 'unknown';
        this.recover(cause, v.error?.message || 'media element error');
      }],
    ];
    on.forEach(([e, h]) => v.addEventListener(e, h));
    return () => on.forEach(([e, h]) => v.removeEventListener(e, h));
  }
}

/** Seconds buffered past the current position (0 when the position is outside every buffered range). */
function bufferedAheadOf(v: HTMLVideoElement): number {
  let ahead = 0;
  for (let i = 0; i < v.buffered.length; i++) {
    if (v.buffered.start(i) <= v.currentTime && v.currentTime <= v.buffered.end(i)) ahead = v.buffered.end(i) - v.currentTime;
  }
  return ahead;
}
