import Hls from 'hls.js';
import { WebPlayerEngine } from './WebPlayerEngine';

type Handler = (event: string, data: unknown) => void;

class FakeHls {
  static Events = Hls.Events;
  static ErrorTypes = Hls.ErrorTypes;
  static isSupported = () => true;
  static instances: FakeHls[] = [];
  handlers = new Map<string, Handler[]>();
  levels = [{ height: 720, bitrate: 3_000_000 }, { height: 1080, bitrate: 6_000_000 }];
  audioTrack = 0;
  subtitleTrack = -1;
  subtitleDisplay = false;
  currentLevel = -1;
  liveSyncPosition = null;
  destroyed = false;
  recoverMediaError = vi.fn();
  loadSource = vi.fn();
  attachMedia = vi.fn();
  constructor() { FakeHls.instances.push(this); }
  on(e: string, h: Handler) { this.handlers.set(e, [...(this.handlers.get(e) ?? []), h]); }
  emit(e: string, data: unknown) { this.handlers.get(e)?.forEach((h) => h(e, data)); }
  destroy() { this.destroyed = true; }
}

const latest = () => FakeHls.instances.at(-1)!;
const fatal = (type: string, code?: number) => ({ fatal: true, type, details: 'test', response: code ? { code } : undefined });

describe('WebPlayerEngine', () => {
  let video: HTMLVideoElement;
  let engine: WebPlayerEngine;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeHls.instances = [];
    video = document.createElement('video');
    engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, healthyAfterMs: 1000 });
  });
  afterEach(() => { engine.destroy(); vi.useRealTimers(); });

  it('loads HLS through hls.js and exposes qualities sorted high → low', () => {
    engine.load('https://example.test/master.m3u8');
    expect(latest().loadSource).toHaveBeenCalledWith('https://example.test/master.m3u8');
    latest().emit(Hls.Events.MANIFEST_PARSED, { levels: latest().levels });
    expect(engine.getSnapshot().qualities.map((q) => q.label)).toEqual(['1080p', '720p']);
    engine.setQuality(1);
    expect(latest().currentLevel).toBe(1);
    expect(engine.getSnapshot().quality).toBe(1);
  });

  it('maps audio and subtitle tracks and switches them', () => {
    engine.load('https://example.test/master.m3u8');
    latest().emit(Hls.Events.AUDIO_TRACKS_UPDATED, { audioTracks: [{ lang: 'en', name: 'a', attrs: { CHANNELS: '2' } }, { lang: 'de', name: 'b', attrs: { CHANNELS: '6' } }] });
    latest().emit(Hls.Events.SUBTITLE_TRACKS_UPDATED, { subtitleTracks: [{ lang: 'fr', name: 's', attrs: {} }] });
    const s = engine.getSnapshot();
    expect(s.audioTracks.map((t) => t.label)).toEqual(['English', 'German · 5.1']);
    expect(s.subtitleTracks.map((t) => t.label)).toEqual(['French']);
    engine.setAudioTrack(1);
    engine.setSubtitleTrack(0);
    expect(latest().audioTrack).toBe(1);
    expect(latest().subtitleTrack).toBe(0);
    expect(latest().subtitleDisplay).toBe(true);
  });

  it('retries fatal network errors with backoff, then reports an error', () => {
    engine.load('https://example.test/master.m3u8');
    for (let attempt = 1; attempt <= 4; attempt++) {
      latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR));
      const s = engine.getSnapshot();
      expect(s.status).toBe('recovering');
      expect(s.retry?.attempt).toBe(attempt);
      const before = FakeHls.instances.length;
      vi.advanceTimersByTime(s.retry!.inMs);
      expect(FakeHls.instances.length).toBe(before + 1); // fresh hls.js instance per retry
    }
    latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR));
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', error: { kind: 'network' } });
  });

  it('does not retry 403/404 and lets the user retry manually', () => {
    engine.load('https://example.test/master.m3u8');
    latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR, 404));
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', error: { kind: 'not-found' } });
    const count = FakeHls.instances.length;
    engine.retry();
    expect(FakeHls.instances.length).toBe(count + 1);
    expect(engine.getSnapshot().status).toBe('loading');
  });

  it('recovers media errors in place first', () => {
    engine.load('https://example.test/master.m3u8');
    const hls = latest();
    hls.emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.MEDIA_ERROR));
    expect(hls.recoverMediaError).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().status).toBe('recovering');
  });

  it('ignores non-fatal errors and resets the retry budget after healthy playback', () => {
    engine.load('https://example.test/master.m3u8');
    latest().emit(Hls.Events.ERROR, { fatal: false, type: Hls.ErrorTypes.NETWORK_ERROR, details: 'x' });
    expect(engine.getSnapshot().status).toBe('loading');

    latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR));
    vi.advanceTimersByTime(engine.getSnapshot().retry!.inMs);
    video.dispatchEvent(new Event('playing'));
    vi.advanceTimersByTime(1000);
    latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR));
    expect(engine.getSnapshot().retry?.attempt).toBe(1);
  });

  it('rejects formats the web player cannot play yet with a clear message', () => {
    engine.load('https://example.test/manifest.mpd');
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', error: { kind: 'unsupported' } });
    expect(engine.getSnapshot().error?.message).toMatch(/DASH support is planned/);
  });

  it('reports network loss and resumes loading as soon as the connection returns', () => {
    engine.load('https://example.test/live.m3u8', { live: true });
    const hls = latest() as FakeHls & { startLoad?: () => void };
    hls.startLoad = vi.fn();
    window.dispatchEvent(new Event('offline'));
    expect(engine.getSnapshot().offline).toBe(true);
    window.dispatchEvent(new Event('online'));
    expect(engine.getSnapshot().offline).toBe(false);
    expect(hls.startLoad).toHaveBeenCalled();
  });

  it('restarts immediately (keeping the retry budget) when the network returns during backoff', () => {
    engine.load('https://example.test/live.m3u8', { live: true });
    latest().emit(Hls.Events.ERROR, fatal(Hls.ErrorTypes.NETWORK_ERROR));
    expect(engine.getSnapshot().status).toBe('recovering');
    const before = FakeHls.instances.length;
    window.dispatchEvent(new Event('online'));
    expect(FakeHls.instances.length).toBe(before + 1);
    expect(engine.getSnapshot().status).toBe('loading');
  });

  it('tears down hls.js on destroy', () => {
    engine.load('https://example.test/master.m3u8');
    const hls = latest();
    engine.destroy();
    expect(hls.destroyed).toBe(true);
  });
});

