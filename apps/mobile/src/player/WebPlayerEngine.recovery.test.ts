import Hls from 'hls.js';
import {
  FAILURE_SOURCE, WebPlayerEngine, causeFromHttpStatus, classifyHlsFailure, isRecoverable, kindOfCause,
} from './WebPlayerEngine';

type Handler = (event: string, data: unknown) => void;

class FakeHls {
  static Events = Hls.Events;
  static ErrorTypes = Hls.ErrorTypes;
  static isSupported = () => true;
  static instances: FakeHls[] = [];
  handlers = new Map<string, Handler[]>();
  levels = [];
  audioTrack = 0;
  subtitleTrack = -1;
  subtitleDisplay = false;
  currentLevel = -1;
  liveSyncPosition = null;
  recoverMediaError = vi.fn();
  loadSource = vi.fn();
  attachMedia = vi.fn();
  startLoad = vi.fn();
  constructor() { FakeHls.instances.push(this); }
  on(e: string, h: Handler) { this.handlers.set(e, [...(this.handlers.get(e) ?? []), h]); }
  emit(e: string, data: unknown) { this.handlers.get(e)?.forEach((h) => h(e, data)); }
  destroy() {}
}
const latest = () => FakeHls.instances.at(-1)!;

describe('failure classification (provider / network / player)', () => {
  it('attributes HTTP failures to the provider, never to the player', () => {
    expect(causeFromHttpStatus(401)).toBe('access-denied');
    expect(causeFromHttpStatus(403)).toBe('access-denied');
    expect(causeFromHttpStatus(404)).toBe('not-found');
    expect(causeFromHttpStatus(410)).toBe('not-found');
    expect(causeFromHttpStatus(503)).toBe('server');
    expect(causeFromHttpStatus(undefined)).toBe('network');
    expect(causeFromHttpStatus(0)).toBe('network');
    for (const c of ['access-denied', 'not-found', 'server', 'bad-manifest', 'stream-ended'] as const) expect(FAILURE_SOURCE[c]).toBe('provider');
    expect(FAILURE_SOURCE.decoder).toBe('player');
    expect(FAILURE_SOURCE['slow-start']).toBe('network');
  });

  it('maps hls.js errors', () => {
    expect(classifyHlsFailure(Hls.ErrorTypes.NETWORK_ERROR, Hls.ErrorDetails.MANIFEST_LOAD_ERROR, 500)).toBe('server');
    expect(classifyHlsFailure(Hls.ErrorTypes.NETWORK_ERROR, Hls.ErrorDetails.MANIFEST_PARSING_ERROR, undefined)).toBe('bad-manifest');
    expect(classifyHlsFailure(Hls.ErrorTypes.NETWORK_ERROR, Hls.ErrorDetails.LEVEL_EMPTY_ERROR, undefined)).toBe('bad-manifest');
    expect(classifyHlsFailure(Hls.ErrorTypes.NETWORK_ERROR, Hls.ErrorDetails.FRAG_LOAD_TIMEOUT, undefined)).toBe('network');
    expect(classifyHlsFailure(Hls.ErrorTypes.MEDIA_ERROR, Hls.ErrorDetails.BUFFER_STALLED_ERROR, undefined)).toBe('decoder');
    expect(classifyHlsFailure(Hls.ErrorTypes.MEDIA_ERROR, Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR, undefined)).toBe('unsupported');
    expect(classifyHlsFailure(Hls.ErrorTypes.MUX_ERROR, 'x', undefined)).toBe('unsupported');
    expect(classifyHlsFailure(Hls.ErrorTypes.OTHER_ERROR, 'x', undefined)).toBe('unknown');
  });

  it('separates recoverable causes from definitive ones', () => {
    expect(isRecoverable('network')).toBe(true);
    expect(isRecoverable('server')).toBe(true);
    expect(isRecoverable('stream-ended')).toBe(true);
    expect(isRecoverable('access-denied')).toBe(false);
    expect(isRecoverable('unsupported')).toBe(false);
    expect(kindOfCause('decoder')).toBe('media');
    expect(kindOfCause('server')).toBe('network');
  });
});

