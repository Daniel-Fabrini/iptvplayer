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
      backdrops: ['https://img/b.jpg'],
    });
  });

  it('keeps every backdrop (first one stays `backdrop`), the trailer id, the age certificate and the TMDB id', () => {
    const d = xtreamDetails({
      name: 'Filme', plot: 'P', tmdb_id: 603, youtube_trailer: 'https://www.youtube.com/watch?v=m8e-FF8MsqU&t=10s', mpaa_rating: ' PG-13 ',
      backdrop_path: ['https://img/b1.jpg', '', 'null', '/rel.jpg', 'https://img/b1.jpg', 'javascript:alert(1)', 'https://img/b2.jpg'],
    });
    expect(d.backdrop).toBe('https://img/b1.jpg');
    expect(d.backdrops).toEqual(['https://img/b1.jpg', 'https://image.tmdb.org/t/p/w780/rel.jpg', 'https://img/b2.jpg']);
    expect(d.trailer).toBe('m8e-FF8MsqU');
    expect(d.certification).toBe('PG-13');
    expect(d.tmdbId).toBe('603');
    // A single string backdrop (many panels) is a one-image list.
    expect(xtreamDetails({ backdrop_path: 'https://img/only.jpg' })).toEqual({ backdrop: 'https://img/only.jpg', backdrops: ['https://img/only.jpg'] });
  });

  it('reads trailers from bare ids and every usual YouTube URL form, and rejects anything else', () => {
    const id = 'aqz-KE-bpKQ';
    for (const v of [id, ` ${id} `, `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `http://youtube.com/watch?feature=share&v=${id}`,
      `https://m.youtube.com/watch?v=${id}`, `//www.youtube.com/embed/${id}?autoplay=1`, `https://www.youtube-nocookie.com/embed/${id}`,
      `www.youtube.com/v/${id}`, `https://www.youtube.com/shorts/${id}`]) {
      expect(xtreamDetails({ youtube_trailer: v }).trailer, v).toBe(id);
    }
    for (const v of ['', 'null', '0', 'abc', 'https://vimeo.com/123456789', `https://evil.example/watch?v=${id}`, `https://www.youtube.com/watch?v=${id}x`, 42, ['x'], null]) {
      expect(xtreamDetails({ youtube_trailer: v as unknown as string }).trailer, String(v)).toBeUndefined();
    }
    // Some panels name it `trailer`.
    expect(xtreamDetails({ trailer: `https://youtu.be/${id}` }).trailer).toBe(id);
  });

  it('age certificates: certification, then mpaa_rating, then age; empty, 0, N/A and free text are ignored', () => {
    expect(xtreamDetails({ certification: 'M/12', mpaa_rating: 'PG', age: '16+' }).certification).toBe('M/12');
    expect(xtreamDetails({ mpaa_rating: 'R' }).certification).toBe('R');
    expect(xtreamDetails({ age: 16 }).certification).toBe('16');
    expect(xtreamDetails({ age: '  16+ ' }).certification).toBe('16+');
    for (const v of ['', ' ', '0', 'N/A', 'n/a', 'null', '-', 'Not Rated', 'This film is suitable for most audiences']) {
      expect(xtreamDetails({ age: v, mpaa_rating: v, certification: v }).certification, v).toBeUndefined();
    }
    expect(xtreamDetails({ age: 0 }).certification).toBeUndefined();
  });

  it('panels without the new fields (and M3U-like empty blocks) are unchanged; junk TMDB ids are dropped', () => {
    const plain = xtreamDetails({ name: 'X', plot: 'P', movie_image: 'http://img/p.jpg' });
    expect(plain).toEqual({ synopsis: 'P', poster: 'http://img/p.jpg' });
    for (const v of ['', '0', 'abc', '12a', -5, '99999999999']) expect(xtreamDetails({ tmdb_id: v as string }).tmdbId, String(v)).toBeUndefined();
    expect(xtreamDetails({ tmdb_id: ' 27205 ' }).tmdbId).toBe('27205');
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
