import type { MediaItem } from '@nexus/core';
import type { LibraryState } from '../../state/library';
import type { MediaList } from '../../state/mediaLists';
import { ALL, FAVOURITES, filterMedia, ratingScore, sortMedia, type RatingFilter, type SortKey } from '../vodModel';
import { continueWatchingSteps, topFeatured, topFeaturedSteps, type ContinueEntry } from '../home/homeModel';
import { pacer, runSteps } from '../../data/steps';

/**
 * Pure rules of the Movies catalogue (Module 3): which rails exist and what they hold, the poster grid of a
 * category with search / filters / sort, and "You might also like". Only real data: a rail with nothing real to
 * show does not exist. Every pass over the catalogue is one linear scan with bounded work per title (top-k
 * insertion), so 10 000+ titles stay cheap on a TV box.
 */

export const LIST_PREFIX = '\u0000list:';
export const listCategory = (id: string) => `${LIST_PREFIX}${id}`;
export const listIdOf = (category: string) => (category.startsWith(LIST_PREFIX) ? category.slice(LIST_PREFIX.length) : undefined);
export const isGenreCategory = (category: string) => category !== ALL && category !== FAVOURITES && !listIdOf(category);

/** Cards per rail. */
export const RAIL_SIZE = 20;
/** Computed rails (top rated, recent, genres) need at least this many titles; personal rails one. */
export const MIN_COMPUTED_RAIL = 3;
export const HERO_SLIDES = 6;

export type RailKind = 'favourites' | 'list' | 'top' | 'recent' | 'all' | 'genre';
export interface MovieRail {
  /** Stable id: 'favourites', 'list:<id>', 'top', 'recent', 'all', 'genre:<name>'. */
  id: string;
  kind: RailKind;
  /** The list or genre name (other rails take a translated title). */
  name?: string;
  items: MediaItem[];
  /** Titles behind "See all" (the grid it opens). */
  total: number;
  /** What "See all" opens. */
  category: string;
  /** A sort "See all" applies (top rated → rating, recent → year). */
  sort?: SortKey;
}

/**
 * The `limit` best items by `score` (higher first) in one pass, ties in catalogue order; items scored
 * `undefined` are skipped. No sort of the whole catalogue.
 */
export function topBy<T>(items: readonly T[], limit: number, score: (x: T) => number | undefined): T[] {
  return runSteps(topBySteps(items, limit, score, 0));
}

/** `topBy`, pausing every `slice` items (data/steps). */
export function* topBySteps<T>(items: readonly T[], limit: number, score: (x: T) => number | undefined, slice: number): Generator<void, T[], void> {
  if (limit <= 0) return [];
  const pause = pacer(slice);
  const best: { x: T; s: number }[] = [];
  for (const x of items) {
    if (pause.tick()) yield;
    const s = score(x);
    if (s === undefined || !Number.isFinite(s)) continue;
    if (best.length === limit && s <= best[best.length - 1]!.s) continue;
    let i = best.length;
    while (i > 0 && best[i - 1]!.s < s) i--;
    best.splice(i, 0, { x, s });
    if (best.length > limit) best.pop();
  }
  return best.map((b) => b.x);
}

/** The hero: up to six movies, artwork first, then the provider's rating, then the newest year (Home's rule); finished ones last. */
export function heroMovies(movies: readonly MediaItem[], lib: Pick<LibraryState, 'watched'>, max = HERO_SLIDES): MediaItem[] {
  return topFeatured(movies, max, { watched: lib.watched });
}

/** `heroMovies`, pausing every `slice` titles (data/steps). */
export const heroMoviesSteps = (movies: readonly MediaItem[], lib: Pick<LibraryState, 'watched'>, max = HERO_SLIDES, slice = 0): Generator<void, MediaItem[], void> =>
  topFeaturedSteps(movies, max, { watched: lib.watched }, slice);

/**
 * Movies of `ids` (favourites, a list), in that order, among the visible catalogue. A title marked under several of
 * its language versions (`byId` maps every version's id to its title) is listed once, where it first appears.
 */
export function resolveIds(ids: readonly string[], byId: ReadonlyMap<string, MediaItem>): MediaItem[] {
  const out: MediaItem[] = [];
  const seen = new Set<MediaItem>();
  for (const id of ids) { const m = byId.get(id); if (m && !seen.has(m)) { seen.add(m); out.push(m); } }
  return out;
}

