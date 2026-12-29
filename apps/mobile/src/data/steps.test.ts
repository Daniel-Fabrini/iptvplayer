import type { Episode, MediaItem } from '@nexus/core';
import { INPUT_PAUSE_MS, runInSlices, runStepsInSlices } from './idle';
import { _clearSharedMemo, hasSharedMemo } from './memo';
import { filterSteps, runSteps } from './steps';
import { genreCountsOf, genreCountsSteps } from '../screens/vodModel';
import { continuingMovies, continuingMoviesSteps, genreBuckets, genreBucketsSteps, heroMovies, heroMoviesSteps, movieRails, movieRailsSteps, topBy, topBySteps } from '../screens/movies/moviesModel';
import { becauseYouWatched, becauseYouWatchedSteps, continueWatching, continueWatchingSteps, recommendedForYou, recommendedForYouSteps, topFeatured, topFeaturedSteps, viewHistory } from '../screens/home/homeModel';
import { prepareTitles, titleIndex, titleIndexSteps, titlesOf, visibleTitles, visibleTitlesSteps } from '../screens/titleVersions';
import { applyCategoryOrder, readCategoryOrder } from '../layout/categoryOrder';
import { genresOfList, genreCountsOfList, prepareCatalogueScreens, railsValue, continuingValue, heroValue, watchedTitlesOf, catalogueTitles } from '../screens/movies/catalogueData';
import { library } from '../state/library';
import { mediaLists } from '../state/mediaLists';

/**
 * Work done ahead (the catalogue gathered during the splash, Filmes / Séries computed while the viewer is on Home,
 * Home's recommendation rails) runs the screens' own computations in slices: the same results, in small steps.
 */
const GENRES = ['Drama', 'Comédia', 'Ação', 'Terror', 'Documentário', 'Romance'];
const ep = (id: string, season: number, episode: number): Episode => ({ id, season, episode, title: `E${episode}`, durationSec: 1500, url: `http://x/${id}.mp4` });
function catalogue(n: number): MediaItem[] {
  const out: MediaItem[] = [];
  for (let i = 0; i < n; i++) {
    const tag = i < n / 3 ? [' (Dublado)', ' (Legendado)', ' [DUAL]'][i % 3] : '';
    const series = i % 7 === 0;
    out.push({
      id: series ? `xtseries:${i}` : `xtvod:${i}`, kind: series ? 'series' : 'movie', title: `Título ${Math.floor(i / 3)}${tag}`, year: 1990 + (i % 30),
      genres: [GENRES[i % GENRES.length]!, ...(i % 4 === 0 ? [GENRES[(i + 2) % GENRES.length]!] : [])], synopsis: '', sourceId: 's1',
      ...(i % 3 ? { poster: `http://p/${i}.jpg` } : {}), ...(i % 5 ? { rating: `★ ${(i % 90) / 10}` } : {}),
      ...(series && i % 2 === 0 ? { episodes: [ep(`xtep:${i}a`, 1, 1), ep(`xtep:${i}b`, 1, 2)] } : { url: `http://x/${i}.mp4` }),
    });
  }
  return out;
}
const items = catalogue(1500);
const lib = {
  progress: { 'xtvod:1': { position: 600, duration: 6000, updatedAt: 5 }, 'xtvod:400': { position: 900, duration: 6000, updatedAt: 9 }, 'xtep:14a': { position: 300, duration: 1500, updatedAt: 7 } },
  watched: { 'xtvod:2': { at: 3 }, 'xtvod:50': { at: 4 } },
  favoriteMedia: ['xtvod:10', 'xtvod:11'],
};
const sliced = <T>(g: Generator<void, T, void>) => { let pauses = 0; let r = g.next(); while (!r.done) { pauses++; r = g.next(); } return { value: r.value, pauses }; };

beforeEach(() => _clearSharedMemo());

