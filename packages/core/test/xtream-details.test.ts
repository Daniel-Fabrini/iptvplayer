import { describe, expect, it } from 'vitest';
import { XtreamClient, parseDuration, xtreamDetails, xtreamEpisodes } from '../src';

const creds = { server: 'http://p.example:8080', username: 'u', password: 'p' };

describe('Xtream details (get_vod_info / get_series_info)', () => {
  it('normalises the info block without inventing anything', () => {
    const d = xtreamDetails({
      name: 'O Filme', o_name: 'The Film', plot: '  A plot.  ', genre: 'Drama / Crime', releasedate: '2019-05-02',
      rating: '7.25', duration_secs: '5400', cast: 'A, B', director: 'C', movie_image: 'http://img/p.jpg',
      backdrop_path: ['https://img/b.jpg'], video: { height: 1080, codec_name: 'h264' },
    });
    expect(d).toEqual({
      synopsis: 'A plot.', originalTitle: 'The Film', genres: ['Drama', 'Crime'], releaseDate: '2019-05-02', year: 2019,
      rating: '★ 7.3', durationSec: 5400, cast: 'A, B', director: 'C', poster: 'http://img/p.jpg', backdrop: 'https://img/b.jpg', quality: '1080p · H.264',
    });
  });

  it('returns nothing for empty / odd blocks', () => {
    expect(xtreamDetails(undefined)).toEqual({});
    expect(xtreamDetails([])).toEqual({});
    expect(xtreamDetails({ name: 'X', o_name: 'x', plot: '', rating: '0', movie_image: 'javascript:alert(1)' })).toEqual({});
  });

  it('parses durations', () => {
    expect(parseDuration('01:30:00')).toBe(5400);
    expect(parseDuration('95 min')).toBe(5700);
    expect(parseDuration('')).toBe(0);
    expect(parseDuration('soon')).toBe(0);
  });

  it('keeps episode plot, thumbnail and textual duration', () => {
    const eps = xtreamEpisodes(creds, { episodes: { 1: [{ id: 9, episode_num: 1, title: 'Pilot', info: { plot: 'Start', movie_image: 'https://i/e.jpg', duration: '00:42:00' } }] } });
    expect(eps[0]).toMatchObject({ synopsis: 'Start', thumbnail: 'https://i/e.jpg', durationSec: 2520 });
  });

  it('vodInfo calls get_vod_info with the id', async () => {
    let url = '';
    const client = new XtreamClient(creds, { fetch: async (u: string) => { url = u; return new Response(JSON.stringify({ info: { plot: 'P' } })); } });
    const r = await client.vodInfo(42);
    expect(url).toContain('action=get_vod_info');
    expect(url).toContain('vod_id=42');
    expect(xtreamDetails(r.info).synopsis).toBe('P');
  });
});
