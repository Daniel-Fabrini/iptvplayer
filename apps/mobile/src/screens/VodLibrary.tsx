import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { MediaKind } from '@nexus/core';
import { AppBar, Badge, Button, Chip, ChipRow, PosterCard, Sheet, Skeleton, StateView } from '@nexus/ui';
import { SearchButton, SearchSheet } from '../layout/Search';
import { useMedia } from '../data/DataContext';
import { useLibrary, progressRatio } from '../state/library';
import { useParental } from '../state/parentalPin';
import { DemoBadge } from '../layout/common';
import { useLocale, useT, type MessageKey } from '../i18n';
import { ALL, FAVOURITES, cardMeta, filterMedia, genresOf, isAdultMedia, isDemoMedia, ratingOptions, sortMedia, yearOptions, type RatingFilter, type SortKey } from './vodModel';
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
    return v === 'az' ? v : 'added'; // the old year/rating sorts became filters
  } catch { return 'added'; }
}
function writeSort(kind: MediaKind, sort: SortKey) {
  try {
    const all = JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(SORT_KEY, JSON.stringify({ ...all, [kind]: sort }));
  } catch { /* storage unavailable: the choice lasts for this screen only */ }
}

const SORT_LABELS: Record<SortKey, MessageKey> = { added: 'vod.sortAdded', az: 'vod.sortAz' };
const SORT_KEYS: SortKey[] = ['added', 'az'];

interface PickerOption { key: string; label: string; count?: number; selected: boolean; onPick: () => void }

