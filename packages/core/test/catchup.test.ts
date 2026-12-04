import {
  catchupInfo, catchupUrl, catchupUrls, fillCatchupTemplate, isCatchupAvailable, normalizeChannels, parseM3U, parseXtreamLiveUrl,
  xtreamStreamsToChannels, zonedParts, type Channel,
} from '../src';

const NOW = Date.parse('2026-12-03T18:15:00Z');
const H = 3600_000;
/** Ended 19:00–20:00 Lisbon (UTC in winter) yesterday. */
const past = { start: Date.parse('2026-12-02T19:00:00Z'), stop: Date.parse('2026-12-02T20:00:00Z') };

const ch = (attrs: Record<string, string>, url = 'http://cdn.test/live/ch1/index.m3u8?token=abc'): Channel =>
  ({ key: 'k', epgId: 'e', name: 'N', group: 'G', url, attrs });

describe('catch-up model', () => {
  it('a channel without catch-up attributes has no catch-up, even with a guide', () => {
    const c = ch({ 'tvg-id': 'rtp1.pt' });
    expect(catchupInfo(c)).toBeUndefined();
    expect(isCatchupAvailable(c, past, NOW)).toBe(false);
    expect(catchupUrl(c, past, NOW)).toBeUndefined();
  });

  it('parses M3U catchup / catchup-type / catchup-days / catchup-source / timeshift', () => {
    expect(catchupInfo(ch({ catchup: 'default', 'catchup-days': '7', 'catchup-source': 'http://a/{utc}' }))).toEqual({ type: 'default', days: 7, source: 'http://a/{utc}' });
    expect(catchupInfo(ch({ 'catchup-type': 'Flussonic', 'catchup-days': '3' }))).toEqual({ type: 'flussonic', days: 3 });
    expect(catchupInfo(ch({ timeshift: '4' }))).toEqual({ type: 'shift', days: 4 });
    expect(catchupInfo(ch({ catchup: 'shift' }))).toEqual({ type: 'shift', days: 1 }); // conservative default
    expect(catchupInfo(ch({ catchup: 'xc', 'catchup-days': '999' }))!.days).toBe(60); // capped
    // Unsupported or unusable declarations.
    expect(catchupInfo(ch({ catchup: 'vlc' }))).toBeUndefined();
    expect(catchupInfo(ch({ catchup: 'append' }))).toBeUndefined(); // no source to append
    expect(catchupInfo(ch({ catchup: 'default' }))).toBeUndefined();
  });

  it('inherits catch-up declared in the #EXTM3U header, and normalizeChannels sets channel.catchup', () => {
    const { channels } = parseM3U([
      '#EXTM3U catchup="shift" catchup-days="2"',
      '#EXTINF:-1 tvg-id="a",A',
      'http://h/a.m3u8',
      '#EXTINF:-1 tvg-id="b" catchup="flussonic" catchup-days="5",B',
      'http://h/b/index.m3u8',
    ].join('\n'));
    const [a, b] = normalizeChannels(channels, { sourceId: 's' });
    expect(a!.catchup).toEqual({ type: 'shift', days: 2 });
    expect(b!.catchup).toEqual({ type: 'flussonic', days: 5 });
  });

  it('availability: started or ended, inside the window, never in the future', () => {
    const c = ch({ catchup: 'shift', 'catchup-days': '1' });
    expect(isCatchupAvailable(c, past, NOW)).toBe(true);
    expect(isCatchupAvailable(c, { start: NOW - 10 * 60_000, stop: NOW + 50 * 60_000 }, NOW)).toBe(true); // on air: restart
    expect(isCatchupAvailable(c, { start: NOW + H, stop: NOW + 2 * H }, NOW)).toBe(false); // future
    expect(isCatchupAvailable(c, { start: NOW - 25 * H, stop: NOW - 24.5 * H }, NOW)).toBe(false); // outside 1 day
    expect(isCatchupAvailable(c, { start: NOW - H, stop: NOW - H }, NOW)).toBe(false); // zero length
  });

  it('fills every placeholder', () => {
    const s = past.start / 1000, e = past.stop / 1000, n = NOW / 1000;
    const out = fillCatchupTemplate('u={utc}&s={start}&S=${start}&e={utcend}&E={end}&EE=${end}&l={lutc}&n=${now}&t=${timestamp}&d={duration}&D=${duration}&m={duration:60}&o={offset}&O=${offset}&ymd={Y}{m}{d}{H}{M}{S}', past.start, past.stop, NOW);
    expect(out).toBe(`u=${s}&s=${s}&S=${s}&e=${e}&E=${e}&EE=${e}&l=${n}&n=${n}&t=${n}&d=3600&D=3600&m=60&o=${n - s}&O=${n - s}&ymd=20261202190000`);
    expect(fillCatchupTemplate('{H}:{M}', past.start, past.stop, NOW, 'Asia/Tokyo')).toBe('04:00');
  });

  it('builds default and append URLs', () => {
    const d = ch({ catchup: 'default', 'catchup-days': '7', 'catchup-source': 'http://arch.test/ch1/{Y}/{m}/{d}/{H}{M}.m3u8?dur={duration}' });
    expect(catchupUrl(d, past, NOW)).toBe('http://arch.test/ch1/2026/12/02/1900.m3u8?dur=3600');
    const a = ch({ catchup: 'append', 'catchup-days': '7', 'catchup-source': '&utc={utc}&lutc={lutc}' });
    expect(catchupUrl(a, past, NOW)).toBe(`http://cdn.test/live/ch1/index.m3u8?token=abc&utc=${past.start / 1000}&lutc=${NOW / 1000}`);
  });

  it('builds shift URLs (query appended with ? or &)', () => {
    expect(catchupUrl(ch({ catchup: 'shift' }, 'http://h.test/s.m3u8'), past, NOW)).toBe(`http://h.test/s.m3u8?utc=${past.start / 1000}&lutc=${NOW / 1000}`);
    expect(catchupUrl(ch({ catchup: 'shift' }, 'http://h.test/s.m3u8?t=1'), past, NOW)).toBe(`http://h.test/s.m3u8?t=1&utc=${past.start / 1000}&lutc=${NOW / 1000}`);
  });

  it('builds flussonic URLs for index, archive and mpegts forms', () => {
    const s = past.start / 1000;
    const f = (url: string) => catchupUrl(ch({ catchup: 'flussonic', 'catchup-days': '3' }, url), past, NOW);
    expect(f('http://fs.test/ch1/index.m3u8?token=t')).toBe(`http://fs.test/ch1/index-${s}-3600.m3u8?token=t`);
    expect(f('http://fs.test/ch1/video.m3u8')).toBe(`http://fs.test/ch1/video-${s}-3600.m3u8`);
    expect(f('http://fs.test/ch1/playlist.m3u8')).toBe(`http://fs.test/ch1/archive-${s}-3600.m3u8`);
    expect(f('http://fs.test/ch1')).toBe(`http://fs.test/ch1/archive-${s}-3600.m3u8`);
    expect(f('http://fs.test/ch1/mpegts?token=t')).toBe(`http://fs.test/ch1/timeshift_abs-${s}.ts?token=t`);
  });

  it('Xtream: tv_archive → channel.catchup, timeshift URLs in the server time zone (+ the PHP alternative)', () => {
    const creds = { server: 'http://xt.test:8080', username: 'us er', password: 'p@ss/1' };
    const [withArchive, without] = xtreamStreamsToChannels(creds, [
      { num: 1, name: 'A', stream_id: 101, tv_archive: 1, tv_archive_duration: '3' },
      { num: 2, name: 'B', stream_id: 102, tv_archive: 0, tv_archive_duration: '3' },
    ], [], 'm3u8', 'Europe/Lisbon');
    expect(withArchive!.catchup).toEqual({ type: 'xtream', days: 3, tz: 'Europe/Lisbon' });
    expect(without!.catchup).toBeUndefined();
    const summer = { start: Date.parse('2026-07-01T19:00:00Z'), stop: Date.parse('2026-07-01T19:45:00Z') };
    const urls = catchupUrls(withArchive!, summer, Date.parse('2026-07-02T10:00:00Z'));
    // Lisbon is UTC+1 in summer: 19:00 UTC → 20:00 server time.
    expect(urls[0]).toBe('http://xt.test:8080/timeshift/us%20er/p%40ss%2F1/45/2026-07-01:20-00/101.ts');
    const alt = new URL(urls[1]!);
    expect(alt.pathname).toBe('/streaming/timeshift.php');
    expect(Object.fromEntries(alt.searchParams)).toEqual({ username: 'us er', password: 'p@ss/1', stream: '101', start: '2026-07-01:20-00', duration: '45' });
  });

  it('Xtream without a server time zone formats in UTC; xc mode works on M3U channels with Xtream URLs', () => {
    const c = ch({ catchup: 'xc', 'catchup-days': '2' }, 'http://xt.test/u/p/55');
    expect(catchupUrl(c, past, NOW)).toBe('http://xt.test/timeshift/u/p/60/2026-12-02:19-00/55.ts');
    expect(catchupUrl(ch({ catchup: 'xc' }, 'http://cdn.test/stream.m3u8'), past, NOW)).toBeUndefined(); // not an Xtream URL
    expect(parseXtreamLiveUrl('http://h/live/a/b/9.ts')).toEqual({ server: 'http://h', username: 'a', password: 'b', streamId: '9' });
  });

  it('falls back to UTC for an unknown time zone', () => {
    expect(zonedParts(past.start, 'Not/AZone').H).toBe('19');
  });

  it('a custom base URL replaces the channel URL', () => {
    const c = ch({ catchup: 'shift' }, 'http://old.test/a.m3u8');
    expect(catchupUrl(c, past, NOW, 'http://new.test/a.m3u8')).toMatch(/^http:\/\/new\.test\/a\.m3u8\?utc=/);
  });
});

describe('catchupAvailability', () => {
  const now = Date.UTC(2026, 11, 4, 12);
  const H = 3600_000, D = 86_400_000;
  it('explains each case', async () => {
    const { catchupAvailability } = await import('../src/catchup');
    const ch = { catchup: { type: 'xtream' as const, days: 3 } };
    expect(catchupAvailability(ch, { start: now - H, stop: now - 1 }, now)).toEqual({ status: 'available', days: 3 });
    expect(catchupAvailability(ch, { start: now - 4 * D, stop: now - 4 * D + H }, now)).toEqual({ status: 'outside-window', days: 3 });
    expect(catchupAvailability(ch, { start: now + H, stop: now + 2 * H }, now)).toEqual({ status: 'future' });
    expect(catchupAvailability({}, { start: now - H, stop: now - 1 }, now)).toEqual({ status: 'no-catchup' });
    expect(catchupAvailability({ attrs: { catchup: 'shift', 'catchup-days': '2' } }, { start: now - D, stop: now - D + H }, now).status).toBe('available');
  });
});