describe('WebPlayerEngine recovery', () => {
  let video: HTMLVideoElement;
  let engine: WebPlayerEngine;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeHls.instances = [];
    video = document.createElement('video');
    engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, healthyAfterMs: 1000, startTimeoutMs: 5000 });
  });
  afterEach(() => { engine.destroy(); vi.useRealTimers(); });

  it('reports a provider 5xx as a recoverable provider failure, then a definitive one', () => {
    engine.load('https://example.test/live.m3u8', { live: true });
    for (let i = 0; i < 4; i++) {
      latest().emit(Hls.Events.ERROR, { fatal: true, type: Hls.ErrorTypes.NETWORK_ERROR, details: Hls.ErrorDetails.MANIFEST_LOAD_ERROR, response: { code: 502 } });
      expect(engine.getSnapshot()).toMatchObject({ status: 'recovering', cause: 'server', retry: { attempt: i + 1, max: 4 } });
      vi.advanceTimersByTime(engine.getSnapshot().retry!.inMs);
    }
    latest().emit(Hls.Events.ERROR, { fatal: true, type: Hls.ErrorTypes.NETWORK_ERROR, details: Hls.ErrorDetails.MANIFEST_LOAD_ERROR, response: { code: 502 } });
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', cause: 'server' });
  });

  it('retries a stream that never starts (start timeout)', () => {
    engine.load('https://example.test/slow.m3u8', { live: true });
    vi.advanceTimersByTime(5000);
    expect(engine.getSnapshot()).toMatchObject({ status: 'recovering', cause: 'slow-start', retry: { attempt: 1 } });
  });

  it('does not time out once the stream is playing', () => {
    engine.load('https://example.test/ok.m3u8', { live: true });
    video.dispatchEvent(new Event('playing'));
    vi.advanceTimersByTime(10_000);
    expect(engine.getSnapshot().status).toBe('playing');
  });

  it('treats the end of a live stream as a drop and reconnects', () => {
    engine.load('https://example.test/live.m3u8', { live: true });
    video.dispatchEvent(new Event('playing'));
    const before = FakeHls.instances.length;
    video.dispatchEvent(new Event('ended'));
    expect(engine.getSnapshot()).toMatchObject({ status: 'recovering', cause: 'stream-ended' });
    vi.advanceTimersByTime(engine.getSnapshot().retry!.inMs);
    expect(FakeHls.instances.length).toBe(before + 1);
  });

  it('ends VOD normally', () => {
    engine.load('https://example.test/movie.m3u8', { live: false });
    video.dispatchEvent(new Event('ended'));
    expect(engine.getSnapshot().status).toBe('ended');
  });

  it('picks the preferred audio language when the stream offers it', () => {
    engine.load('https://example.test/master.m3u8', { audioLanguage: 'pt' });
    latest().emit(Hls.Events.AUDIO_TRACKS_UPDATED, { audioTracks: [{ lang: 'en', name: 'a', attrs: {} }, { lang: 'pt-BR', name: 'b', attrs: {} }] });
    expect(latest().audioTrack).toBe(1);
  });

  it('cancels the old load when zapping quickly (one live hls.js instance per load)', () => {
    engine.load('https://example.test/a.m3u8', { live: true });
    const first = latest();
    engine.load('https://example.test/b.m3u8', { live: true });
    engine.load('https://example.test/c.m3u8', { live: true });
    expect(first).not.toBe(latest());
    expect(latest().loadSource).toHaveBeenCalledWith('https://example.test/c.m3u8');
    // A late error from the first stream must not disturb the current one.
    vi.advanceTimersByTime(4000);
    expect(engine.getSnapshot().status).toBe('loading');
  });
});
