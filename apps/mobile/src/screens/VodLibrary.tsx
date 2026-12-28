import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { MediaKind } from '@nexus/core';
import { AppBar, Badge, Button, Chip, ChipRow, PosterCard, Sheet, Skeleton, StateView } from '@nexus/ui';
import { SearchButton, SearchSheet } from '../layout/Search';
import { useShellSearch } from '../layout/shellSearch';
import { useMedia } from '../data/DataContext';
import { useLibrary, progressRatio } from '../state/library';
import { useParental } from '../state/parentalPin';
import { DemoBadge, RailItem } from '../layout/common';
import { CategoryOrderSheet, ReorderChip, reorderFor, useCategoryOrder } from '../layout/categoryOrder';
import { useLocale, useT, type MessageKey } from '../i18n';
import { ALL, FAVOURITES, cardMeta, filterMedia, genreCountsOf, genresOf, isAdultMedia, isDemoMedia, ratingOptions, sortMedia, yearOptions, type RatingFilter, type SortKey } from './vodModel';
import { MovieDetail, SeriesDetail } from './MediaDetail';
import './vod.css';

/** Cards rendered per step: the DOM stays small even for catalogues of thousands of titles. */
export const PAGE_SIZE = 48;
const SEARCH_DEBOUNCE_MS = 250;
/** Focusing a card within this many of the last revealed one reveals the next page (about two TV rows). */
const REVEAL_AHEAD = 14;
const SORT_KEY = 'nexus.vod.sort.v1';

/**
 * What the screen looks like when the viewer comes back (from the player or another tab): filters,
 * how many cards were revealed (the shell restores the scroll position on Back). Kept for the app session only.
 */
interface ViewMemory { genre: string; query: string; limit: number; year: number; rating: RatingFilter }
const memory = new Map<MediaKind, ViewMemory>();
const fresh = (): ViewMemory => ({ genre: ALL, query: '', limit: PAGE_SIZE, year: 0, rating: '' });
/** Forgets remembered filters/scroll (tests). */
export function resetVodViewMemory() { memory.clear(); }

function readSort(kind: MediaKind): SortKey {
  try {
    const v = (JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Record<string, unknown>)[kind];
    return v === 'az' || v === 'year' || v === 'rating' ? v : 'added';
  } catch { return 'added'; }
}
function writeSort(kind: MediaKind, sort: SortKey) {
  try {
    const all = JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(SORT_KEY, JSON.stringify({ ...all, [kind]: sort }));
  } catch { /* storage unavailable: the choice lasts for this screen only */ }
}

const SORT_LABELS: Record<SortKey, MessageKey> = { added: 'vod.sortAdded', az: 'vod.sortAz', year: 'vod.sortYear', rating: 'vod.sortRating' };
const SORT_KEYS: SortKey[] = ['added', 'az', 'year', 'rating'];

