import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { MediaItem } from '@nexus/core';
import { Button, Chip, ChipRow, Icon, IconButton, PosterCard, Rail, SectionHeader, Skeleton, StateView } from '@nexus/ui';
import { useMedia, useSourceManager } from '../../data/DataContext';
import { perList, sharedMemo } from '../../data/memo';
import { library, progressRatio, useLibrary } from '../../state/library';
import { useMediaLists } from '../../state/mediaLists';
import { useParental } from '../../state/parentalPin';
import { AddPlaylistPrompt, DemoBadge } from '../../layout/common';
import { SearchButton, SearchSheet } from '../../layout/Search';
import { CategoryOrderSheet, ReorderChip, reorderFor, useCategoryOrder } from '../../layout/categoryOrder';
import { reveal } from '../../layout/remoteNavigation';
import { useLocale, useT, type MessageKey } from '../../i18n';
import { HomeHero } from '../home/HomeHero';
import type { ContinueEntry } from '../home/homeModel';
import {
  ALL, FAVOURITES, PAGE_SIZE, REVEAL_AHEAD, filterMedia, genreCountsOf, genresOf, isDemoMedia, nextUp, ratingOptions, readSort, runtime,
  sortMedia, writeSort, yearOptions, type RatingFilter, type SortKey,
} from '../vodModel';
import {
  activeFilterCount, continuingMovies, gridItems, heroMovies, listCategory, listIdOf, movieRails, showsRails, type MovieRail,
} from './moviesModel';
import { CATALOGUE, SERIES_CATALOGUE, findRestoreTarget, moviesView, recallFocus, rememberFocus, restoreSelector, seriesView, type CatalogueView } from './moviesView';
import { MovieCard } from './MovieCard';
import { MovieDetailsPage } from './MovieDetailsPage';
import { SeriesDetailsPage } from '../series/SeriesDetailsPage';
import { continuingSeries } from '../series/seriesModel';
import { activeItem, inAnyList, titleIndex, titleWatchedMap, visibleTitles } from '../titleVersions';
import { useVersionChoices } from '../../state/versionChoice';
import { CategoriesSheet, CategoryItems, FiltersSheet, ListsSheet, ManageListSheet, SORT_LABELS, SortSheet, type CategoryCounts } from './MovieSheets';
import '../vod.css';
import '../home/home.css';
import './movies.css';
import '../series/series.css';

const SEARCH_DEBOUNCE_MS = 250;
const NONE: MediaItem[] = [];
const NO_GENRES: string[] = [];
const NO_RAILS: MovieRail[] = [];
const NO_CONTINUE: ContinueEntry[] = [];
/**
 * What the catalogue screens derive from the whole catalogue, once per list of titles (data/memo): a tab switch
 * remounts the screen, and these passes over tens of thousands of titles were redone on every visit.
 */
const demoMixOf = perList((items: readonly MediaItem[]) => {
  const hasDemo = items.some(isDemoMedia);
  return { hasDemo, mixed: hasDemo && items.some((m) => !isDemoMedia(m)) };
});
const genresOfList = perList(genresOf);
const genreCountsOfList = perList(genreCountsOf);
/** Rails mounted per step as the viewer moves down (each holds up to 20 posters, loaded lazily): small steps, ahead of focus. */
const RAIL_STEP = 2;
const mainEl = () => document.getElementById('main');

/** True once the first frame is painted: the genre rails (a pass over the whole catalogue) are built then. */
function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => { const id = setTimeout(() => setReady(true), 32); return () => clearTimeout(id); }, []);
  return ready;
}

/** The control focused now, as a selector that finds it again after the view changes (cards, hero, toolbar). */
function currentRestore(): string | undefined {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body) return undefined;
  const marked = a.closest<HTMLElement>('[data-restore-key]');
  if (marked?.dataset.restoreKey) return restoreSelector(marked.dataset.restoreKey);
  if (a.closest('.home-hero__details')) return '.home-hero__details';
  if (a.closest('[data-hero-list]')) return '[data-hero-list]';
  if (a.matches('[data-nav-primary]')) return '.movies-hero [data-nav-primary]';
  return undefined;
}

/** What differs between the Movies and the Series catalogues (everything else is one implementation). */
export interface CatalogueConfig {
  kind: 'movie' | 'series';
  /** Remembered view (category, filters, revealed cards) and the focus-memory context of the catalogue. */
  view: CatalogueView;
  context: string;
  heading: MessageKey;
  toolbar: MessageKey;
  rails: MessageKey;
  grid: MessageKey;
  search: MessageKey;
  empty: MessageKey;
  allTitle: MessageKey;
  topTitle: MessageKey;
  noResultsHint: MessageKey;
  emptyListHint: MessageKey;
  deleteListConfirm: MessageKey;
}

