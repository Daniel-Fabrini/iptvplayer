import Hls, { type ErrorData, type HlsConfig, type MediaPlaylist } from 'hls.js';
import {
  DEFAULT_RECOVERY, INITIAL_SNAPSHOT, RecoveryPolicy, classifyHttpStatus, detectStreamKind,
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

export interface EngineDeps {
  Hls: HlsCtor;
  /** Healthy playback time before the retry budget resets. */
  healthyAfterMs: number;
}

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
  private snap: PlayerSnapshot = INITIAL_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private readonly policy = new RecoveryPolicy();
  private readonly deps: EngineDeps;
  private url = '';
  private opts: { startAt?: number; live?: boolean } = {};
  private timers: ReturnType<typeof setTimeout>[] = [];
  private healthyTimer?: ReturnType<typeof setTimeout>;
  private readonly unbind: () => void;

  constructor(private readonly video: HTMLVideoElement, deps: Partial<EngineDeps> = {}) {
    this.deps = { Hls, healthyAfterMs: 8000, ...deps };
    this.unbind = this.bindVideo();
  }

  // ---------- public API ----------
  load(url: string, opts: { startAt?: number; live?: boolean } = {}): void {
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

  getSnapshot = (): PlayerSnapshot => this.snap;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };

  destroy(): void {
    this.clearTimers();
    this.teardownHls();
    this.unbind();
    this.video.removeAttribute('src');
    this.video.load();
    this.listeners.clear();
  }

  // ---------- internals ----------
  private update(patch: Partial<PlayerSnapshot>) {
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
  }

  private start() {
    this.clearTimers();
    this.teardownHls();
    this.update({
      ...INITIAL_SNAPSHOT, status: 'loading', isLive: !!this.opts.live,
      currentTime: this.opts.startAt ?? 0,
    });

    const kind = detectStreamKind(this.url);
    const { Hls: H } = this.deps;
    const nativeHls = this.video.canPlayType('application/vnd.apple.mpegurl') !== '';

    if ((kind === 'hls' || kind === 'unknown') && H.isSupported()) return this.startHls();
    if (kind === 'hls' && nativeHls) return this.startNative();
    if (kind === 'progressive') return this.startNative();
    if (kind === 'mpegts' || kind === 'flv' || kind === 'dash') {
      // Planned for the Web Player: mpegts.js / dash.js engines (see docs/architecture.md).
      return this.fail('unsupported', `This prototype plays HLS and progressive streams. ${kind.toUpperCase()} support is planned.`);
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
    hls.on(E.AUDIO_TRACKS_UPDATED, (_e, data) => this.update({ audioTracks: data.audioTracks.map(toAudioTrack), audioTrack: hls.audioTrack }));
    hls.on(E.AUDIO_TRACK_SWITCHED, (_e, data) => this.update({ audioTrack: data.id }));
    hls.on(E.SUBTITLE_TRACKS_UPDATED, (_e, data) => this.update({ subtitleTracks: data.subtitleTracks.map(toSubtitleTrack), subtitleTrack: hls.subtitleTrack }));
    hls.on(E.SUBTITLE_TRACK_SWITCH, (_e, data) => this.update({ subtitleTrack: data.id }));
    hls.on(E.ERROR, (_e, data) => this.onHlsError(data));

    hls.loadSource(this.url);
    hls.attachMedia(this.video);
  }

  private startNative() {
    this.video.src = this.url;
    if (this.opts.startAt) this.video.currentTime = this.opts.startAt;
    void this.play();
  }

  private onHlsError(data: ErrorData) {
    if (!data.fatal) return;
    const { ErrorTypes } = this.deps.Hls;
    let kind: PlaybackErrorKind = 'unknown';
    if (data.type === ErrorTypes.NETWORK_ERROR) kind = classifyHttpStatus(data.response?.code);
    else if (data.type === ErrorTypes.MEDIA_ERROR) kind = 'media';
    else if (data.type === ErrorTypes.MUX_ERROR) kind = 'unsupported';
    this.recover(kind, data.details);
  }

  private recover(kind: PlaybackErrorKind, detail: string) {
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
      this.update({ status: 'recovering', retry: { attempt, max: DEFAULT_RECOVERY.maxRetries, inMs: delayMs }, error: { kind, message: detail } });
      this.timers.push(setTimeout(() => this.restartKeepingBudget(), delayMs));
      return;
    }
    this.fail(action.reason, detail);
  }

  /** Restart without resetting the retry budget; resume VOD where we were. */
  private restartKeepingBudget() {
    const resumeAt = this.snap.isLive ? undefined : this.video.currentTime || this.opts.startAt;
    this.opts = { ...this.opts, startAt: resumeAt };
    this.start();
  }

  private fail(kind: PlaybackErrorKind, detail: string) {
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
    this.update({ status: 'error', retry: undefined, error: { kind, message: kind === 'unsupported' && detail.includes('planned') ? detail : message } });
  }

  private bindVideo(): () => void {
    const v = this.video;
    const on: [keyof HTMLMediaElementEventMap, () => void][] = [
      ['playing', () => {
        this.update({ status: 'playing', error: undefined, retry: undefined });
        clearTimeout(this.healthyTimer);
        this.healthyTimer = setTimeout(() => this.policy.reset(), this.deps.healthyAfterMs);
      }],
      ['pause', () => { if (this.snap.status !== 'error' && !v.ended) this.update({ status: 'paused' }); }],
      ['waiting', () => { if (this.snap.status !== 'error') this.update({ status: 'buffering' }); }],
      ['ended', () => this.update({ status: 'ended' })],
      ['durationchange', () => this.update({ duration: v.duration, isLive: this.snap.isLive || v.duration === Infinity })],
      ['timeupdate', () => {
        let ahead = 0;
        for (let i = 0; i < v.buffered.length; i++) {
          if (v.buffered.start(i) <= v.currentTime && v.currentTime <= v.buffered.end(i)) ahead = v.buffered.end(i) - v.currentTime;
        }
        this.update({ currentTime: v.currentTime, bufferedAhead: ahead });
      }],
      ['error', () => {
        if (this.hls) return; // hls.js reports its own errors
        const code = v.error?.code;
        const kind: PlaybackErrorKind = code === 2 ? 'network' : code === 3 ? 'media' : code === 4 ? 'unsupported' : 'unknown';
        this.recover(kind, v.error?.message || 'media element error');
      }],
    ];
    on.forEach(([e, h]) => v.addEventListener(e, h));
    return () => on.forEach(([e, h]) => v.removeEventListener(e, h));
  }
}
