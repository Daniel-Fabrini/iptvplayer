import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { MediaKind } from '@nexus/core';
import { AppBar, Badge, Button, Chip, ChipRow, PosterCard, SearchField, Sheet, Skeleton, StateView } from '@nexus/ui';
import { useMedia } from '../data/DataContext';
import { useLibrary, progressRatio } from '../state/library';
import { useParental } from '../state/parentalPin';
import { DemoBadge } from '../layout/common';
import { useLocale, useT, type MessageKey } from '../i18n';
import { ALL, FAVOURITES, cardMeta, filterMedia, genresOf, isAdultMedia, isDemoMedia, ratingScore, sortMedia, type SortKey } from './vodModel';
import { MovieDetail, SeriesDetail } from './MediaDetail';
import './vod.css';

/** Cards rendered per step: the DOM stays small even for catalogues of thousands of titles. */
export const PAGE_SIZE = 48;
const SEARCH_DEBOUNCE_MS = 250;
const SORT_KEY = 'nexus.vod.sort.v1';

/**
 * What the screen looks like when the viewer comes back (from the player or another tab): filters,
 * how many cards were revealed and the scroll position. Kept for the app session only.
 */
interface ViewMemory { genre: string; query: string; limit: number; scrollTop: number }
const memory = new Map<MediaKind, ViewMemory>();
const fresh = (): ViewMemory => ({ genre: ALL, query: '', limit: PAGE_SIZE, scrollTop: 0 });
/** Forgets remembered filters/scroll (tests). */
export function resetVodViewMemory() { memory.clear(); }

function readSort(kind: MediaKind): SortKey {
  try {
    const v = (JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Record<string, unknown>)[kind];
    return v === 'az' || v === 'year' || v === 'rating' || v === 'added' ? v : 'added';
  } catch { return 'added'; }
}
function writeSort(kind: MediaKind, sort: SortKey) {
  try {
    const all = JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(SORT_KEY, JSON.stringify({ ...all, [kind]: sort }));
  } catch { /* storage unavailable: the choice lasts for this screen only */ }
}

const SORT_LABELS: Record<SortKey, MessageKey> = { added: 'vod.sortAdded', az: 'vod.sortAz', year: 'vod.sortYear', rating: 'vod.sortRating' };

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
  const view = useRef<ViewMemory>(remembered);
  useEffect(() => { view.current = { ...view.current, genre, query, limit }; memory.set(kind, view.current); }, [kind, genre, query, limit]);

  // Debounced search: filtering thousands of titles on every keystroke would stutter on TV boxes.
  useEffect(() => {
    if (input === query) return;
    const id = setTimeout(() => setQuery(input), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [input, query]);

  const all = useMemo(() => (media.data ?? []).filter((m) => m.kind === kind && (par.adultUnlocked || !isAdultMedia(m))), [media.data, kind, par.adultUnlocked]);
  const mixed = all.some(isDemoMedia) && all.some((m) => !isDemoMedia(m));
  const genres = useMemo(() => genresOf(all), [all]);
  const hasRatings = useMemo(() => all.some((m) => ratingScore(m) !== undefined), [all]);
  const sortKeys: SortKey[] = hasRatings ? ['added', 'az', 'year', 'rating'] : ['added', 'az', 'year'];
  const effectiveSort: SortKey = sortKeys.includes(sort) ? sort : 'added';
  const activeGenre = genre === ALL || genre === FAVOURITES || genres.includes(genre) ? genre : ALL;
  const visible = useMemo(
    () => sortMedia(filterMedia(all, { genre: activeGenre, query, favourites: lib.favoriteMedia }), effectiveSort, locale),
    [all, activeGenre, query, lib.favoriteMedia, effectiveSort, locale],
  );
  const shown = visible.slice(0, limit);
  const remaining = visible.length - shown.length;

  // A new filter starts from the first page (the previous position means nothing for a new list).
  const filterKey = `${activeGenre}\n${query}\n${effectiveSort}`;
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

  // Scroll memory: the shell's <main> scrolls; restore once the grid is back, record while scrolling.
  const restored = useRef(false);
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (!main || restored.current || !media.data) return;
    restored.current = true;
    if (view.current.scrollTop > 0) main.scrollTop = view.current.scrollTop;
  }, [media.data]);
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    const onScroll = () => { view.current.scrollTop = main.scrollTop; };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, []);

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
  const clearFilters = () => { setGenre(ALL); setInput(''); setQuery(''); };
  const filtered = activeGenre !== ALL || !!query;

  return (
    <div className="screen vod">
      <div className="sticky-top">
        <AppBar title={<h1 className="nx-title1">{title}</h1>} trailing={all.some(isDemoMedia) ? <DemoBadge /> : undefined} />
        <div className="pad vod-toolbar">
          <SearchField placeholder={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')} aria-label={t(kind === 'movie' ? 'vod.searchMovies' : 'vod.searchSeries')}
            value={input} onChange={(e) => setInput(e.target.value)} onClear={() => { setInput(''); setQuery(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') setQuery(input); }} />
          <label className="vod-sort">
            <span className="vod-sort__label">{t('vod.sort')}</span>
            <select value={effectiveSort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {sortKeys.map((k) => <option key={k} value={k}>{t(SORT_LABELS[k])}</option>)}
            </select>
          </label>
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
          <aside className="vod-category-rail" aria-label={t('vod.categoriesOf', { title })}>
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
          <div className="poster-grid" data-nav-zone="grid" role="list" aria-label={t(kind === 'movie' ? 'vod.movies' : 'vod.series')} ref={gridRef}>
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

      <Sheet open={!!selected} title={selected?.title ?? ''} onClose={() => select(null)} closeLabel={t('common.close')}>
        {selected && (selected.kind === 'movie' ? <MovieDetail key={selected.id} item={selected} /> : <SeriesDetail key={selected.id} item={selected} />)}
      </Sheet>
        </div>
      </div>
    </div>
  );
}
