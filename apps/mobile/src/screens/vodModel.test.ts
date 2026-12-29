import type { Episode, MediaItem } from '@nexus/core';
import { t } from '../i18n';
import { ALL, FAVOURITES, cardMeta, cardScore, filterMedia, genresOf, isAdultMedia, mediaMeta, nextUp, ratingOptions, ratingScore, runtime, shownRating, sortMedia, yearOptions } from './vodModel';

const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem => ({ id, kind: 'movie', title, year: 0, genres: [], synopsis: '', ...extra });
const ep = (id: string, season: number, episode: number): Episode => ({ id, season, episode, title: `E${episode}`, durationSec: 0, url: 'http://x' });

describe('vod metadata', () => {
  it('leaves unknown year, genre and duration out (no "0", no "undefined")', () => {
    expect(mediaMeta(movie('a', 'A'), t)).toBe('');
    expect(cardMeta(movie('a', 'A'))).toBe('');
    expect(mediaMeta(movie('a', 'A', { year: 2020, genres: ['Drama', 'Crime', 'War'], durationSec: 5400 }), t)).toBe('2020 · Drama, Crime · 1h 30m');
    expect(runtime(0, t)).toBe('');
    expect(runtime(2700, t)).toBe('45m');
    const series: MediaItem = { ...movie('s', 'S', { year: 2021 }), kind: 'series', episodes: [ep('1', 1, 1), ep('2', 2, 1)] };
    expect(mediaMeta(series, t)).toBe('2021 · 2 seasons');
  });

  it('reads only star scores as ratings, not age certificates', () => {
    expect(ratingScore(movie('a', 'A', { rating: '★ 7.4' }))).toBe(7.4);
    expect(ratingScore(movie('a', 'A', { rating: '12' }))).toBeUndefined();
  });

  it('flags adult provider categories', () => {
    expect(isAdultMedia(movie('a', 'A', { genres: ['XXX | Adults'] }))).toBe(true);
    expect(isAdultMedia(movie('a', 'A', { genres: ['Drama'] }))).toBe(false);
  });
});

describe('vod sorting and filtering', () => {
  const items = [
    movie('1', 'Zeta', { year: 2001, genres: ['Drama'], rating: '★ 6.0' }),
    movie('2', 'Álpha', { year: 0, genres: ['Comedy', 'Drama'] }),
    movie('3', 'beta', { year: 2024, genres: ['Drama'], rating: '★ 8.1' }),
  ];

  it('sorts by provider order and A–Z (accent/case-insensitive)', () => {
    expect(sortMedia(items, 'added', 'en').map((m) => m.id)).toEqual(['1', '2', '3']);
    expect(sortMedia(items, 'az', 'en').map((m) => m.id)).toEqual(['2', '3', '1']);
  });

  it('lists the years present (newest first) and rating buckets with counts, and filters by them', () => {
    const more = [...items, movie('4', 'Four', { year: 2024, rating: '★ 9.2' }), movie('5', 'Five', { year: 2001, rating: '12' })];
    expect(yearOptions(more)).toEqual([{ year: 2024, count: 2 }, { year: 2001, count: 2 }]);
    expect(ratingOptions(more)).toEqual([
      { value: '9', count: 1 }, { value: '8', count: 2 }, { value: '7', count: 2 }, { value: '6', count: 3 }, { value: '5', count: 3 }, { value: 'none', count: 2 },
    ]);
    const f = (o: object) => filterMedia(more, { genre: ALL, query: '', favourites: [], ...o }).map((m) => m.id);
    expect(f({ year: 2024 })).toEqual(['3', '4']);
    expect(f({ rating: '8' })).toEqual(['3', '4']);
    expect(f({ rating: 'none' })).toEqual(['2', '5']);
    expect(f({ year: 2001, rating: '6' })).toEqual(['1']);
    expect(f({})).toHaveLength(5);
  });

  it('filters by genre, favourites and accent-insensitive search', () => {
    expect(genresOf(items)).toEqual(['Drama', 'Comedy']);
    expect(filterMedia(items, { genre: 'Comedy', query: '', favourites: [] }).map((m) => m.id)).toEqual(['2']);
    expect(filterMedia(items, { genre: FAVOURITES, query: '', favourites: ['3'] }).map((m) => m.id)).toEqual(['3']);
    expect(filterMedia(items, { genre: ALL, query: 'alpha', favourites: [] }).map((m) => m.id)).toEqual(['2']);
    expect(filterMedia(items, { genre: ALL, query: '2024', favourites: [] }).map((m) => m.id)).toEqual(['3']);
  });
});