/** Movies (Cinema tab) or Series (Series tab): search, sort, genre/favourite filters, grid and detail sheet. */
export function VodLibrary({ kind, title }: { kind: MediaKind; title: string }) {
  const t = useT();
  const locale = useLocale();
  const media = useMedia();
  const lib = useLibrary();
  const par = useParental();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('item');

  const remembered = memory.get(kind) ?? fresh();
  const [genre, setGenre] = useState(remembered.genre);
  const [input, setInput] = useState(remembered.query);
  const [query, setQuery] = useState(remembered.query);
  const [sort, setSortState] = useState<SortKey>(() => readSort(kind));
  const [limit, setLimit] = useState(remembered.limit);
  const [year, setYear] = useState(remembered.year);
  const [rating, setRating] = useState<RatingFilter>(remembered.rating);
  const [searching, setSearching] = useState(false);
  useShellSearch(() => setSearching(true)); // the app header's search button opens the title search
  const view = useRef<ViewMemory>(remembered);
  useEffect(() => { view.current = { ...view.current, genre, query, limit, year, rating }; memory.set(kind, view.current); }, [kind, genre, query, limit, year, rating]);

  // Debounced search: filtering thousands of titles on every keystroke would stutter on TV boxes.
  useEffect(() => {
    if (input === query) return;
    const id = setTimeout(() => setQuery(input), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [input, query]);

  const all = useMemo(() => (media.data ?? []).filter((m) => m.kind === kind && (par.adultUnlocked || !isAdultMedia(m))), [media.data, kind, par.adultUnlocked]);
  // Scans of 21k titles: computed once per catalogue, not on every focus/scroll re-render.
  const hasDemo = useMemo(() => all.some(isDemoMedia), [all]);
  const mixed = useMemo(() => hasDemo && all.some((m) => !isDemoMedia(m)), [all, hasDemo]);
  const genres = useMemo(() => genresOf(all), [all]);
  const catOrder = useCategoryOrder(`${kind}:all`, genres);
  const genreCounts = useMemo(() => genreCountsOf(all), [all]);
  const allYears = useMemo(() => yearOptions(all), [all]);
  const allRatings = useMemo(() => ratingOptions(all), [all]);
  // Only scores count: a catalogue with no star ratings at all gets no rating filter.
  const hasRatings = allRatings.some((r) => r.value !== 'none');
  const effectiveSort: SortKey = SORT_KEYS.includes(sort) ? sort : 'added';
  const activeGenre = genre === ALL || genre === FAVOURITES || genres.includes(genre) ? genre : ALL;
  // Sorting by year (or rating) offers a second dropdown to keep one year (or rating band) only.
  const activeYear = effectiveSort === 'year' && allYears.some((y) => y.year === year) ? year : 0;
  const activeRating: RatingFilter = effectiveSort === 'rating' && hasRatings && allRatings.some((r) => r.value === rating) ? rating : '';
  const sorted = useMemo(() => sortMedia(all, effectiveSort, locale), [all, effectiveSort, locale]);
  // Genre + search first; the year/rating dropdown counts titles within them.
  const base = useMemo(() => filterMedia(sorted, { genre: activeGenre, query, favourites: lib.favoriteMedia }), [sorted, activeGenre, query, lib.favoriteMedia]);
  const years = useMemo(() => (effectiveSort === 'year' ? yearOptions(base) : []), [effectiveSort, base]);
  const ratings = useMemo(() => (effectiveSort === 'rating' && hasRatings ? ratingOptions(base) : []), [effectiveSort, hasRatings, base]);
  const visible = useMemo(() => filterMedia(base, { genre: ALL, query: '', favourites: [], year: activeYear, rating: activeRating }), [base, activeYear, activeRating]);
  const ratingLabel = (r: RatingFilter) => (r === '' ? t('vod.anyRating') : r === 'none' ? t('vod.noRating') : t('vod.ratingAtLeast', { value: r }));
  const shown = visible.slice(0, limit);
  const remaining = visible.length - shown.length;

  // A new filter starts from the first page (the previous position means nothing for a new list).
  const filterKey = `${activeGenre}\n${query}\n${effectiveSort}\n${activeYear}\n${activeRating}`;
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return;
    lastFilterKey.current = filterKey;
    setLimit(PAGE_SIZE);
  }, [filterKey]);

  const setSort = (s: SortKey) => {
    setSortState(s); writeSort(kind, s);
    if (s !== 'year') setYear(0);
    if (s !== 'rating') setRating('');
  };
  const showMore = useCallback(() => setLimit((n) => n + PAGE_SIZE), []);

  // Reveal more cards as the end of the grid approaches (IntersectionObserver); the button covers
  // browsers without it and D-pad users who prefer to ask explicitly.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || remaining <= 0 || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) showMore(); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [remaining, showMore, shown.length]);

  // Scroll position: the shell restores it on Back (per history entry) and starts other visits at the top.

  // Closing the detail sheet puts focus back on the card it was opened from (D-pad users keep their place).
  const lastSelected = useRef<string | null>(selectedId);
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = lastSelected.current;
    lastSelected.current = selectedId;
    if (!prev || selectedId) return;
    const idx = visible.findIndex((m) => m.id === prev);
    if (idx >= limit) setLimit(Math.ceil((idx + 1) / PAGE_SIZE) * PAGE_SIZE);
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(prev)}"] button`)?.focus());
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('item', id); else next.delete('item');
    setParams(next, { replace: !id });
  };
  const selected = selectedId ? all.find((m) => m.id === selectedId) : undefined;
  const clearFilters = () => { setGenre(ALL); setInput(''); setQuery(''); setYear(0); setRating(''); };
  const filtered = activeGenre !== ALL || !!query || !!activeYear || !!activeRating;

  return (
    <div className="screen vod">
      <div className="sticky-top">
        <AppBar title={<h1 className="nx-title1">{title}</h1>} trailing={hasDemo ? <DemoBadge /> : undefined} />
        <div className="pad vod-toolbar">
          {/* A button, not a text field: arrow keys never land in a field (no keyboard without OK). */}
          <SearchButton query={query} onOpen={() => setSearching(true)} onClear={() => { setInput(''); setQuery(''); }} />
          <label className="vod-sort">
            <span className="vod-sort__label">{t('vod.sort')}</span>
            <select value={effectiveSort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {SORT_KEYS.map((k) => <option key={k} value={k}>{t(SORT_LABELS[k])}</option>)}
            </select>
          </label>
          {effectiveSort === 'year' && (
            <label className="vod-sort vod-sort--filter">
              <span className="vod-sort__label">{t('vod.sortYear')}</span>
              <select value={String(activeYear)} className={activeYear ? 'is-active' : undefined} onChange={(e) => setYear(Number(e.target.value))}>
                <option value="0">{t('vod.allYears')}</option>
                {years.map((y) => <option key={y.year} value={String(y.year)} aria-label={`${y.year}, ${t('vod.optionCount', { count: y.count })}`}>{`${y.year} (${y.count})`}</option>)}
              </select>
            </label>
          )}
          {effectiveSort === 'rating' && hasRatings && (
            <label className="vod-sort vod-sort--filter">
              <span className="vod-sort__label">{t('vod.sortRating')}</span>
              <select value={activeRating} className={activeRating ? 'is-active' : undefined} onChange={(e) => setRating(e.target.value as RatingFilter)}>
                <option value="">{t('vod.anyRating')}</option>
                {ratings.map((r) => <option key={r.value} value={r.value} aria-label={`${ratingLabel(r.value)}, ${t('vod.optionCount', { count: r.count })}`}>{`${ratingLabel(r.value)} (${r.count})`}</option>)}
              </select>
            </label>
          )}
        </div>
        {all.length > 0 && (
          <div className="vod-mobile-genres">
            <ChipRow label={t('vod.genres')}>
              <Chip selected={activeGenre === ALL} onClick={() => setGenre(ALL)}>{t('vod.all')}</Chip>
              <Chip selected={activeGenre === FAVOURITES} onClick={() => setGenre(FAVOURITES)}>{t('vod.favourites')}</Chip>
              {catOrder.ordered.map((g, i) => <ReorderChip key={g} selected={g === activeGenre} onClick={() => setGenre(g)} reorder={reorderFor(catOrder, g, i)}>{g}</ReorderChip>)}
            </ChipRow>
          </div>
        )}
      </div>

      <div className="vod-layout">
        {all.length > 0 && (
          <aside className="vod-category-rail" data-nav-zone="sidebar" aria-label={t('vod.categoriesOf', { title })}>
            <p className={`vod-category-rail__eyebrow${catOrder.editing ? ' category-order-hint' : ''}`} aria-live="polite">{catOrder.editing ? t('catOrder.hint') : t('vod.genres')}</p>
            <RailItem className="vod-category-rail__item" active={activeGenre === ALL} count={all.length} onClick={() => setGenre(ALL)}>{t('vod.all')}</RailItem>
            <RailItem className="vod-category-rail__item" active={activeGenre === FAVOURITES} onClick={() => setGenre(FAVOURITES)}>{t('vod.favourites')}</RailItem>
            <div className="vod-category-rail__divider" />
            {catOrder.ordered.map((g, i) => <RailItem className="vod-category-rail__item" key={g} active={g === activeGenre} count={genreCounts.get(g)} onClick={() => setGenre(g)} reorder={reorderFor(catOrder, g, i)}>{g}</RailItem>)}
          </aside>
        )}
        <div className="vod-content">
      {media.status === 'error' && !media.data ? (
        <StateView kind="error" title={t('vod.loadError')} message={media.error.message} onRetry={media.retry} />
      ) : !media.data ? (
        <div className="poster-grid" role="status" aria-label={t('vod.loading')} aria-busy="true">
          {Array.from({ length: 9 }, (_, i) => <Skeleton key={i} height={0} className="poster-skeleton" />)}
        </div>
      ) : visible.length === 0 ? (
        all.length === 0 ? (
          <StateView kind="empty" title={t(kind === 'movie' ? 'vod.emptyMovies' : 'vod.emptySeries')} message={t('vod.emptyHint')}
            action={<Button icon="server" onClick={() => navigate('/sources')}>{t('vod.manageSources')}</Button>} />
        ) : activeGenre === FAVOURITES && !query ? (
          <StateView kind="empty" title={t('vod.noFavourites')} message={t('vod.noFavouritesHint')} />
        ) : (
          <StateView kind="empty" title={t('vod.noResults')} message={t('vod.noResultsHint')}
            action={filtered ? <Button variant="secondary" onClick={clearFilters}>{t('vod.clearFilters')}</Button> : undefined} />
        )
      ) : (
        <>
          <p className="vod-count" aria-live="polite">{t('vod.titles', { count: visible.length })}</p>
          <div className="poster-grid" data-nav-zone="grid" role="list" aria-label={t(kind === 'movie' ? 'vod.movies' : 'vod.series')} ref={gridRef}
            onFocus={(e) => {
              // D-pad: reveal the next page before focus reaches the last rows. The sentinel's observer cannot
              // see past the scrolling container's edge, so holding Down used to stop on "Show more".
              if (remaining <= 0) return;
              const item = (e.target as HTMLElement).closest('[data-id]');
              const index = item ? Array.prototype.indexOf.call(e.currentTarget.children, item) : -1;
              if (index >= shown.length - REVEAL_AHEAD) showMore();
            }}>
            {shown.map((m) => {
              const p = lib.progress[m.id];
              const watched = !!lib.watched[m.id] && !p;
              const meta = cardMeta(m);
              return (
                <div role="listitem" key={m.id} data-id={m.id}>
                  <PosterCard id={m.id} title={m.title} image={m.poster} meta={meta || undefined}
                    progress={p ? progressRatio(p) : undefined} progressLabel={t('vod.progress')}
                    watched={watched} watchedLabel={t('vod.watched')}
                    ariaLabel={[m.title, meta, watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}
                    badge={mixed && isDemoMedia(m) ? <Badge tone="demo">{t('vod.demoTag')}</Badge> : undefined}
                    onSelect={() => select(m.id)} />
                </div>
              );
            })}
          </div>
          {remaining > 0 && (
            <div className="vod-more" ref={sentinel}>
              <Button variant="secondary" onClick={showMore}>{t('vod.showMore', { count: Math.min(PAGE_SIZE, remaining) })}</Button>
            </div>
          )}
        </>
      )}

      <CategoryOrderSheet order={catOrder} label={(g) => g} />
      <SearchSheet open={searching} onClose={() => { setQuery(input); setSearching(false); }} value={input} onChange={setInput}
        placeholder={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')} label={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')}>
        {query.trim() && <p className="search-sheet__count" aria-live="polite">{t('vod.titles', { count: visible.length })}</p>}
      </SearchSheet>

      <Sheet open={!!selected} size="wide" title={selected?.title ?? ''} onClose={() => select(null)} closeLabel={t('common.close')}>
        {selected && (selected.kind === 'movie'
          ? <MovieDetail key={selected.id} item={selected} onClose={() => select(null)} />
          : <SeriesDetail key={selected.id} item={selected} onClose={() => select(null)} />)}
      </Sheet>
        </div>
      </div>
    </div>
  );
}