/** Score used inside genre rails: artwork first, then the rating, then the newest year (finished titles last). */
const railScore = (watched: Readonly<Record<string, unknown>>) => (m: MediaItem) =>
  (m.poster ? 1_000_000 : 0) + (ratingScore(m) ?? 0) * 10_000 + (m.year > 0 ? m.year : 0) - (watched[m.id] ? 2_000_000 : 0);

export interface RailsInput {
  movies: readonly MediaItem[];
  lib: Pick<LibraryState, 'progress' | 'watched' | 'favoriteMedia'>;
  lists: readonly MediaList[];
  /** Genres in the viewer's order (category order), with their real counts. */
  genres: readonly string[];
  genreCounts: ReadonlyMap<string, number>;
  byId: ReadonlyMap<string, MediaItem>;
}

/**
 * The rails of the default view, in order: Favourites, one per list of the viewer's, Top rated (real provider
 * scores only), Recent releases (by year), All movies (provider order), then one per genre. "Continue watching"
 * is separate (`continuingMovies`).
 */
export function movieRails(input: RailsInput, size = RAIL_SIZE): MovieRail[] {
  return runSteps(movieRailsSteps(input, size, 0));
}

/** `movieRails`, pausing every `slice` titles (data/steps): computed ahead of the screen's first visit. */
export function* movieRailsSteps({ movies, lib, lists, genres, genreCounts, byId }: RailsInput, size = RAIL_SIZE, slice = 0): Generator<void, MovieRail[], void> {
  const pause = pacer(slice);
  const rails: MovieRail[] = [];
  const favs = resolveIds(lib.favoriteMedia, byId);
  if (favs.length) rails.push({ id: 'favourites', kind: 'favourites', items: favs.slice(0, size), total: favs.length, category: FAVOURITES });
  for (const l of lists) {
    const items = resolveIds(l.items, byId);
    if (items.length) rails.push({ id: `list:${l.id}`, kind: 'list', name: l.name, items: items.slice(0, size), total: items.length, category: listCategory(l.id) });
  }
  let scored = 0, dated = 0;
  for (const m of movies) { if (pause.tick()) yield; if (ratingScore(m) !== undefined) scored++; if (m.year > 0) dated++; }
  if (scored >= MIN_COMPUTED_RAIL) {
    const top = yield* topBySteps(movies, size, (m) => { const s = ratingScore(m); return s === undefined ? undefined : s * 10_000 + (m.year > 0 ? m.year : 0); }, slice);
    rails.push({ id: 'top', kind: 'top', items: top, total: scored, category: ALL, sort: 'rating' });
  }
  if (dated >= MIN_COMPUTED_RAIL) {
    const recent = yield* topBySteps(movies, size, (m) => (m.year > 0 ? m.year * 100 + (m.poster ? 10 : 0) + (ratingScore(m) ?? 0) : undefined), slice);
    rails.push({ id: 'recent', kind: 'recent', items: recent, total: dated, category: ALL, sort: 'year' });
  }
  if (movies.length) rails.push({ id: 'all', kind: 'all', items: movies.slice(0, size), total: movies.length, category: ALL });
  const wanted = genres.filter((g) => (genreCounts.get(g) ?? 0) >= MIN_COMPUTED_RAIL);
  if (wanted.length) {
    const buckets = yield* genreBucketsSteps(movies, new Set(wanted), size, railScore(lib.watched), slice);
    for (const g of wanted) {
      const items = buckets.get(g);
      if (items?.length) rails.push({ id: `genre:${g}`, kind: 'genre', name: g, items, total: genreCounts.get(g) ?? items.length, category: g });
    }
  }
  return rails;
}

/** Per genre, its `size` best titles by `score`, in one pass over the catalogue. */
export function genreBuckets(movies: readonly MediaItem[], genres: ReadonlySet<string>, size: number, score: (m: MediaItem) => number): Map<string, MediaItem[]> {
  return runSteps(genreBucketsSteps(movies, genres, size, score, 0));
}

