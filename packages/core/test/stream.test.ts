import { detectStreamKind } from '../src';

describe('detectStreamKind', () => {
  it.each([
    ['https://a/b/master.m3u8', 'hls'],
    ['https://a/b/master.M3U8?token=1', 'hls'],
    ['http://a/get.php?username=u&output=m3u8', 'hls'],
    ['https://a/manifest.mpd', 'dash'],
    ['http://a/live/u/p/1.ts', 'mpegts'],
    ['http://a/play?id=1&output=ts', 'mpegts'],
    ['http://a/x.flv', 'flv'],
    ['https://a/movie.mp4#t=10', 'progressive'],
    ['http://a/live/u/p/1', 'unknown'],
  ])('%s → %s', (url, kind) => {
    expect(detectStreamKind(url)).toBe(kind);
  });
});
