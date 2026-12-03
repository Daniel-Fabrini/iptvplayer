import { describe, expect, it } from 'vitest';
import { XtreamClient, extractYear, xtreamEpisodes, xtreamSeriesToMedia, xtreamVodToMedia } from '../src';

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