/** `genreBuckets`, pausing every `slice` titles (data/steps). */
export function* genreBucketsSteps(movies: readonly MediaItem[], genres: ReadonlySet<string>, size: number, score: (m: MediaItem) => number, slice: number): Generator<void, Map<string, MediaItem[]>, void> {
  const pause = pacer(slice);
  const best = new Map<string, { m: MediaItem; s: number }[]>();
  for (const m of movies) {
    if (pause.tick()) yield;
    let s: number | undefined;
    for (const g of new Set(m.genres)) {
      if (!genres.has(g)) continue;
      s ??= score(m);
      let b = best.get(g);
      if (!b) best.set(g, (b = []));
      if (b.length === size && s <= b[b.length - 1]!.s) continue;
      let i = b.length;
      while (i > 0 && b[i - 1]!.s < s) i--;
      b.splice(i, 0, { m, s });
      if (b.length > size) b.pop();
    }
  }
  return new Map([...best].map(([g, b]) => [g, b.map((x) => x.m)]));
}

/** "Continue watching" for Movies: films in progress, most recent first (Home's rule, films only). */
export function continuingMovies(movies: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>, limit = RAIL_SIZE): ContinueEntry[] {
  return runSteps(continuingMoviesSteps(movies, lib, limit, 0));
}

/** `continuingMovies`, pausing every `slice` titles (data/steps). */
export function* continuingMoviesSteps(movies: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>, limit = RAIL_SIZE, slice = 0): Generator<void, ContinueEntry[], void> {
  return (yield* continueWatchingSteps(movies, lib, limit, slice)).filter((e) => !e.episode);
}

/**
 * "You might also like": titles sharing the most genres with `anchor`, then with artwork, a good rating, the same
 * decade; finished ones last; never the anchor itself. Titles sharing no genre are never suggested.
 */
export function similarMovies(anchor: MediaItem, movies: readonly MediaItem[], opts: { limit?: number; watched?: Readonly<Record<string, unknown>> } = {}): MediaItem[] {
  const genres = new Set(anchor.genres);
  if (!genres.size) return [];
  const decade = anchor.year > 0 ? Math.floor(anchor.year / 10) : -1;
  return topBy(movies, opts.limit ?? RAIL_SIZE, (m) => {
    if (m.id === anchor.id) return undefined;
    let shared = 0;
    for (const g of new Set(m.genres)) if (genres.has(g)) shared++;
    if (!shared) return undefined;
    return shared * 100 + (m.poster ? 20 : 0) + (ratingScore(m) ?? 0) + (decade >= 0 && m.year > 0 && Math.floor(m.year / 10) === decade ? 5 : 0) - (opts.watched?.[m.id] ? 60 : 0);
  });
}

export interface GridInput {
  /** The catalogue sorted with `sort` (memoised by the screen: one sort per sort choice). */
  sorted: readonly MediaItem[];
  category: string;
  query: string;
  year: number;
  rating: RatingFilter;
  sort: SortKey;
  favourites: readonly string[];
  lists: readonly MediaList[];
  byId: ReadonlyMap<string, MediaItem>;
  locale: string;
}

/**
 * The poster grid of a category: All, Favourites, a genre, or one of the viewer's lists (in the order titles were
 * added to it when the sort is "Recently added"), then search, year and rating filters.
 */
export function gridItems(g: GridInput): MediaItem[] {
  const listId = listIdOf(g.category);
  if (listId !== undefined) {
    const list = g.lists.find((l) => l.id === listId);
    const items = list ? resolveIds(list.items, g.byId) : [];
    const ordered = g.sort === 'added' ? items : sortMedia(items, g.sort, g.locale);
    return filterMedia(ordered, { genre: ALL, query: g.query, favourites: [], year: g.year, rating: g.rating });
  }
  return filterMedia(g.sorted, { genre: g.category, query: g.query, favourites: g.favourites, year: g.year, rating: g.rating });
}

/** The default view (hero + rails) shows when nothing narrows the catalogue and no grid of all titles was asked for. */
export const showsRails = (v: { category: string; query: string; year: number; rating: RatingFilter; browseAll: boolean }) =>
  v.category === ALL && !v.query.trim() && !v.year && !v.rating && !v.browseAll;

/** How many of year / rating filter are in use. */
export const activeFilterCount = (v: { year: number; rating: RatingFilter }) => (v.year ? 1 : 0) + (v.rating ? 1 : 0);
