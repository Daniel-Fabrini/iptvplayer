import { imageUrl, xtreamEpisodeImage, xtreamEpisodes, type XtreamEpisode } from '../src/xtream';

const creds = { server: 'http://p.example', username: 'u', password: 'p' };

/** 44 episodes whose artwork field changes per episode, like real panels mixing TMDB and local metadata. */
function season(n = 44): XtreamEpisode[] {
  return Array.from({ length: n }, (_, k) => {
    const i = k + 1;
    const info: XtreamEpisode['info'] = { duration: '00:42:00' };
    switch (i % 8) {
      case 0: info.movie_image = `https://img.example/ep${i}.jpg`; break;
      case 1: info.movie_image = ''; info.cover_big = ` https://img.example/big${i}.jpg `; break;
      case 2: info.movie_image = 'null'; info.still_path = `/still${i}.jpg`; break;
      case 3: info.cover = `http://img.example/c${i}.png`; break;
      case 4: info.thumbnail = [`https://img.example/t${i}.webp`]; break;
      case 5: info.movie_image = '   '; break; // nothing on info: episode-level stream_icon
      case 6: info.backdrop_path = ['', `/bd${i}.jpg`]; break;
      case 7: break; // still_path at episode level
    }
    const e: XtreamEpisode = { id: 1000 + i, episode_num: String(i), title: `Hercai ${i}`, container_extension: 'mkv', info };
    if (i % 8 === 5) e.stream_icon = `https://img.example/icon${i}.jpg`;
    if (i % 8 === 7) e.still_path = `/s${i}.jpg`;
    return e;
  });
}

describe('Xtream episode artwork', () => {
  it('gives every one of 44 episodes a thumbnail whatever field the provider used', () => {
    const eps = xtreamEpisodes(creds, { episodes: { 1: season(), 2: season(20), 3: season(10) } });
    const s1 = eps.filter((e) => e.season === 1);
    expect(s1).toHaveLength(44);
    for (const e of s1) expect(e.thumbnail).toMatch(/^https?:\/\/\S+$/);
    expect(s1[1]!.thumbnail).toBe('https://image.tmdb.org/t/p/w300/still2.jpg');
    expect(s1[0]!.thumbnail).toBe('https://img.example/big1.jpg');
    expect(s1[5]!.thumbnail).toBe('https://image.tmdb.org/t/p/w300/bd6.jpg');
    expect(s1[6]!.thumbnail).toBe('https://image.tmdb.org/t/p/w300/s7.jpg');
    expect(s1[12]!.thumbnail).toBe('https://img.example/icon13.jpg');
  });

  it('ignores empty, "null", non-strings and non-image values', () => {
    for (const v of ['', '  ', 'null', 'NULL', 'undefined', 0, null, {}, [], ['null'], 'ftp://x/y.jpg', 'abc', '/not-an-image'])
      expect(imageUrl(v)).toBeUndefined();
    expect(imageUrl('//cdn.example/a.jpg')).toBe('https://cdn.example/a.jpg');
    expect(xtreamEpisodeImage({ id: 1, episode_num: 1, info: { movie_image: 'null', cover_big: '' } })).toBeUndefined();
  });

  it('accepts seasons as an array and keeps the order', () => {
    const eps = xtreamEpisodes(creds, { episodes: [season(44)] as unknown as XtreamEpisode[][] });
    expect(eps.map((e) => e.episode)).toEqual(Array.from({ length: 44 }, (_, k) => k + 1));
  });
});
