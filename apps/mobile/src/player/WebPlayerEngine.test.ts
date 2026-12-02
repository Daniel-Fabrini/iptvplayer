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

  it('rejects formats the web prototype cannot play with a clear message', () => {
    engine.load('http://example.test/live/1.ts');
    expect(engine.getSnapshot()).toMatchObject({ status: 'error', error: { kind: 'unsupported' } });
    expect(engine.getSnapshot().error?.message).toMatch(/planned/);
  });

  it('tears down hls.js on destroy', () => {
    engine.load('https://example.test/master.m3u8');
    const hls = latest();
    engine.destroy();
    expect(hls.destroyed).toBe(true);
  });
});