const MOVIES: CatalogueConfig = {
  kind: 'movie', view: moviesView, context: CATALOGUE, heading: 'nav.cinema', toolbar: 'movies.toolbar', rails: 'movies.rails', grid: 'vod.movies',
  search: 'vod.searchMovies', empty: 'vod.emptyMovies', allTitle: 'movies.allMovies', topTitle: 'movies.topRated', noResultsHint: 'movies.noResultsHint',
  emptyListHint: 'movies.emptyListHint', deleteListConfirm: 'movies.deleteListConfirm',
};
const SERIES: CatalogueConfig = {
  kind: 'series', view: seriesView, context: SERIES_CATALOGUE, heading: 'nav.series', toolbar: 'series.toolbar', rails: 'series.rails', grid: 'vod.series',
  search: 'vod.searchSeries', empty: 'vod.emptySeries', allTitle: 'series.allSeries', topTitle: 'series.topRated', noResultsHint: 'series.noResultsHint',
  emptyListHint: 'series.emptyListHint', deleteListConfirm: 'series.deleteListConfirm',
};

/**
 * Movies ("Filmes", Module 3). The catalogue opens on a cinematic hero of featured films and rails (Continue
 * watching, Favourites, the viewer's lists, Top rated, Recent releases, All movies, one per genre); a genre, a list,
 * Favourites, a search, a filter or a sort shows a poster grid instead (progressive, with the category column on TV
 * and chips on phones). A title opens its full details page (`?item=`; Back closes it and focus returns to the card
 * that opened it). Adult titles stay hidden until the parental PIN unlocks them. A title the provider lists once per
 * language version ("Filme (Dublado)", "Filme (Legendado)"…) is one card (titleVersions `titlesOf`, after the
 * parental filters); `?item=` of any of its versions opens it, and its page offers "Versão".
 */
export function Movies() {
  return <Catalogue cfg={MOVIES} />;
}

/**
 * Series ("Séries", Module 4): the same catalogue for series. Continue watching holds one card per series (its
 * episode in progress, "S2 E5 · 12 min left"); the hero's Play continues the next episode (a series whose episodes
 * are not known yet loads them first); a series opens its full details page with seasons and episodes.
 */
export function SeriesCatalogue() {
  return <Catalogue cfg={SERIES} />;
}