class FakeTsPlayer {
  handlers = new Map<string, (...a: unknown[]) => void>();
  attachMediaElement = vi.fn();
  load = vi.fn();
  play = vi.fn();
  pause = vi.fn();
  unload = vi.fn();
  detachMediaElement = vi.fn();
  destroy = vi.fn();
  constructor(readonly source: unknown, readonly config: unknown) {}
  on(e: string, h: (...a: unknown[]) => void) { this.handlers.set(e, h); }
  emit(e: string, ...a: unknown[]) { this.handlers.get(e)?.(...a); }
}

function fakeMpegts(mse = true) {
  const players: FakeTsPlayer[] = [];
  const mod = {
    isSupported: () => mse,
    getFeatureList: () => ({ mseLivePlayback: mse }),
    createPlayer: (src: unknown, cfg: unknown) => { const p = new FakeTsPlayer(src, cfg); players.push(p); return p; },
    Events: { ERROR: 'error' },
    ErrorTypes: { NETWORK_ERROR: 'NetworkError', MEDIA_ERROR: 'MediaError', OTHER_ERROR: 'OtherError' },
    ErrorDetails: { NETWORK_STATUS_CODE_INVALID: 'HttpStatusCodeInvalid', NETWORK_EXCEPTION: 'Exception', MEDIA_CODEC_UNSUPPORTED: 'CodecUnsupported', MEDIA_FORMAT_UNSUPPORTED: 'FormatUnsupported' },
  };
  return { players, load: vi.fn(async () => mod as never) };
}

describe('WebPlayerEngine — MPEG-TS (mpegts.js)', () => {
  let video: HTMLVideoElement;
  beforeEach(() => { vi.useFakeTimers(); video = document.createElement('video'); });
  afterEach(() => vi.useRealTimers());

  it('plays live .ts streams through mpegts.js, loaded on demand', async () => {
    const ts = fakeMpegts();
    const engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, loadMpegts: ts.load });
    engine.load('http://provider.test/live/u/p/1003.ts', { live: true });
    await vi.waitFor(() => expect(ts.players).toHaveLength(1));
    const p = ts.players[0]!;
    expect(p.source).toEqual({ type: 'mpegts', isLive: true, url: 'http://provider.test/live/u/p/1003.ts' });
    expect(p.config).toMatchObject({ liveBufferLatencyChasing: true });
    expect(p.attachMediaElement).toHaveBeenCalledWith(video);
    expect(p.load).toHaveBeenCalled();
    engine.destroy();
    expect(p.destroy).toHaveBeenCalled();
  });

  it('retries network errors with backoff and stops on 404', async () => {
    const ts = fakeMpegts();
    const engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, loadMpegts: ts.load });
    engine.load('http://provider.test/live/1.ts', { live: true });
    await vi.waitFor(() => expect(ts.players).toHaveLength(1));
    ts.players[0]!.emit('error', 'NetworkError', 'Exception', { msg: 'reset' });
    expect(engine.getSnapshot()).toMatchObject({ status: 'recovering', retry: { attempt: 1 } });
    expect(ts.players[0]!.destroy).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(engine.getSnapshot().retry!.inMs);
    await vi.waitFor(() => expect(ts.players).toHaveLength(2));
    ts.players[1]!.emit('error', 'NetworkError', 'HttpStatusCodeInvalid', { code: 404 });
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', error: { kind: 'not-found' } });
    engine.destroy();
  });

  it('explains when the browser has no MSE (e.g. iPhone Safari)', async () => {
    const ts = fakeMpegts(false);
    const engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, loadMpegts: ts.load });
    engine.load('http://provider.test/live/1.ts', { live: true });
    await vi.waitFor(() => expect(engine.getSnapshot().status).toBe('error'));
    expect(engine.getSnapshot().error?.message).toMatch(/HLS \(m3u8\)/);
    engine.destroy();
  });

  it('ignores a slow module load when the user already zapped to another channel', async () => {
    const ts = fakeMpegts();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const engine = new WebPlayerEngine(video, { Hls: FakeHls as unknown as typeof Hls, loadMpegts: () => gate.then(() => ts.load()) });
    engine.load('http://provider.test/live/1.ts', { live: true });
    engine.load('https://example.test/master.m3u8', { live: true });
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(ts.players).toHaveLength(0);
    engine.destroy();
  });
});
