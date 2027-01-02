import type { MediaItem } from '@nexus/core';
import { runStepsInSlices } from '../../data/idle';
import { perList, sharedMemo, sharedValueSteps, type SharedValue } from '../../data/memo';
export { sharedValue } from '../../data/memo';
import { runSteps, SLICE } from '../../data/steps';
import { readCategoryOrder, applyCategoryOrder } from '../../layout/categoryOrder';
import { library, type LibraryState } from '../../state/library';
import { mediaLists, type MediaList } from '../../state/mediaLists';
import { parental } from '../../state/parentalPin';
import type { ContinueEntry } from '../home/homeModel';
import { continuingSeries } from '../series/seriesModel';
import { titleIndex, titleIndexSteps, titleWatchedMap, visibleTitles, visibleTitlesSteps } from '../titleVersions';
import { genreCountsSteps, genresByCount, isDemoMedia } from '../vodModel';
import { HERO_SLIDES, RAIL_SIZE, continuingMoviesSteps, heroMoviesSteps, movieRailsSteps, type MovieRail } from './moviesModel';

/**
 * What the Movies and Series catalogues derive from the whole catalogue (titles, genres, hero, "Continue watching",
 * rails), in one place: the screen computes it while rendering, and `prepareCatalogueScreens` computes the same
 * values ahead, in idle slices, so the first visit of Filmes / Séries finds them ready. Each value is kept across
 * visits (data/memo) under the same slot and dependencies, whichever of the two computed it.
 */

export type CatalogueKind = 'movie' | 'series';
export const NO_GENRES: string[] = [];

/** A computation short enough to run in one piece (a few milliseconds on a TV box). */
function* whole<T>(compute: () => T): Generator<void, T, void> { return compute(); }

/** The titles of one kind (titleVersions `visibleTitles`: gathered once per catalogue). */
export const catalogueTitles = (kind: CatalogueKind, data: readonly MediaItem[], adultUnlocked: boolean): MediaItem[] =>
  visibleTitles(data, { kind, adultUnlocked });
export const demoMixOf = perList((items: readonly MediaItem[]) => {
  const hasDemo = items.some(isDemoMedia);
  return { hasDemo, mixed: hasDemo && items.some((m) => !isDemoMedia(m)) };
});
export const genreCountsOfList = perList((items: readonly MediaItem[]) => runSteps(genreCountsSteps(items, 0)));
/** Genres by how many titles carry them (from the counts: one pass over the catalogue, not two). */
export const genresOfList = perList((items: readonly MediaItem[]) => genresByCount(genreCountsOfList(items)));
/** "Finished titles last" in rankings, whichever version was watched. */
export const watchedTitlesOf = (kind: CatalogueKind, watched: LibraryState['watched'], titles: readonly MediaItem[]): LibraryState['watched'] =>
  sharedMemo(`${kind}:watched`, [watched, titles], () => titleWatchedMap(watched, titles));

export const heroValue = (kind: CatalogueKind, titles: readonly MediaItem[], watched: LibraryState['watched']): SharedValue<MediaItem[]> => ({
  slot: `${kind}:hero`, deps: [titles, watched], steps: (slice) => heroMoviesSteps(titles, { watched }, HERO_SLIDES, slice),
});

export const continuingValue = (kind: CatalogueKind, titles: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>): SharedValue<ContinueEntry[]> => {
  const own = { progress: lib.progress, watched: lib.watched };
  return {
    slot: `${kind}:continuing`, deps: [titles, lib.progress, lib.watched],
    steps: (slice) => (kind === 'series' ? whole(() => continuingSeries(titles, own)) : continuingMoviesSteps(titles, own, RAIL_SIZE, slice)),
  };
};

export interface RailsArgs {
  titles: readonly MediaItem[];
  lib: Pick<LibraryState, 'progress' | 'favoriteMedia'>;
  watched: LibraryState['watched'];
  lists: readonly MediaList[];
  /** Genres in the viewer's order (category order). */
  genres: readonly string[];
  genreCounts: ReadonlyMap<string, number>;
  byId: ReadonlyMap<string, MediaItem>;
}
/** The rails: first without the genre rails (`ready` false, the first paint), then with them. */
export const railsValue = (kind: CatalogueKind, ready: boolean, a: RailsArgs): SharedValue<MovieRail[]> => {
  const genres = ready ? a.genres : NO_GENRES;
  return {
    slot: `${kind}:rails:${ready ? 'all' : 'first'}`,
    deps: [a.titles, a.lib.progress, a.lib.favoriteMedia, a.watched, a.lists, genres.join('\u0000'), a.genreCounts, a.byId],
    steps: (slice) => movieRailsSteps({
      movies: a.titles, lib: { progress: a.lib.progress, favoriteMedia: a.lib.favoriteMedia, watched: a.watched }, lists: a.lists, genres, genreCounts: a.genreCounts, byId: a.byId,
    }, RAIL_SIZE, slice),
  };
};

/** Everything the default view (hero and rails) of one catalogue computes on its first visit, step by step. */
function* catalogueAhead(kind: CatalogueKind, data: readonly MediaItem[]): Generator<void, void, void> {
  // The viewer's state as the screen will read it (the same store snapshots its hooks return).
  const adultUnlocked = parental().adultUnlocked;
  const lib = library.get();
  const { lists } = mediaLists.get();
  const titles = yield* visibleTitlesSteps(data, { kind, adultUnlocked }, SLICE); // (catalogueTitles)
  yield;
  demoMixOf(titles);
  const byId = titleIndex.has(titles) ? titleIndex(titles) : titleIndex.set(titles, yield* titleIndexSteps(titles, SLICE));
  yield;
  const genreCounts = genreCountsOfList.has(titles) ? genreCountsOfList(titles) : genreCountsOfList.set(titles, yield* genreCountsSteps(titles, SLICE));
  const genres = genresOfList(titles);
  const watched = watchedTitlesOf(kind, lib.watched, titles);
  yield;
  yield* sharedValueSteps(heroValue(kind, titles, watched));
  yield;
  yield* sharedValueSteps(continuingValue(kind, titles, lib));
  const rails = { titles, lib, watched, lists, genres: applyCategoryOrder(genres, readCategoryOrder(`${kind}:all`)), genreCounts, byId };
  yield* sharedValueSteps(railsValue(kind, false, rails));
  yield* sharedValueSteps(railsValue(kind, true, rails));
}

let ahead: AbortController | undefined;
/**
 * Computes what Filmes and Séries need on their first visit, ahead, while the viewer is elsewhere (Home): in idle
 * slices of a few milliseconds that stop for a moment after any key press (data/idle), never in one long task. A new
 * catalogue replaces the work in progress.
 */
export function prepareCatalogueScreens(data: readonly MediaItem[]): void {
  ahead?.abort();
  const ctl = new AbortController();
  ahead = ctl;
  function* both(): Generator<void, void, void> {
    yield* catalogueAhead('movie', data);
    yield* catalogueAhead('series', data);
  }
  void runStepsInSlices(both(), { signal: ctl.signal }).finally(() => { if (ahead === ctl) ahead = undefined; });
}
