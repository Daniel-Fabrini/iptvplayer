import { describe, expect, it } from 'vitest';
import { XtreamClient, extractYear, metadataYear, normalizeMediaYears, titleYear, xtreamEpisodes, xtreamSeriesToMedia, xtreamVodToMedia } from '../src';

const creds = { server: 'http://p.example:8080', username: 'u', password: 'p@ss' };

describe('Xtream VOD and series', () => {
  it('maps movies with safe container extensions', () => {
    const [m, bad] = xtreamVodToMedia(creds, [
      { stream_id: 7, name: 'Film Title (2019)', container_extension: 'mkv', category_id: 1, rating: '7.25', stream_icon: 'https://img/7.jpg' },
      { stream_id: 8, name: 'Other', container_extension: '../../x' },
    ], [{ category_id: '1', category_name: 'Drama', parent_id: 0 }]);
    expect(m).toMatchObject({ id: 'xtvod:7', kind: 'movie', title: 'Film Title', year: 2019, genres: ['Drama'], rating: '★ 7.3', poster: 'https://img/7.jpg' });
    expect(m!.url).toBe('http://p.example:8080/movie/u/p%40ss/7.mkv');
    expect(bad!.url!.endsWith('/8.mp4')).toBe(true);
  });
  it('maps series and flattens episodes in order', () => {
    const [s] = xtreamSeriesToMedia([{ series_id: 3, name: 'Show', genre: 'Crime / Drama', releaseDate: '2021-05-01' }], []);
    expect(s).toMatchObject({ id: 'xtseries:3', kind: 'series', year: 2021, genres: ['Crime', 'Drama'] });
    const eps = xtreamEpisodes(creds, { episodes: { '2': [{ id: 21, episode_num: 1, container_extension: 'mp4' }], '1': [{ id: 12, episode_num: 2, title: 'B' }, { id: 11, episode_num: 1, title: 'A', info: { duration_secs: '2400' } }] } });
    expect(eps.map((e) => `${e.season}x${e.episode}`)).toEqual(['1x1', '1x2', '2x1']);
    expect(eps[0]).toMatchObject({ title: 'A', durationSec: 2400 });
    expect(eps[2]!.title).toBe('Episode 1');
  });
  it('extracts years conservatively', () => {
    expect(extractYear(undefined, 'No year')).toBe(0);
    expect(extractYear('2003-01-01')).toBe(2003);
  });
  it('fetches the catalogue through the API client', async () => {
    const responses: Record<string, unknown> = {
      get_vod_categories: [{ category_id: '1', category_name: 'Action', parent_id: 0 }],
      get_vod_streams: [{ stream_id: 1, name: 'M', category_id: '1', container_extension: 'mp4' }],
      get_series_categories: [],
      get_series: [{ series_id: 2, name: 'S' }],
    };
    const fetch = async (url: string) => new Response(JSON.stringify(responses[new URL(url).searchParams.get('action')!] ?? []));
    const items = await new XtreamClient(creds, { fetch }).catalogue();
    expect(items.map((i) => i.id)).toEqual(['xtvod:1', 'xtseries:2']);
  });
});

describe('year normalisation', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  it('re-checks stored years on load (no resync)', () => {
    const items = [
      { title: 'A Mumia 3 2088', year: 2088 },
      { title: '2073 - 2025 (L)', year: 2073 },
      { title: 'Blade Runner 2049', year: 2049 },
      { title: 'Next (2027)', year: 2027 },
      { title: 'Dune (2021)', year: 2021 },
      { title: 'Old', year: 0 },
    ];
    expect(normalizeMediaYears(items, now).map((i) => i.year)).toEqual([0, 2025, 0, 0, 2021, 0]);
    const ok = [items[4]!];
    expect(normalizeMediaYears(ok, now)).toBe(ok);
    expect(metadataYear('2027', now)).toBe(0);
  });
  it('reads provider metadata first', () => {
    expect(metadataYear('2017', now)).toBe(2017);
    expect(metadataYear(2009, now)).toBe(2009);
    expect(metadataYear('2003-01-01', now)).toBe(2003);
    expect(metadataYear('01/05/1999', now)).toBe(1999);
    expect(metadataYear('1700000000', now)).toBe(0); // an "added" timestamp is not a year
    expect(metadataYear('2088', now)).toBe(0);
    expect(metadataYear('', now)).toBe(0);
    const [m] = xtreamVodToMedia(creds, [{ stream_id: 1, name: 'Blade Runner 2049 - 2017', year: '2017' }], []);
    expect(m!.year).toBe(2017);
    const [r] = xtreamVodToMedia(creds, [{ stream_id: 2, name: 'X', releasedate: '2008-07-24' }], []);
    expect(r!.year).toBe(2008);
  });
  it('only accepts a trailing year in titles', () => {
    expect(titleYear('A Mumia 3 - O Tumulo do Imperador Dragao 2088', now)).toBe(0);
    expect(titleYear('A Mumia 3 - O Tumulo do Imperador Dragao', now)).toBe(0);
    expect(titleYear('2073 - 2025 (L)', now)).toBe(2025);
    expect(titleYear('2067 - 2020 (L)', now)).toBe(2020);
    expect(titleYear('Blade Runner 2049 - 2017', now)).toBe(2017);
    expect(titleYear('Blade Runner 2049', now)).toBe(0);
    expect(titleYear('2073', now)).toBe(0);
    expect(titleYear('Dune (2021)', now)).toBe(2021);
    expect(titleYear('Dune 2021 ', now)).toBe(2021);
    expect(titleYear('Dune - 2021 UHD 4K', now)).toBe(2021);
    expect(titleYear('Dune - 2021 [PT-PT] (L)', now)).toBe(2021);
    expect(titleYear('Wonder Woman 1984 - 2020', now)).toBe(2020);
    expect(titleYear('Movie - 1850', now)).toBe(0);
    // The quick checks (no four digits / none at the end once tags are stripped) say nothing the full reading would not.
    expect(titleYear('Dune (2021) (Dublado)', now)).toBe(2021);
    expect(titleYear('Dune 2021 ) ', now)).toBe(0);
    expect(titleYear('Dune 2021 HD', now)).toBe(2021);
    expect(titleYear('Dune 2021 Parte 2', now)).toBe(0);
    expect(titleYear('Dune 202', now)).toBe(0);
    expect(titleYear(undefined, now)).toBe(0);
  });
  it('maps movies and series with the corrected year', () => {
    const vod = xtreamVodToMedia(creds, [
      { stream_id: 1, name: '2073 - 2025 (L)' }, { stream_id: 2, name: 'Blade Runner 2049 - 2017' },
      { stream_id: 3, name: 'A Mumia 3 - O Tumulo do Imperador Dragao', year: '2008' }, { stream_id: 4, name: '2067 - 2020 (L)', year: '' },
    ], []);
    expect(vod.map((m) => m.year)).toEqual([2025, 2017, 2008, 2020]);
    const series = xtreamSeriesToMedia([{ series_id: 1, name: '1923 - 2022' }, { series_id: 2, name: '1883' }, { series_id: 3, name: 'S', release_date: '2019' }], []);
    expect(series.map((m) => m.year)).toEqual([2022, 0, 2019]);
  });
});