describe('stepped computations give the screens\' results', () => {
  const titles = titlesOf(items);
  const movies = titles.filter((m) => m.kind === 'movie');

  it('in slices and at once alike', () => {
    const byId = titleIndex(movies);
    const counts = genreCountsOf(movies);
    const score = (m: MediaItem) => m.year;
    const rails = { movies, lib, lists: [{ id: 'l', name: 'Mine', items: ['xtvod:20', 'xtvod:21'], createdAt: 1, updatedAt: 1 }], genres: GENRES, genreCounts: counts, byId };
    for (const slice of [1, 7, 400]) {
      const r = sliced(movieRailsSteps(rails, 20, slice));
      expect(r.value).toEqual(movieRails(rails, 20));
      expect(r.pauses).toBeGreaterThan(0);
      expect(sliced(topBySteps(movies, 12, score, slice)).value).toEqual(topBy(movies, 12, score));
      expect(sliced(genreBucketsSteps(movies, new Set(GENRES), 9, score, slice)).value).toEqual(genreBuckets(movies, new Set(GENRES), 9, score));
      expect(sliced(genreCountsSteps(movies, slice)).value).toEqual(counts);
      expect(sliced(continueWatchingSteps(titles, lib, 20, slice)).value).toEqual(continueWatching(titles, lib));
      expect(sliced(continuingMoviesSteps(movies, lib, 20, slice)).value).toEqual(continuingMovies(movies, lib));
      expect(sliced(topFeaturedSteps(movies, 16, { watched: lib.watched }, slice)).value).toEqual(topFeatured(movies, 16, { watched: lib.watched }));
      expect(sliced(heroMoviesSteps(movies, lib, 6, slice)).value).toEqual(heroMovies(movies, lib));
      expect(sliced(titleIndexSteps(movies, slice)).value).toEqual(byId);
      expect(sliced(filterSteps(movies, (m) => m.year > 2000, slice)).value).toEqual(movies.filter((m) => m.year > 2000));
    }
  });

  it('the recommendation rails', () => {
    const history = viewHistory(titles, lib);
    const now = 1_760_000_000_000;
    const because = becauseYouWatched(history, titles, { now, limit: 16 });
    expect(sliced(becauseYouWatchedSteps(history, titles, { now, limit: 16 }, 5)).value).toEqual(because);
    const skip = new Set(because?.items.map((m) => m.id));
    expect(sliced(recommendedForYouSteps(history, titles, { now, limit: 16, skip }, 5)).value).toEqual(recommendedForYou(history, titles, { now, limit: 16, skip }));
  });

  it('the titles a screen lists', () => {
    const fresh = items.map((m) => ({ ...m }));
    const r = sliced(visibleTitlesSteps(fresh, { kind: 'series', adultUnlocked: false }, 50));
    expect(r.pauses).toBeGreaterThan(0);
    expect(r.value).toBe(visibleTitles(fresh, { kind: 'series', adultUnlocked: false })); // kept: the screen gets that very list
    expect(runSteps(visibleTitlesSteps(fresh, { kind: 'movie', adultUnlocked: true }, 0))).toEqual(titlesOf(fresh).filter((m) => m.kind === 'movie'));
  });
});

describe('work done ahead', () => {
  it('prepareTitles gathers the catalogue in slices; titlesOf then finds it', async () => {
    const fresh = items.map((m) => ({ ...m }));
    const expected = titlesOf(items.map((m) => ({ ...m })));
    await prepareTitles(fresh, { idle: false, sliceMs: 1 });
    const ready = titlesOf(fresh);
    expect(ready.map((m) => [m.id, m.title, m.versions?.map((v) => v.item.id)])).toEqual(expected.map((m) => [m.id, m.title, m.versions?.map((v) => v.item.id)]));
    await prepareTitles(fresh);
    expect(titlesOf(fresh)).toBe(ready);
  });

  it('prepareCatalogueScreens leaves Filmes and Séries their hero, "Continue watching" and rails ready', async () => {
    library.reload();
    const fresh = items.map((m) => ({ ...m }));
    prepareCatalogueScreens(fresh);
    const l = library.get();
    const { lists } = mediaLists.get();
    await vi.waitFor(() => {
      for (const kind of ['movie', 'series'] as const) {
        const titles = catalogueTitles(kind, fresh, false);
        const watched = watchedTitlesOf(kind, l.watched, titles);
        const genres = applyCategoryOrder(genresOfList(titles), readCategoryOrder(`${kind}:all`));
        const a = { titles, lib: l, watched, lists, genres, genreCounts: genreCountsOfList(titles), byId: titleIndex(titles) };
        for (const v of [heroValue(kind, titles, watched), continuingValue(kind, titles, l), railsValue(kind, false, a), railsValue(kind, true, a)]) expect(hasSharedMemo(v.slot, v.deps)).toBe(true);
      }
    });
  });

  it('runInSlices: small slices, a pause after a key press, and a stop when aborted', async () => {
    let n = 0;
    expect(await runInSlices(() => ++n >= 50, { idle: false, sliceMs: 1 })).toBe(true);
    expect(n).toBe(50);
    const ctl = new AbortController();
    const stopped = runInSlices(() => false, { idle: false, signal: ctl.signal });
    ctl.abort();
    expect(await stopped).toBe(false);
    expect(await runStepsInSlices((function* () { yield; yield; return 'done'; })(), { idle: false })).toBe('done');
    // A key press holds the next slice back.
    let ran = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    const t0 = performance.now();
    await runInSlices(() => { ran++; return true; }, { idle: false });
    expect(ran).toBe(1);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(INPUT_PAUSE_MS - 20);
  });
});
