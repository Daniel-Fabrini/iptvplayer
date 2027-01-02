import type { MediaItem } from '@nexus/core';
import { ALL, FAVOURITES, genreCountsOf, sortMedia } from '../vodModel';
import {
  activeFilterCount, continuingMovies, genreBuckets, gridItems, heroMovies, isGenreCategory, listCategory, listIdOf, movieRails, RAIL_SIZE, resolveIds,
  showsRails, similarMovies, topBy,
} from './moviesModel';
import type { MediaList } from '../../state/mediaLists';

const mv = (id: string, extra: Partial<MediaItem> = {}): MediaItem => ({ id, kind: 'movie', title: `Title ${id}`, year: 0, genres: [], synopsis: '', ...extra });
const list = (id: string, name: string, items: string[]): MediaList => ({ id, name, items, createdAt: 1, updatedAt: 1 });
const byIdOf = (items: MediaItem[]) => new Map(items.map((m) => [m.id, m]));
const noLib = { progress: {}, watched: {}, favoriteMedia: [] as string[] };

describe('movies model: selection helpers', () => {
  it('topBy keeps the best k in one pass, ties in catalogue order, skipping unscored items', () => {
    const items = [3, 9, 1, 9, 7, 5].map((n, i) => ({ n, i }));
    expect(topBy(items, 3, (x) => x.n).map((x) => x.i)).toEqual([1, 3, 4]);
    expect(topBy(items, 2, (x) => (x.n > 6 ? x.n : undefined)).map((x) => x.n)).toEqual([9, 9]);
    expect(topBy(items, 0, (x) => x.n)).toEqual([]);
  });

  it('categories: lists are prefixed ids, genres are everything else', () => {
    expect(listIdOf(listCategory('l_1'))).toBe('l_1');
    expect(listIdOf('Drama')).toBeUndefined();
    expect([ALL, FAVOURITES, listCategory('x'), 'Drama'].map(isGenreCategory)).toEqual([false, false, false, true]);
  });

  it('the hero: artwork first, then rating, then the newest year; finished titles last', () => {
    const items = [mv('a', { rating: '★ 9.5' }), mv('b', { poster: 'p', rating: '★ 6.0', year: 2001 }), mv('c', { poster: 'p', rating: '★ 8.0' }), mv('d', { poster: 'p', rating: '★ 9.9' })];
    expect(heroMovies(items, { watched: {} }, 3).map((m) => m.id)).toEqual(['d', 'c', 'b']);
    expect(heroMovies(items, { watched: { d: { at: 1 } } }, 3).map((m) => m.id)).toEqual(['c', 'b', 'a']);
  });

  it('resolves ids in their own order, skipping titles the catalogue no longer has', () => {
    const items = [mv('a'), mv('b')];
    expect(resolveIds(['b', 'gone', 'a'], byIdOf(items)).map((m) => m.id)).toEqual(['b', 'a']);
  });
});

describe('movies model: rails', () => {
  const catalogue = [
    mv('a', { genres: ['Drama'], year: 2001, rating: '★ 6.1', poster: 'p' }),
    mv('b', { genres: ['Action', 'Drama'], year: 2020, rating: '★ 8.4' }),
    mv('c', { genres: ['Drama'], year: 2010, rating: '★ 7.0', poster: 'p' }),
    mv('d', { genres: ['Comedy'], year: 2015 }),
    mv('e', { genres: ['Action'] }),
  ];
  const input = (over: Partial<Parameters<typeof movieRails>[0]> = {}) => ({
    movies: catalogue, lib: noLib, lists: [], genres: ['Drama', 'Action', 'Comedy'], genreCounts: genreCountsOf(catalogue), byId: byIdOf(catalogue), ...over,
  });

  it('only real rails, in order: favourites, lists, top rated, recent, all, then genres with enough titles', () => {
    const rails = movieRails(input({
      lib: { ...noLib, favoriteMedia: ['c', 'missing'] },
      lists: [list('l1', 'Weekend', ['e', 'a']), list('l2', 'Empty', ['gone'])],
    }));
    expect(rails.map((r) => r.id)).toEqual(['favourites', 'list:l1', 'top', 'recent', 'all', 'genre:Drama']);
    expect(rails.find((r) => r.id === 'list:l1')!.items.map((m) => m.id)).toEqual(['e', 'a']);
    expect(rails.find((r) => r.id === 'top')!.items.map((m) => m.id)).toEqual(['b', 'c', 'a']); // scores only
    expect(rails.find((r) => r.id === 'top')!.sort).toBe('rating');
    expect(rails.find((r) => r.id === 'recent')!.items.map((m) => m.id)).toEqual(['b', 'd', 'c', 'a']); // years only
    expect(rails.find((r) => r.id === 'all')!).toMatchObject({ total: 5, category: ALL });
    expect(rails.find((r) => r.id === 'genre:Drama')!).toMatchObject({ total: 3, category: 'Drama' });
    // Inside a genre: artwork first, then the rating.
    expect(rails.find((r) => r.id === 'genre:Drama')!.items.map((m) => m.id)).toEqual(['c', 'a', 'b']);
  });

  it('a catalogue without ratings or years has no top rated / recent rails, and genres follow the viewer\'s order', () => {
    const plain = Array.from({ length: 6 }, (_, i) => mv(`m${i}`, { genres: [i % 2 ? 'B' : 'A'] }));
    const rails = movieRails({ movies: plain, lib: noLib, lists: [], genres: ['B', 'A'], genreCounts: genreCountsOf(plain), byId: byIdOf(plain) });
    expect(rails.map((r) => r.id)).toEqual(['all', 'genre:B', 'genre:A']);
    expect(movieRails({ movies: [], lib: noLib, lists: [], genres: [], genreCounts: new Map(), byId: new Map() })).toEqual([]);
  });

  it('rails are bounded whatever the catalogue size, genre buckets in one pass', () => {
    const big = Array.from({ length: 5000 }, (_, i) => mv(`m${i}`, { genres: [`G${i % 3}`, 'All'], year: 1950 + (i % 70), rating: `★ ${(i % 90) / 10 + 1}` }));
    const rails = movieRails({ movies: big, lib: noLib, lists: [], genres: ['G0', 'G1', 'G2'], genreCounts: genreCountsOf(big), byId: byIdOf(big) });
    for (const r of rails) expect(r.items.length).toBeLessThanOrEqual(RAIL_SIZE);
    const buckets = genreBuckets(big, new Set(['G1']), 5, (m) => m.year);
    expect([...buckets.keys()]).toEqual(['G1']);
    expect(buckets.get('G1')!.every((m) => m.year === 2019)).toBe(true);
  });

  it('Continue watching keeps films in progress, most recent first; finished ones leave it', () => {
    const lib = { progress: { a: { position: 600, duration: 6000, updatedAt: 2 }, c: { position: 60, duration: 6000, updatedAt: 9 }, b: { position: 100, duration: 6000, updatedAt: 5 } }, watched: { b: { at: 10 } } };
    expect(continuingMovies(catalogue, lib).map((e) => e.item.id)).toEqual(['c', 'a']);
  });
});