function Catalogue({ cfg }: { cfg: CatalogueConfig }) {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const media = useMedia();
  const lib = useLibrary();
  const { lists } = useMediaLists();
  const par = useParental();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('item');
  const ready = useAfterFirstPaint();

  const remembered = cfg.view.get();
  const isSeries = cfg.kind === 'series';
  const [category, setCategoryState] = useState(remembered.category);
  const [input, setInput] = useState(remembered.query);
  const [query, setQuery] = useState(remembered.query);
  const [year, setYear] = useState(remembered.year);
  const [rating, setRating] = useState<RatingFilter>(remembered.rating);
  const [limit, setLimit] = useState(remembered.limit);
  const [browseAll, setBrowseAll] = useState(remembered.browseAll);
  const [railCount, setRailCount] = useState(remembered.railCount);
  const [sort, setSortState] = useState<SortKey>(() => readSort(cfg.kind));
  const [sheet, setSheet] = useState<null | 'categories' | 'sort' | 'filters' | 'newList'>(null);
  const [listFor, setListFor] = useState<MediaItem | null>(null);
  const [managing, setManaging] = useState(false);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => { cfg.view.set({ category, query, year, rating, limit, browseAll, railCount }); }, [cfg.view, category, query, year, rating, limit, browseAll, railCount]);
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(''), 2600); return () => clearTimeout(id); }, [note]);

  // Debounced search: filtering thousands of titles on every keystroke would stutter on TV boxes.
  useEffect(() => {
    if (input === query) return;
    const id = setTimeout(() => setQuery(input), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [input, query]);

  // One item per title: its language versions gathered (in the profile's catalogue, adult entries kept apart and hidden
  // until unlocked, so a hidden version never joins). Gathered once per catalogue, shared with Home and Search.
  const movies = useMemo(() => visibleTitles(media.data ?? NONE, { kind: cfg.kind, adultUnlocked: par.adultUnlocked }), [media.data, cfg.kind, par.adultUnlocked]);
  const { hasDemo, mixed } = demoMixOf(movies);
  // Every version's id finds its title (links, favourites and list entries made on any version).
  const byId = titleIndex(movies);
  const choices = useVersionChoices();
  // "Finished titles last" in rankings, whichever version was watched.
  const watchedTitles = sharedMemo(`${cfg.kind}:watched`, [lib.watched, movies], () => titleWatchedMap(lib.watched, movies));
  const genres = genresOfList(movies);
  const catOrder = useCategoryOrder(`${cfg.kind}:all`, genres);
  const genreCounts = genreCountsOfList(movies);
  const counts: CategoryCounts = useMemo(() => {
    // Titles, not marks: a title marked under two of its versions counts once.
    const titlesIn = (ids: readonly string[]) => { const s = new Set<MediaItem>(); for (const id of ids) { const m = byId.get(id); if (m) s.add(m); } return s.size; };
    return { all: movies.length, favourites: titlesIn(lib.favoriteMedia), lists: new Map(lists.map((l) => [l.id, titlesIn(l.items)])), genres: genreCounts };
  }, [movies.length, lib.favoriteMedia, lists, byId, genreCounts]);

  const listId = listIdOf(category);
  const activeList = listId !== undefined ? lists.find((l) => l.id === listId) : undefined;
  const activeCategory = category === ALL || category === FAVOURITES || (listId !== undefined ? !!activeList : genres.includes(category)) ? category : ALL;
  const railsView = showsRails({ category: activeCategory, query, year, rating, browseAll });

  // ---- grid (a category, a search, a filter or a sort) ----
  // Kept across visits (data/memo): coming back to a sorted grid of thousands of titles does not sort it again.
  const sorted = railsView ? NONE : sharedMemo(`${cfg.kind}:sorted`, [movies, sort, locale], () => sortMedia(movies, sort, locale));
  const base = railsView ? NONE : sharedMemo(`${cfg.kind}:grid`, [sorted, activeCategory, query, sort, lib.favoriteMedia, lists, byId, locale],
    () => gridItems({ sorted, category: activeCategory, query, year: 0, rating: '', sort, favourites: lib.favoriteMedia, lists, byId, locale }));
  const visible = railsView ? NONE : sharedMemo(`${cfg.kind}:visible`, [base, year, rating], () => filterMedia(base, { genre: ALL, query: '', favourites: [], year, rating }));
  const shown = visible.slice(0, limit);
  const remaining = visible.length - shown.length;
  // Filter options count the titles of the current category and search (computed only while the sheet is open).
  const optionsOf = railsView ? movies : base;
  const years = useMemo(() => (sheet === 'filters' ? yearOptions(optionsOf) : []), [sheet, optionsOf]);
  const ratings = useMemo(() => (sheet === 'filters' ? ratingOptions(optionsOf) : []), [sheet, optionsOf]);

  // ---- rails (the default view) ----
  // Kept across visits (data/memo), with everything they read as dependencies. The genre rails still come one step
  // after the first paint (`ready`), each step in its own slot.
  const slides = railsView ? sharedMemo(`${cfg.kind}:hero`, [movies, watchedTitles], () => heroMovies(movies, { watched: watchedTitles })) : NONE;
  const continuing = railsView ? sharedMemo(`${cfg.kind}:continuing`, [movies, lib.progress, lib.watched],
    () => (isSeries ? continuingSeries : continuingMovies)(movies, { progress: lib.progress, watched: lib.watched })) : NO_CONTINUE;
  const railGenres = ready ? catOrder.ordered : NO_GENRES;
  const rails = railsView ? sharedMemo(`${cfg.kind}:rails:${ready ? 'all' : 'first'}`,
    [movies, lib.progress, lib.favoriteMedia, watchedTitles, lists, railGenres.join('\u0000'), genreCounts, byId],
    () => movieRails({ movies, lib: { progress: lib.progress, favoriteMedia: lib.favoriteMedia, watched: watchedTitles }, lists, genres: railGenres, genreCounts, byId })) : NO_RAILS;

  // A new list (another category, search, filter or sort) starts at its top, from the first page.
  const filterKey = `${railsView}\n${activeCategory}\n${query}\n${sort}\n${year}\n${rating}`;
  const lastFilterKey = useRef(filterKey);
  const pendingFocus = useRef<'grid' | 'rails' | null>(null);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return;
    lastFilterKey.current = filterKey;
    setLimit(PAGE_SIZE);
    const main = mainEl();
    const inColumn = !!document.activeElement?.closest('[data-nav-zone="sidebar"]');
    if (main && !inColumn) main.scrollTop = 0;
  }, [filterKey]);
  // After "See all" (or a pick in a sheet) focus goes to the first poster of the new view.
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || selectedId) return;
    const el = want === 'grid'
      ? document.querySelector<HTMLElement>('#main .movies-grid .nx-card') ?? document.querySelector<HTMLElement>('#main .movies-empty button')
      : document.querySelector<HTMLElement>('#main .movies-hero [data-nav-primary]') ?? document.querySelector<HTMLElement>('#main .movies-rails .nx-card');
    if (!el) return;
    pendingFocus.current = null;
    el.focus({ preventScroll: true });
  });

  const setCategory = (c: string) => { setCategoryState(c); setBrowseAll(false); };
  const pick = (c: string) => { setCategory(c); pendingFocus.current = showsRails({ category: c, query, year, rating, browseAll: false }) ? 'rails' : 'grid'; };
  const setSort = (s: SortKey) => { setSortState(s); writeSort(cfg.kind, s); if (railsView) setBrowseAll(true); pendingFocus.current = 'grid'; };
  const clearFilters = () => { setInput(''); setQuery(''); setYear(0); setRating(''); };
  const showMore = useCallback(() => setLimit((n) => n + PAGE_SIZE), []);

  // Reveal more cards as the end of the grid approaches; the button covers browsers without IntersectionObserver.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || remaining <= 0 || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) showMore(); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [remaining, showMore, shown.length]);
  // Rails mount in steps: when the last ones come near (touch scrolling) or get focus (remote).
  const railSentinel = useRef<HTMLDivElement>(null);
  // Without IntersectionObserver (old WebViews, tests) every rail is mounted: nothing would reveal the rest.
  const shownRails = typeof IntersectionObserver === 'undefined' ? rails.length : railCount;
  const moreRails = rails.length > shownRails;
  useEffect(() => {
    const el = railSentinel.current;
    if (!el || !moreRails || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setRailCount((n) => n + RAIL_STEP); }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [moreRails, railCount]);
  const railFocused = (index: number) => { if (index + 4 > railCount && moreRails) setRailCount(Math.min(rails.length, index + 4 + RAIL_STEP)); };

  // ---- details page ----
  const openDetails = (m: MediaItem, restore?: string) => {
    rememberFocus(cfg.context, { scrollTop: mainEl()?.scrollTop ?? 0, restore: restore ?? currentRestore() });
    const next = new URLSearchParams(params); next.set('item', m.id); setParams(next);
  };
  // Stable for the memoised cards: a new page or a re-render of the screen never re-renders the cards already there.
  const openRef = useRef(openDetails);
  openRef.current = openDetails;
  const openCard = useCallback((m: MediaItem) => openRef.current(m), []);
  const openOther = (m: MediaItem) => { const next = new URLSearchParams(params); next.set('item', m.id); setParams(next); };
  // Closing the page is a Back when the app opened it (the previous screen or title comes back, as with the remote's
  // Back); a page opened directly (deep link, first screen) gives way to the catalogue.
  const closeDetails = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof idx === 'number' && idx > 0) { navigate(-1); return; }
    const next = new URLSearchParams(params); next.delete('item'); setParams(next, { replace: true });
  };
  const closeToGrid = () => { const next = new URLSearchParams(params); next.delete('item'); setParams(next, { replace: true }); };
  const seeGenre = (g: string) => { setCategory(g); pendingFocus.current = 'grid'; closeToGrid(); };
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const showDetails = !!selectedId && (!!selected || !media.data);

  // Back from a title's page: the catalogue as it was, focus on the card (or hero button) that opened it.
  const lastSelected = useRef(showDetails ? selectedId : null);
  useLayoutEffect(() => {
    const prev = lastSelected.current;
    lastSelected.current = showDetails ? selectedId : null;
    if (!prev || showDetails) return;
    const main = mainEl();
    const memory = recallFocus(cfg.context);
    if (pendingFocus.current) return; // "See all" from the page: the new grid takes focus
    if (main && memory) main.scrollTop = memory.scrollTop;
    const target = findRestoreTarget(main, memory?.restore);
    if (target && main) { target.focus({ preventScroll: true }); reveal(main, target); }
  }, [showDetails, selectedId]);

  // Series hero, a series whose episodes are not known yet: Play loads them (one get_series_info), then plays the
  // episode "Continue" points to once the catalogue holds them (the player finds episodes there). No episodes or a
  // failure: its details page, which says why.
  const sources = useSourceManager();
  const [starting, setStarting] = useState<string | null>(null);
  const startSeries = (m: MediaItem) => {
    // A series with language versions starts in the version it opens in (the viewer's choice, history, language).
    const v = activeItem(m, { choices, lib: library.get(), locale });
    if (!v.sourceId || typeof sources?.loadEpisodes !== 'function') { openDetails(m, '.movies-hero [data-nav-primary]'); return; }
    setStarting(v.id);
    sources.loadEpisodes(v.sourceId, v.id).then(
      (eps) => { if (!eps.length) { setStarting(null); openDetails(m, '.movies-hero [data-nav-primary]'); } },
      () => { setStarting(null); openDetails(m, '.movies-hero [data-nav-primary]'); },
    );
  };
  useEffect(() => {
    if (!starting) return;
    const title = byId.get(starting);
    const s = title?.versions?.find((x) => x.item.id === starting)?.item ?? title;
    if (!title || !s?.episodes?.length) return;
    setStarting(null);
    const next = nextUp(s, library.get());
    if (next.kind !== 'none' && next.episode.url) navigate(`/player/episode/${encodeURIComponent(next.episode.id)}`);
    else openDetails(title, '.movies-hero [data-nav-primary]');
  }, [starting, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  const openLists = (m: MediaItem) => setListFor(m);
  const sheets = (
    <>
      <ListsSheet open={!!listFor || sheet === 'newList'} item={listFor ?? undefined} onClose={() => { setListFor(null); if (sheet === 'newList') setSheet(null); }}
        onCreated={(id, name) => { setNote(t('movies.listCreated', { name })); if (!listFor) pick(listCategory(id)); }} />
    </>
  );

  if (showDetails) {
    return (
      <div className={`screen screen--movies${isSeries ? ' screen--series' : ''} is-detail`}>
        {!selected ? <DetailsSkeleton /> : isSeries ? (
          <SeriesDetailsPage key={selected.id} item={selected} catalogue={movies} onClose={closeDetails} onOpen={openOther} onSeeAll={seeGenre} onAddToList={openLists} />
        ) : (
          <MovieDetailsPage key={selected.id} item={selected} catalogue={movies} onClose={closeDetails} onOpen={openOther} onSeeAll={seeGenre} onAddToList={openLists} />
        )}
        {sheets}
        <div className="nx-toast" aria-live="polite" aria-atomic="true">{note}</div>
      </div>
    );
  }

  const sortLabel = t(SORT_LABELS[sort]);
  const filters = activeFilterCount({ year, rating });
  const categoryName = activeCategory === ALL ? t('vod.all') : activeCategory === FAVOURITES ? t('vod.favourites') : activeList ? activeList.name : activeCategory;
  const ratingLabel = (r: RatingFilter) => (r === 'none' ? t('vod.noRating') : t('vod.ratingAtLeast', { value: r }));
  const railTitle = (r: MovieRail) => (r.kind === 'favourites' ? t('vod.favourites') : r.kind === 'top' ? t(cfg.topTitle) : r.kind === 'recent' ? t('movies.recentReleases') : r.kind === 'all' ? t(cfg.allTitle) : r.name ?? '');
  const seeAll = (r: MovieRail) => {
    if (r.sort) { setSortState(r.sort); writeSort(cfg.kind, r.sort); }
    if (r.category === ALL) { setCategoryState(ALL); setBrowseAll(true); } else setCategory(r.category);
    pendingFocus.current = 'grid';
  };
  const loaded = !!media.data;
  const failed = media.status === 'error' && !media.data;
  const empty = loaded && movies.length === 0;

  const toolbar = (
    <div className="movies-toolbar" data-nav-scroll-top="" aria-label={t(cfg.toolbar)} role="group">
      <SearchButton query={query} onOpen={() => setSearching(true)} onClear={() => { setInput(''); setQuery(''); }} className="movies-toolbar__search" />
      {railsView ? (
        <button type="button" className="movies-tool movies-tool--category" onClick={() => setSheet('categories')} aria-label={t('movies.categoryOf', { name: categoryName })} disabled={!loaded || empty}>
          <Icon name="grid" size={18} />
          <span className="movies-tool__text">{t('movies.categories')}</span>
          <Icon name="chevronRight" size={16} className="movies-tool__chevron" />
        </button>
      ) : (
        <p className="movies-toolbar__title" aria-live="polite">
          <span className="movies-toolbar__name">{categoryName}</span>
          <span className="movies-toolbar__count">{t('vod.titles', { count: visible.length })}</span>
        </p>
      )}
      <span className="movies-toolbar__spacer" />
      {hasDemo && <DemoBadge />}
      <button type="button" className="movies-tool movies-tool--sort" onClick={() => setSheet('sort')} aria-label={t('movies.sortBy', { sort: sortLabel })} disabled={!loaded || empty}>
        <Icon name="sort" size={18} /><span className="movies-tool__text">{sortLabel}</span>
      </button>
      <button type="button" className={`movies-tool movies-tool--filters${filters ? ' is-active' : ''}`} onClick={() => setSheet('filters')} aria-pressed={filters > 0}
        aria-label={filters ? t('movies.filtersActive', { count: filters }) : t('movies.filters')} disabled={!loaded || empty}>
        <Icon name="filter" size={18} /><span className="movies-tool__text">{t('movies.filters')}</span>
        {filters > 0 && <span className="movies-tool__badge" aria-hidden="true">{filters}</span>}
      </button>
      {activeList && (
        <button type="button" className="movies-tool movies-tool--manage" onClick={() => setManaging(true)} aria-label={t('movies.manageList')}>
          <Icon name="edit" size={18} /><span className="movies-tool__text">{t('movies.manageList')}</span>
        </button>
      )}
    </div>
  );

  const chips = loaded && movies.length > 0 && (
    <div className="movies-chips">
      <ChipRow label={t('vod.genres')}>
        <Chip selected={activeCategory === ALL} onClick={() => pick(ALL)}>{t('vod.all')}</Chip>
        <Chip selected={activeCategory === FAVOURITES} onClick={() => pick(FAVOURITES)}>{t('vod.favourites')}</Chip>
        {lists.map((l) => <Chip key={l.id} selected={activeCategory === listCategory(l.id)} onClick={() => pick(listCategory(l.id))}>{l.name}</Chip>)}
        {catOrder.ordered.map((g, i) => <ReorderChip key={g} selected={g === activeCategory} onClick={() => pick(g)} reorder={reorderFor(catOrder, g, i)}>{g}</ReorderChip>)}
      </ChipRow>
    </div>
  );

  const activeRow = !railsView && (query || year || rating) ? (
    <div className="movies-active" role="group" aria-label={t('movies.activeFilters')}>
      {query && <FilterChip label={t('search.current', { query })} remove={t('movies.removeFilter', { name: query })} onRemove={() => { setInput(''); setQuery(''); }} />}
      {year > 0 && <FilterChip label={String(year)} remove={t('movies.removeFilter', { name: String(year) })} onRemove={() => setYear(0)} />}
      {rating && <FilterChip label={ratingLabel(rating)} remove={t('movies.removeFilter', { name: ratingLabel(rating) })} onRemove={() => setRating('')} />}
      <button type="button" className="movies-active__clear" onClick={clearFilters}>{t('vod.clearFilters')}</button>
    </div>
  ) : null;

  const emptyGrid = () => {
    if (activeCategory === FAVOURITES && !query && !year && !rating) return <StateView kind="empty" icon="star" title={t('vod.noFavourites')} message={t('vod.noFavouritesHint')} />;
    if (activeList && !query && !year && !rating) return <StateView kind="empty" icon="folder" title={t('movies.emptyList')} message={t(cfg.emptyListHint)} />;
    return <StateView kind="empty" icon="search" title={t('vod.noResults')} message={t(cfg.noResultsHint)}
      action={query || year || rating ? <Button variant="secondary" onClick={clearFilters}>{t('vod.clearFilters')}</Button> : undefined} />;
  };

  return (
    <div className={`screen screen--movies${isSeries ? ' screen--series' : ''}${railsView ? ' is-rails' : ' is-grid'}`}>
      <h1 className="nx-visually-hidden">{t(cfg.heading)}</h1>
      {toolbar}
      {chips}
      <AddPlaylistPrompt />
      {failed ? (
        <StateView kind="error" title={t('vod.loadError')} message={media.error.message} onRetry={media.retry} />
      ) : !loaded ? (
        <div className="movies-loading" role="status" aria-label={t('vod.loading')} aria-busy="true">
          <div className="home-hero home-hero--loading movies-hero"><Skeleton height="100%" radius={0} /></div>
          <section className="vod-rail movies-rail" aria-hidden="true">
            <Rail label={t('vod.loading')}>{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="home-skeleton-poster" />)}</Rail>
          </section>
        </div>
      ) : empty ? (
        <StateView kind="empty" title={t(cfg.empty)} message={t('vod.emptyHint')} action={<Button icon="server" onClick={() => navigate('/sources')}>{t('vod.manageSources')}</Button>} />
      ) : railsView ? (
        <>
          {slides.length > 0 && (
            <div className="movies-hero">
              <HomeHero slides={slides} demo={slides.some(isDemoMedia)} onDetails={(m) => openDetails(m, '.home-hero__details')} onStartSeries={isSeries ? startSeries : undefined}
                extraActions={(m) => {
                  const inList = inAnyList(m, lists);
                  return (
                    <Button size="lg" variant="secondary" icon={inList ? 'check' : 'listAdd'} className="movies-hero__list" data-hero-list="" aria-label={t('movies.addToList')} onClick={() => openLists(m)}>
                      {inList ? t('movies.inLists') : t('movies.addToList')}
                    </Button>
                  );
                }} />
            </div>
          )}
          <div className="movies-rails" role="region" aria-label={t(cfg.rails)}>
            {continuing.length > 0 && <ContinueRail entries={continuing} onFocusRail={() => railFocused(0)} />}
            {rails.slice(0, shownRails).map((r, i) => (
              <MoviesRail key={r.id} rail={r} title={railTitle(r)} mixed={mixed} onOpen={openCard} onSeeAll={() => seeAll(r)} onFocusRail={() => railFocused(i)} />
            ))}
            {moreRails && <div ref={railSentinel} className="movies-rails__more" aria-hidden="true" />}
          </div>
        </>
      ) : (
        <>
          {activeRow}
          <div className="vod-layout movies-layout">
            <aside className="vod-category-rail movies-category-rail" data-nav-zone="sidebar" aria-label={t('vod.categoriesOf', { title: t(cfg.heading) })}>
              <CategoryItems value={activeCategory} onPick={(c) => setCategory(c)} counts={counts} lists={lists} order={catOrder}
                itemClass="vod-category-rail__item" labelClass="vod-category-rail__eyebrow" onNewList={() => setSheet('newList')} />
            </aside>
            <div className="vod-content movies-content">
              <p className="vod-count" aria-hidden="true">{t('vod.titles', { count: visible.length })}</p>
              {visible.length === 0 ? <div className="movies-empty">{emptyGrid()}</div> : (
                <>
                  <div className="poster-grid movies-grid" data-nav-zone="grid" role="list" aria-label={t(cfg.grid)}
                    onFocus={(e) => {
                      // D-pad: reveal the next page before focus reaches the last rows.
                      if (remaining <= 0) return;
                      const item = (e.target as HTMLElement).closest('[data-id]');
                      const index = item ? Array.prototype.indexOf.call(e.currentTarget.children, item) : -1;
                      if (index >= shown.length - REVEAL_AHEAD) showMore();
                    }}>
                    {shown.map((m) => <MovieCard key={m.id} item={m} restoreKey={`grid:${m.id}`} demoTag={mixed && isDemoMedia(m)} onOpen={openCard} />)}
                  </div>
                  {remaining > 0 && (
                    <div className="vod-more" ref={sentinel}>
                      <Button variant="secondary" onClick={showMore}>{t('vod.showMore', { count: Math.min(PAGE_SIZE, remaining) })}</Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}

      <CategoryOrderSheet order={catOrder} label={(g) => g} />
      <CategoriesSheet open={sheet === 'categories'} onClose={() => setSheet(null)} value={activeCategory} onPick={pick} counts={counts} lists={lists} order={catOrder}
        itemClass="movies-cat-sheet__item" labelClass="movies-cat-sheet__label" onNewList={() => setSheet('newList')} />
      <SortSheet open={sheet === 'sort'} value={sort} onPick={setSort} onClose={() => setSheet(null)} />
      <FiltersSheet open={sheet === 'filters'} years={years} ratings={ratings} year={year} rating={rating}
        onYear={(y) => { setYear(y); pendingFocus.current = 'grid'; }} onRating={(r) => { setRating(r); pendingFocus.current = 'grid'; }}
        onClear={() => { setYear(0); setRating(''); }} onClose={() => setSheet(null)} />
      <ManageListSheet list={managing ? activeList ?? null : null} onClose={() => setManaging(false)} onDeleted={(name) => { setNote(t('movies.listDeleted', { name })); pick(ALL); }} confirmKey={cfg.deleteListConfirm} />
      {sheets}
      <SearchSheet open={searching} onClose={() => { setQuery(input); setSearching(false); }} value={input} onChange={setInput}
        placeholder={t(cfg.search)} label={t(cfg.search)}>
        {query.trim() && <p className="search-sheet__count" aria-live="polite">{t('vod.titles', { count: visible.length })}</p>}
      </SearchSheet>
      <div className="nx-toast" aria-live="polite" aria-atomic="true">{note}</div>
    </div>
  );
}

function FilterChip({ label, remove, onRemove }: { label: string; remove: string; onRemove: () => void }) {
  return (
    <button type="button" className="movies-active__chip" aria-label={remove} onClick={onRemove}>
      <span>{label}</span><Icon name="close" size={14} />
    </button>
  );
}

/** A rail of posters with its title and "See all" (and a last tile with the real count when the rail shows only part). */
function MoviesRail({ rail, title, mixed, onOpen, onSeeAll, onFocusRail }: { rail: MovieRail; title: string; mixed: boolean; onOpen: (m: MediaItem) => void; onSeeAll: () => void; onFocusRail: () => void }) {
  const t = useT();
  return (
    <section className="vod-rail movies-rail" data-nav-section="" data-rail={rail.id} aria-label={title} onFocus={onFocusRail}>
      <SectionHeader title={title} action={<Button variant="ghost" data-see-all={rail.id} onClick={onSeeAll}>{t('home.seeAll')}</Button>} />
      <Rail label={title}>
        {rail.items.map((m) => <MovieCard key={m.id} item={m} restoreKey={`rail:${rail.id}:${m.id}`} demoTag={mixed && isDemoMedia(m)} onOpen={onOpen} />)}
        {rail.total > rail.items.length && (
          <div role="listitem" data-restore-key={`more:${rail.id}`}>
            <button type="button" className="movies-more-tile" onClick={onSeeAll} aria-label={`${title}: ${t('movies.seeAllTitles', { count: rail.total })}`}>
              <span className="movies-more-tile__icon" aria-hidden="true"><Icon name="grid" size={26} /></span>
              <span className="movies-more-tile__label">{t('home.seeAll')}</span>
              <span className="movies-more-tile__count">{t('vod.titles', { count: rail.total })}</span>
            </button>
          </div>
        )}
      </Rail>
    </section>
  );
}

/**
 * Continue watching: landscape cards with progress and time left (an episode also with its code, "S2 E5", and its
 * own still when the provider has one); OK resumes in the player.
 */
function ContinueRail({ entries, onFocusRail }: { entries: readonly ContinueEntry[]; onFocusRail: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <section className="vod-rail movies-rail movies-rail--continue" data-nav-section="" data-rail="continue" aria-label={t('home.continue')} onFocus={onFocusRail}>
      <SectionHeader title={t('home.continue')} />
      <Rail label={t('home.continue')}>
        {entries.map((x) => {
          const left = t('vod.timeLeft', { time: runtime(Math.max(60, x.remaining), t) });
          return (
          <div role="listitem" key={x.key} className="vod-rail-item" data-restore-key={`continue:${x.item.id}`}>
            <PosterCard id={x.item.id} shape="landscape" title={x.item.title} meta={x.episode ? `${t('series.code', { s: x.episode.season, e: x.episode.episode })} · ${left}` : left}
              image={x.episode?.thumbnail || x.item.poster}
              progress={progressRatio(x.progress)} progressLabel={t('vod.progress')} onSelect={() => navigate(x.route)} />
            <IconButton icon="close" size="sm" className="vod-rail-remove" data-nav-secondary="" label={t('home.removeContinue', { title: x.item.title })}
              onClick={() => library.removeFromContinue(x.progressId)} />
          </div>
          );
        })}
      </Rail>
    </section>
  );
}

/** While the catalogue loads under a deep link to a title: the page's shape, no invented text. */
function DetailsSkeleton() {
  const t = useT();
  return (
    <div className="movie-page movie-page--loading" role="status" aria-label={t('detail.loading')} aria-busy="true">
      <div className="movie-page__top">
        <Skeleton height={14} width={80} />
        <Skeleton height={44} width="46%" />
        <Skeleton height={16} width="34%" />
        <div className="movie-page__actions"><Skeleton height={48} width={180} radius={999} /><Skeleton height={48} width={140} radius={999} /></div>
        <Skeleton height={12} width="52%" /><Skeleton height={12} width="48%" /><Skeleton height={12} width="40%" />
      </div>
    </div>
  );
}