/** A focusable list of choices in a sheet: arrows move, OK picks (remote), tap picks (touch). */
function PickerSheet({ open, title, options, onClose, countLabel, closeLabel }: {
  open: boolean; title: string; options: PickerOption[]; onClose: () => void; countLabel: (n: number) => string; closeLabel: string;
}) {
  return (
    <Sheet open={open} title={title} onClose={onClose} closeLabel={closeLabel}>
      <div className="vod-picker" role="listbox" aria-label={title}>
        {options.map((o) => (
          <button type="button" role="option" key={o.key} aria-selected={o.selected} className={`vod-picker__option${o.selected ? ' is-selected' : ''}`}
            data-autofocus={o.selected ? '' : undefined} onClick={() => { o.onPick(); onClose(); }}>
            <span className="vod-picker__label">{o.label}</span>
            {o.count !== undefined && <span className="vod-picker__count" aria-label={countLabel(o.count)}>{o.count}</span>}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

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
  const [picker, setPicker] = useState<'year' | 'rating' | null>(null);
  const [searching, setSearching] = useState(false);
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
  const allYears = useMemo(() => yearOptions(all), [all]);
  const allRatings = useMemo(() => ratingOptions(all), [all]);
  // Only scores count: a catalogue with no star ratings at all gets no rating filter.
  const hasRatings = allRatings.some((r) => r.value !== 'none');
  const effectiveSort: SortKey = SORT_KEYS.includes(sort) ? sort : 'added';
  const activeGenre = genre === ALL || genre === FAVOURITES || genres.includes(genre) ? genre : ALL;
  const activeYear = allYears.some((y) => y.year === year) ? year : 0;
  const activeRating: RatingFilter = hasRatings && allRatings.some((r) => r.value === rating) ? rating : '';
  const sorted = useMemo(() => sortMedia(all, effectiveSort, locale), [all, effectiveSort, locale]);
  // Genre + search first; the year and rating pickers then count titles within the other picker's choice.
  const base = useMemo(() => filterMedia(sorted, { genre: activeGenre, query, favourites: lib.favoriteMedia }), [sorted, activeGenre, query, lib.favoriteMedia]);
  const years = useMemo(() => (picker === 'year' ? yearOptions(filterMedia(base, { genre: ALL, query: '', favourites: [], rating: activeRating })) : allYears), [picker, base, activeRating, allYears]);
  const ratings = useMemo(() => (picker === 'rating' ? ratingOptions(filterMedia(base, { genre: ALL, query: '', favourites: [], year: activeYear })) : allRatings), [picker, base, activeYear, allRatings]);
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

  const setSort = (s: SortKey) => { setSortState(s); writeSort(kind, s); };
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
          {allYears.length > 0 && (
            <button type="button" className={`vod-filter${activeYear ? ' is-active' : ''}`} aria-haspopup="dialog" onClick={() => setPicker('year')}>
              {t('vod.yearFilter', { value: activeYear ? String(activeYear) : t('vod.allYears') })}
            </button>
          )}
          {hasRatings && (
            <button type="button" className={`vod-filter${activeRating ? ' is-active' : ''}`} aria-haspopup="dialog" onClick={() => setPicker('rating')}>
              {t('vod.ratingFilter', { value: ratingLabel(activeRating) })}
            </button>
          )}
        </div>
        {all.length > 0 && (
          <div className="vod-mobile-genres">
            <ChipRow label={t('vod.genres')}>
              <Chip selected={activeGenre === ALL} onClick={() => setGenre(ALL)}>{t('vod.all')}</Chip>
              <Chip selected={activeGenre === FAVOURITES} onClick={() => setGenre(FAVOURITES)}>{t('vod.favourites')}</Chip>
              {genres.map((g) => <Chip key={g} selected={g === activeGenre} onClick={() => setGenre(g)}>{g}</Chip>)}
            </ChipRow>
          </div>
        )}
      </div>

      <div className="vod-layout">
        {all.length > 0 && (
          <aside className="vod-category-rail" data-nav-zone="sidebar" aria-label={t('vod.categoriesOf', { title })}>
            <p className="vod-category-rail__eyebrow">{t('vod.genres')}</p>
            <button type="button" className={`vod-category-rail__item${activeGenre === ALL ? ' is-active' : ''}`} aria-pressed={activeGenre === ALL} onClick={() => setGenre(ALL)}>{t('vod.all')}</button>
            <button type="button" className={`vod-category-rail__item${activeGenre === FAVOURITES ? ' is-active' : ''}`} aria-pressed={activeGenre === FAVOURITES} onClick={() => setGenre(FAVOURITES)}>{t('vod.favourites')}</button>
            <div className="vod-category-rail__divider" />
            {genres.map((g) => <button type="button" key={g} className={`vod-category-rail__item${g === activeGenre ? ' is-active' : ''}`} aria-pressed={g === activeGenre} onClick={() => setGenre(g)}>{g}</button>)}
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

      <SearchSheet open={searching} onClose={() => { setQuery(input); setSearching(false); }} value={input} onChange={setInput}
        placeholder={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')} label={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')}>
        {query.trim() && <p className="search-sheet__count" aria-live="polite">{t('vod.titles', { count: visible.length })}</p>}
      </SearchSheet>

      <PickerSheet open={picker === 'year'} title={t('vod.sortYear')} onClose={() => setPicker(null)} closeLabel={t('common.close')}
        countLabel={(count) => t('vod.optionCount', { count })}
        options={[
          { key: 'all', label: t('vod.allYears'), selected: !activeYear, onPick: () => setYear(0) },
          ...years.map((y) => ({ key: String(y.year), label: String(y.year), count: y.count, selected: y.year === activeYear, onPick: () => setYear(y.year) })),
        ]} />
      <PickerSheet open={picker === 'rating'} title={t('vod.sortRating')} onClose={() => setPicker(null)} closeLabel={t('common.close')}
        countLabel={(count) => t('vod.optionCount', { count })}
        options={[
          { key: 'any', label: t('vod.anyRating'), selected: !activeRating, onPick: () => setRating('') },
          ...ratings.map((r) => ({ key: r.value, label: ratingLabel(r.value), count: r.count, selected: r.value === activeRating, onPick: () => setRating(r.value) })),
        ]} />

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