describe('movies model: suggestions and the grid', () => {
  it('"You might also like": most shared genres first, never the title itself, never unrelated titles, finished last', () => {
    const anchor = mv('x', { genres: ['Drama', 'Crime'], year: 2012 });
    const items = [anchor, mv('a', { genres: ['Drama'] }), mv('b', { genres: ['Crime', 'Drama'] }), mv('c', { genres: ['Comedy'] }), mv('d', { genres: ['Drama', 'Crime'], year: 2015 }), mv('e', { genres: ['Drama', 'Crime'], poster: 'p' })];
    expect(similarMovies(anchor, items).map((m) => m.id)).toEqual(['e', 'd', 'b', 'a']);
    expect(similarMovies(anchor, items, { watched: { e: { at: 1 } } }).map((m) => m.id)).toEqual(['d', 'b', 'e', 'a']);
    expect(similarMovies(mv('y'), items)).toEqual([]);
  });

  it('grid of a category with search, year and rating filters; a list keeps its own order unless sorted', () => {
    const items = [mv('a', { title: 'Zulu', genres: ['Drama'], year: 2001 }), mv('b', { title: 'Alpha', genres: ['Action'], year: 2020, rating: '★ 8' }), mv('c', { title: 'Midway', genres: ['Drama'], year: 2010 })];
    const base = { sorted: items, query: '', year: 0, rating: '' as const, sort: 'added' as const, favourites: ['b'], lists: [list('l', 'L', ['c', 'a'])], byId: byIdOf(items), locale: 'en' };
    const ids = (g: Partial<Parameters<typeof gridItems>[0]>) => gridItems({ ...base, category: ALL, ...g }).map((m) => m.id);
    expect(ids({})).toEqual(['a', 'b', 'c']);
    expect(ids({ category: 'Drama' })).toEqual(['a', 'c']);
    expect(ids({ category: FAVOURITES })).toEqual(['b']);
    expect(ids({ category: listCategory('l') })).toEqual(['c', 'a']);
    expect(ids({ category: listCategory('l'), sort: 'az' })).toEqual(['c', 'a']); // Midway, Zulu
    expect(ids({ category: listCategory('l'), sort: 'year' })).toEqual(['c', 'a']); // 2010, 2001
    expect(gridItems({ ...base, lists: [list('l', 'L', ['a', 'c'])], category: listCategory('l') }).map((m) => m.id)).toEqual(['a', 'c']);
    expect(ids({ category: listCategory('gone') })).toEqual([]);
    expect(ids({ query: 'mid' })).toEqual(['c']);
    expect(ids({ year: 2020 })).toEqual(['b']);
    expect(ids({ rating: '7' })).toEqual(['b']);
    expect(ids({ sorted: sortMedia(items, 'az', 'en') })).toEqual(['b', 'c', 'a']);
  });

  it('the rails show only while nothing narrows the catalogue', () => {
    const v = { category: ALL, query: '', year: 0, rating: '' as const, browseAll: false };
    expect(showsRails(v)).toBe(true);
    expect(showsRails({ ...v, browseAll: true })).toBe(false);
    expect(showsRails({ ...v, category: 'Drama' })).toBe(false);
    expect(showsRails({ ...v, query: ' x ' })).toBe(false);
    expect(showsRails({ ...v, query: '   ' })).toBe(true);
    expect(showsRails({ ...v, year: 2001 })).toBe(false);
    expect(showsRails({ ...v, rating: '7' })).toBe(false);
    expect(activeFilterCount({ year: 2001, rating: '7' })).toBe(2);
    expect(activeFilterCount({ year: 0, rating: '' })).toBe(0);
  });
});