describe('series next up', () => {
  const series: MediaItem = { ...movie('s', 'S'), kind: 'series', episodes: [ep('e3', 2, 1), ep('e1', 1, 1), ep('e2', 1, 2)] };
  const lib = (progress: Record<string, { position: number; duration: number; updatedAt: number }> = {}, watched: string[] = []) =>
    ({ progress, watched: Object.fromEntries(watched.map((id) => [id, { at: 1 }])) });

  it('starts at the first episode in viewing order when nothing was watched', () => {
    expect(nextUp(series, lib())).toMatchObject({ kind: 'start', episode: { id: 'e1' } });
  });

  it('resumes the most recently played episode', () => {
    expect(nextUp(series, lib({ e1: { position: 10, duration: 100, updatedAt: 1 }, e3: { position: 20, duration: 100, updatedAt: 9 } })))
      .toMatchObject({ kind: 'resume', episode: { id: 'e3' } });
  });

  it('continues after the last watched episode, then wraps to an earlier gap, then offers to watch again', () => {
    expect(nextUp(series, lib({}, ['e1']))).toMatchObject({ kind: 'continue', episode: { id: 'e2' } });
    expect(nextUp(series, lib({}, ['e3']))).toMatchObject({ kind: 'continue', episode: { id: 'e1' } });
    expect(nextUp(series, lib({}, ['e1', 'e2', 'e3']))).toMatchObject({ kind: 'again', episode: { id: 'e1' } });
  });

  it('ignores progress and watched marks of other series', () => {
    expect(nextUp(series, lib({ other: { position: 10, duration: 100, updatedAt: 5 } }, ['other']))).toMatchObject({ kind: 'start' });
    expect(nextUp({ ...series, episodes: [] }, lib())).toEqual({ kind: 'none' });
  });
});

describe('ratings shown on cards and pages (device test: "★ 16.0")', () => {
  it('a card shows a score out of 10 only; a certificate or an out-of-scale value shows nothing in the corner', () => {
    expect(cardScore(movie('a', 'A', { rating: '★ 7.4' }))).toBe('7.4');
    expect(cardScore(movie('a', 'A', { rating: '★ 8' }))).toBe('8.0');
    expect(cardScore(movie('a', 'A', { rating: '★ 16.0' }))).toBeUndefined(); // cached before the provider fix
    expect(cardScore(movie('a', 'A', { rating: '★ 10.0' }))).toBeUndefined(); // a placeholder for unrated releases
    expect(ratingScore(movie('a', 'A', { rating: '★ 10.0' }))).toBeUndefined(); // so not "top rated" either
    expect(cardScore(movie('a', 'A', { rating: '12' }))).toBeUndefined();
    expect(cardScore(movie('a', 'A'))).toBeUndefined();
  });
  it('pages: a score above 10 is left out; certificates stay as written', () => {
    expect(shownRating('★ 7.4')).toBe('★ 7.4');
    expect(shownRating('★ 16.0')).toBeUndefined();
    expect(shownRating('★ 10.0')).toBeUndefined();
    expect(shownRating('M/16')).toBe('M/16');
    expect(shownRating(undefined)).toBeUndefined();
  });
});
