import { parseM3U } from '../src';

const SAMPLE = `﻿#EXTM3U x-tvg-url="https://example.com/epg.xml"
#EXTINF:-1 tvg-id="aurora.news" tvg-chno="7" tvg-logo="https://example.com/a.png" group-title="News",Aurora News
https://example.com/aurora.m3u8
#EXTINF:-1 group-title="Docs",Planet, with "comma"
#EXTVLCOPT:http-user-agent=Mozilla/5.0 (X=1)
http://example.com/stream.ts
#EXTINF:-1,Grouped later
#EXTGRP:Misc
http://example.com/other
http://example.com/bare.m3u8
#EXTINF:-1 group-title="News",Aurora News
https://example.com/aurora.m3u8
`;

describe('parseM3U', () => {
  const { header, channels } = parseM3U(SAMPLE);

  it('reads the header attributes', () => {
    expect(header['x-tvg-url']).toBe('https://example.com/epg.xml');
  });

  it('parses EXTINF attributes', () => {
    expect(channels[0]).toMatchObject({
      epgId: 'aurora.news', number: 7, name: 'Aurora News', group: 'News',
      logo: 'https://example.com/a.png', url: 'https://example.com/aurora.m3u8',
    });
  });

  it('keeps commas and quotes in display names', () => {
    expect(channels[1]!.name).toBe('Planet, with "comma"');
  });

  it('collects EXTVLCOPT hints including "=" in values', () => {
    expect(channels[1]!.hints).toEqual({ 'http-user-agent': 'Mozilla/5.0 (X=1)' });
  });

  it('uses EXTGRP and falls back to Uncategorized', () => {
    expect(channels[2]!.group).toBe('Misc');
    expect(channels[3]).toMatchObject({ name: 'bare.m3u8', url: 'http://example.com/bare.m3u8', group: 'Uncategorized' });
  });

  it('produces unique keys for duplicate entries', () => {
    const keys = channels.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('handles CRLF and empty input', () => {
    expect(parseM3U('#EXTM3U\r\n#EXTINF:-1,A\r\nhttp://a\r\n').channels).toHaveLength(1);
    expect(parseM3U('').channels).toEqual([]);
  });

  it('accepts single-quoted attributes', () => {
    const [c] = parseM3U("#EXTM3U\n#EXTINF:-1 tvg-id='g.pt' group-title='Sports' tvg-logo='http://l/g.png',G\nhttp://x/g\n").channels;
    expect(c).toMatchObject({ epgId: 'g.pt', group: 'Sports', logo: 'http://l/g.png', name: 'G' });
  });

  it('splits Kodi-style |header suffixes off the stream URL into hints', () => {
    const [c, d] = parseM3U('#EXTM3U\n#EXTINF:-1,I\nhttp://x/i.m3u8?token=1|User-Agent=Bar%2F2&Referer=http://r2/&X-Foo=1\n#EXTINF:-1,J\n#EXTVLCOPT:http-user-agent=Vlc\nhttp://x/j.ts|User-Agent=Kodi\n').channels;
    expect(c!.url).toBe('http://x/i.m3u8?token=1');
    expect(c!.hints).toEqual({ 'http-user-agent': 'Bar/2', 'http-referrer': 'http://r2/', 'http-header-x-foo': '1' });
    expect(d!.url).toBe('http://x/j.ts');
    expect(d!.hints!['http-user-agent']).toBe('Vlc'); // explicit #EXTVLCOPT wins
  });
});
