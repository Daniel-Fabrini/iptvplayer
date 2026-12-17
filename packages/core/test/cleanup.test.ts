import { describe, expect, it } from 'vitest';
import { cleanupReport, isInvalidChannelName, isValidStreamUrl } from '../src';

describe('cleanup checks', () => {
  it('validates stream URLs syntactically', () => {
    for (const u of ['http://a.b/c.m3u8', 'https://x.y:8080/live/1/2/3.ts', 'rtmp://s/app', 'udp://@239.0.0.1:1234']) expect(isValidStreamUrl(u)).toBe(true);
    for (const u of ['', '   ', 'not a url', 'ftp://x/y', 'javascript:alert(1)', 'http://', 'http://a b/c', undefined]) expect(isValidStreamUrl(u)).toBe(false);
  });
  it('flags empty names and separator entries', () => {
    for (const n of ['', '  ', '-----', '##### SPORTS #####', '===== PT =====', '•••']) expect(isInvalidChannelName(n)).toBe(true);
    for (const n of ['RTP 1', '24 Kitchen', 'A&E', 'TV5 – Monde']) expect(isInvalidChannelName(n)).toBe(false);
  });
  it('builds a report', () => {
    const r = cleanupReport([
      { key: 'a', name: '', epgId: '', group: 'g', url: 'http://x/1' },
      { key: 'b', name: 'Ok', epgId: '', group: 'g', url: 'bad' },
      { key: 'c', name: 'Ok', epgId: '', group: 'g', url: 'http://x/2' },
    ]);
    expect(r.invalidNames.map((c) => c.key)).toEqual(['a']);
    expect(r.invalidUrls.map((c) => c.key)).toEqual(['b']);
  });
});
