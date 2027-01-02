import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { normName, variantView, type CanonicalCategory, type Channel, type MediaItem } from '@nexus/core';
import { Badge, Button, Icon, IconButton, PosterCard, Rail, SearchField, SectionHeader, Sheet, Spinner, StateView } from '@nexus/ui';
import { useAllMedia, useChannels, useEpg, useMedia } from '../../data/DataContext';
import { useKnownCredits } from '../../data/searchCredits';
import { cachedPersonPhoto } from '../../data/castPhotos';
import { formatNumber, formatTime, useLocale, useT, type MessageKey } from '../../i18n';
import { MAIN_PROFILE_ID, useParental, type ParentalSnapshot, type ViewerProfile } from '../../state/parentalPin';
import { useIncognito } from '../../state/incognito';
import { addRecentSearch, clearRecentSearches, useRecentSearches } from '../../state/recentSearches';
import { setPlaybackList } from '../../state/liveContext';
import { usePreferredVariants, useVariantGroups } from '../../state/channelVariants';
import { useSources } from '../../sources/useSources';
import { DEMO_SOURCE_ID } from '../../sources/SourceManager';
import { armTextField, remoteLikely, reveal, sameLine } from '../../layout/remoteNavigation';
import { GUIDE_WINDOW_MS } from '../guideLayout';
import { isDemoMedia } from '../vodModel';
import { visibleTitles } from '../titleVersions';
import { MovieCard } from '../movies/MovieCard';
import { CastPhoto } from '../CastRow';
import { freshMoviesView, moviesView, seriesView } from '../movies/moviesView';
import { SearchKeyboard, type KbEdge } from './SearchKeyboard';
import {
  KIND_ORDER, MIN_QUERY, applyKey, browseCategories, buildIndexes, buildPeople, buildProgrammeIndex, categoriesWithResults, isTypable, runSearch,
  type Browse, type Person, type ProgrammeHit, type ResultKind, type SearchIndexes, type SearchResults,
} from './searchModel';
import { readSearchSession, writeSearchSession, type SearchCategory } from './searchSession';
import '../vod.css';
import './search.css';

/**
 * "Pesquisa" (Module 7): one search over the channels, films, series, people and guide programmes the viewer's
 * profile may see (the same filtered data as the catalogues: adult titles and channels locked with the PIN never
 * appear; a child profile's blocked items never appear), organised in rails per kind with category chips.
 *
 * TV: the app header stays on top; on the left the search field and the on-screen keyboard (D-pad grid, OK types;
 * remote number keys and a hardware keyboard type too; OK on the field opens the system keyboard, with voice input
 * where the TV has it), on the right the results. Right from the keyboard enters the results, Left from their first
 * column and Back return to the key used last; Back from the keyboard leaves. Phones: the search field with the
 * system keyboard, chips and rails (no on-screen keyboard).
 *
 * Nothing typed: the profile's recent searches (not saved while incognito) and categories to browse. The screen
 * is mounted per profile (`key`): a profile switch never shows what another profile typed or found.
 */
export function SearchScreen() {
  const par = useParental();
  return <SearchView key={par.profile.id} profileId={par.profile.id} />;
}

const SPLIT_QUERY = '(min-width: 760px) and (orientation: landscape)';
function useMatch(query: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    const update = () => setOn(mq.matches);
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, [query]);
  return on;
}

const DEBOUNCE_MS = 140;
/** Results per kind in the "All" rails, and per page of a single kind's grid. */
const RAIL_LIMIT = 16;
const PAGE = 36;
const isDemoChannel = (c: Channel) => !c.sourceId || c.sourceId === DEMO_SOURCE_ID;
const profileLabel = (p: ViewerProfile, t: ReturnType<typeof useT>) => (p.id === MAIN_PROFILE_ID && !p.name ? t('parental.mainProfile') : p.name || t('parental.childNameDefault'));
const KIND_LABEL: Record<ResultKind, MessageKey> = {
  channel: 'searchPage.channels', movie: 'searchPage.movies', series: 'searchPage.series', person: 'searchPage.people', programme: 'searchPage.programmes',
};

// ------------------------------------------------------------------ data

type Built = { key: unknown[]; indexes: SearchIndexes; people: Person[] };
/** Indexes of the last build: reused when the viewer comes back with the same data and profile (Back from a title). */
let lastBuilt: Built | null = null;
let lastProgrammes: { key: unknown[]; index: SearchIndexes['programmes'] } | null = null;
let lastLists: { key: unknown[]; visibleChannels: Channel[]; catalogue: MediaItem[] } | null = null;
let lastBrowse: { key: unknown[]; browse: Browse } | null = null;
const EMPTY_BROWSE: Browse = { channel: [], movie: [], series: [] };
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What the search runs on: the profile's visible channels (no adult channel until unlocked, no channel locked with
 * the PIN, nothing a child profile blocks) and catalogue (useMedia: already without what the profile may not see;
 * adult titles only once unlocked), the demo hidden once the viewer has a source of their own. Indexes are built
 * after the first paint (typing shows at once), the guide's programmes one step later; both are memoised per
 * profile and data, so Back from a title does not index again.
 */
function useSearchData(profileId: string, par: ParentalSnapshot) {
  const channels = useChannels();
  const allMedia = useAllMedia();
  const media = useMedia();
  const epg = useEpg();
  const credits = useKnownCredits();
  const { sources } = useSources();
  const ownSource = !!sources?.some((s) => s.enabled && s.id !== DEMO_SOURCE_ID) || !!media.data?.some((m) => !isDemoMedia(m)) || !!channels.data?.some((c) => !isDemoChannel(c));
  const loaded = channels.status !== 'loading' && channels.status !== 'idle' && media.status !== 'loading' && media.status !== 'idle';
  // Keyed by what the filtered lists derive from (stable across visits) and by the profile: a child profile never
  // gets lists or indexes made for another profile.
  // "Hide duplicate channels": a channel is found once (its listed version), like in Live TV.
  const variantGroups = useVariantGroups();
  const preferredVariants = usePreferredVariants();
  const listKey = [profileId, par, channels.data, allMedia.data, ownSource, variantGroups, preferredVariants];
  const { visibleChannels, catalogue } = useMemo(() => {
    if (lastLists && same(lastLists.key, listKey)) return lastLists;
    const v = {
      key: listKey,
      visibleChannels: variantView((channels.data ?? []).filter((c) => (!ownSource || !isDemoChannel(c)) && !par.restricted(c)), variantGroups, { preferred: preferredVariants }).list,
      // A title in several language versions is found once (titleVersions `visibleTitles`: adult entries kept apart and
      // hidden until unlocked; the same titles as Home's, gathered once per catalogue).
      catalogue: visibleTitles(media.data ?? [], { adultUnlocked: par.adultUnlocked, hideDemo: ownSource }),
    };
    if (loaded) lastLists = v;
    return v;
  }, [loaded, ...listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Categories to browse (empty query): one step after the first paint, memoised like the lists.
  const [browse, setBrowse] = useState<Browse | null>(() => (lastBrowse && same(lastBrowse.key, listKey) ? lastBrowse.browse : null));
  useEffect(() => {
    if (!loaded) return;
    if (lastBrowse && same(lastBrowse.key, listKey)) { setBrowse(lastBrowse.browse); return; }
    const id = setTimeout(() => { const b = browseCategories(visibleChannels, catalogue); lastBrowse = { key: listKey, browse: b }; setBrowse(b); }, 0);
    return () => clearTimeout(id);
  }, [loaded, visibleChannels, catalogue]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = [...listKey, credits];
  const [built, setBuilt] = useState<Built | null>(() => (lastBuilt && same(lastBuilt.key, key) ? lastBuilt : null));
  useEffect(() => {
    if (!loaded) return;
    if (lastBuilt && same(lastBuilt.key, key)) { setBuilt(lastBuilt); return; }
    setBuilt(null);
    // In three short steps (channels, titles, people), so a key pressed meanwhile is shown at once on a TV box.
    const empty = { items: [], keys: [] };
    let chIx: SearchIndexes | undefined;
    let people: Person[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const step = (fn: () => void) => new Promise<void>((r) => { timers.push(setTimeout(() => { fn(); r(); }, 0)); });
    let live = true;
    void (async () => {
      await step(() => { chIx = buildIndexes(visibleChannels, [], [], empty); });
      if (!live) return;
      let titles: SearchIndexes | undefined;
      await step(() => { titles = buildIndexes([], catalogue, [], empty); });
      if (!live) return;
      await step(() => { people = buildPeople(catalogue, credits); });
      if (!live) return;
      await step(() => {
        const ppl = buildIndexes([], [], people, empty).people;
        const b: Built = { key, people, indexes: { channels: chIx!.channels, movies: titles!.movies, series: titles!.series, people: ppl, programmes: empty } };
        lastBuilt = b;
        setBuilt(b);
      });
    })();
    return () => { live = false; timers.forEach(clearTimeout); };
  }, [loaded, ...key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Guide: programmes on air now and in the next hours (the window the guide shows), indexed one step later.
  const bucket = Math.floor(Date.now() / 300_000);
  const pKey = [profileId, par, channels.data, ownSource, epg.data, bucket];
  const [programmes, setProgrammes] = useState(() => (lastProgrammes && same(lastProgrammes.key, pKey) ? lastProgrammes.index : null));
  useEffect(() => {
    if (!built) return;
    if (lastProgrammes && same(lastProgrammes.key, pKey)) { setProgrammes(lastProgrammes.index); return; }
    const id = setTimeout(() => {
      const index = buildProgrammeIndex(visibleChannels, epg.data, Date.now(), GUIDE_WINDOW_MS);
      lastProgrammes = { key: pKey, index };
      setProgrammes(index);
    }, 30);
    return () => clearTimeout(id);
  }, [built, ...pKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const indexes = useMemo(() => (built ? { ...built.indexes, programmes: programmes ?? built.indexes.programmes } : null), [built, programmes]);
  const nothing = loaded && !visibleChannels.length && !catalogue.length;
  return { loaded, nothing, indexes, programmesReady: !!programmes, browse: browse ?? EMPTY_BROWSE, visibleChannels };
}

// ------------------------------------------------------------------ screen

function SearchView({ profileId }: { profileId: string }) {
  const t = useT();
  const navigate = useNavigate();
  const navType = useNavigationType();
  const par = useParental();
  const incognito = useIncognito();
  const wide = useMatch(SPLIT_QUERY);
  const [params, setParams] = useSearchParams();
  // Back (POP) returns to what was shown; any other visit starts clean.
  const [remembered] = useState(() => {
    if (navType !== 'POP') writeSearchSession(profileId, { query: '', category: 'all', person: null, focus: null });
    return readSearchSession(profileId);
  });
  const [query, setQuery] = useState(remembered.query);
  const [q, setQ] = useState(remembered.query);
  const [category, setCategory] = useState<SearchCategory>(remembered.category);
  const [limit, setLimit] = useState(PAGE);
  const [lastKey, setLastKey] = useState('a');
  const [confirmClear, setConfirmClear] = useState(false);
  const personParam = params.get('person');
  const person = personParam && personParam === readSearchSession(profileId).person ? personParam : null;
  const recent = useRecentSearches(profileId);
  const data = useSearchData(profileId, par);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastResult = useRef<HTMLElement | null>(null);
  const pendingFocus = useRef<'results' | 'keyboard' | string | null>(null);
  const restored = useRef(navType !== 'POP' || !remembered.focus);

  // A person link from another profile's session (Back through the history after a switch) is not honoured.
  useEffect(() => { if (personParam && !person) setParams({}, { replace: true }); }, [personParam, person, setParams]);
  // Opening a person's titles lands on the first one; Back from them returns to the person's card (TV).
  const shownPerson = useRef(person);
  useEffect(() => {
    if (shownPerson.current === person) return;
    if (wide) pendingFocus.current = person ? 'results' : (readSearchSession(profileId).focus ? `[data-search-key="${CSS.escape(readSearchSession(profileId).focus!)}"]` : 'keyboard');
    shownPerson.current = person;
  }, [person, wide, profileId]);

  useEffect(() => {
    if (query === q) return;
    const id = setTimeout(() => setQ(query), DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [query, q]);
  useEffect(() => { writeSearchSession(profileId, { query, category }); }, [profileId, query, category]);
  useEffect(() => { setLimit(PAGE); }, [q, category]);

  const results = useMemo(() => (data.indexes ? runSearch(data.indexes, q, category === 'all' ? RAIL_LIMIT : limit) : undefined), [data.indexes, q, category, limit]);
  const cats = useMemo(() => categoriesWithResults(results), [results]);
  const active: SearchCategory = cats.includes(category) ? category : 'all';

  // ---- typing
  const closePerson = () => { if (person) setParams({}, { replace: true }); };
  const edit = useCallback((next: (s: string) => string) => { setQuery((s) => next(s)); }, []);
  const press = useCallback((id: string) => { setLastKey(id); closePerson(); edit((s) => applyKey(s, id)); }, [edit, person]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = () => { addRecentSearch(profileId, query); setQ(query); };
  const useRecent = (text: string) => {
    setQuery(text); setQ(text); setCategory('all');
    if (wide) pendingFocus.current = 'results';
  };

  // ---- focus helpers (TV)
  const main = () => document.getElementById('main');
  const focusEl = (el: HTMLElement | null | undefined) => {
    if (!el) return false;
    el.focus({ preventScroll: true });
    const m = main();
    if (m && m.contains(el)) reveal(m, el);
    return true;
  };
  const focusKeyboard = () => focusEl(rootRef.current?.querySelector<HTMLElement>('[data-kb-current]') ?? rootRef.current?.querySelector<HTMLElement>('[data-kb]'));
  const resultsRoot = () => rootRef.current?.querySelector<HTMLElement>('.search-main');
  const enterResults = () => {
    const r = resultsRoot();
    if (!r) return false;
    const remembered = lastResult.current;
    if (remembered?.isConnected && r.contains(remembered) && remembered.getBoundingClientRect().width > 0) return focusEl(remembered);
    return focusEl(controlOf(r.querySelector<HTMLElement>('[data-search-first]')) ?? focusables(r)[0]);
  };
  const headerEntry = () => document.querySelector<HTMLElement>('.nx-tv-topbar [aria-current="page"]');
  const onEdge = (edge: KbEdge) => {
    if (edge === 'up') focusEl(rootRef.current?.querySelector<HTMLElement>('.search-field input'));
    else if (edge === 'right' || edge === 'down') enterResults(); // nothing below the keyboard: the results
  };

  // After the content changed under the focused control (a recent search picked, "Show more", a category).
  useEffect(() => {
    const p = pendingFocus.current;
    if (!p || !results) return;
    if (p === 'results' && !data.indexes) return;
    pendingFocus.current = null;
    requestAnimationFrame(() => {
      if (p === 'results') { if (!results.total || !enterResults()) focusKeyboard(); }
      else if (p === 'keyboard') focusKeyboard();
      else focusEl(controlOf(rootRef.current?.querySelector<HTMLElement>(p))) || focusKeyboard();
    });
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Back from a title: focus returns to the result that opened it.
  useLayoutEffect(() => {
    if (restored.current || !remembered.focus) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-search-key="${CSS.escape(remembered.focus)}"]`);
    if (!el) return;
    restored.current = true;
    if (remoteLikely()) focusEl(controlOf(el));
  });

  // ---- keys
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = e.target as HTMLElement;
    if (el.closest('dialog')) return;
    const inField = el instanceof HTMLInputElement;
    const inResults = !!el.closest('.search-main');
    const k = e.key;
    if (k === 'Escape') {
      e.preventDefault();
      if (wide && inResults && !person) { focusKeyboard(); return; }
      navigate(-1);
      return;
    }
    if (inField) {
      if (!wide) return;
      const locked = !!el.dataset.navLocked;
      if (k === 'ArrowDown') { e.preventDefault(); focusKeyboard(); }
      else if (k === 'ArrowUp') { e.preventDefault(); focusEl(headerEntry()); }
      else if (locked && k === 'ArrowRight') { e.preventDefault(); enterResults(); }
      else if (locked && k === 'ArrowLeft') e.preventDefault();
      return;
    }
    // Typing from a hardware keyboard or the remote's number keys, wherever focus is on the screen.
    if (isTypable(k) && (k !== ' ' || el.dataset.kb !== undefined)) { e.preventDefault(); closePerson(); edit((s) => applyKey(s, k.toLocaleLowerCase())); return; }
    if (k === 'Backspace') { e.preventDefault(); closePerson(); edit((s) => applyKey(s, 'del')); return; }
    if (!wide || !inResults) return;
    const r = resultsRoot();
    if (!r) return;
    if (k === 'ArrowLeft' && !neighbour(r, el, 'left')) { e.preventDefault(); focusKeyboard(); }
    else if (k === 'ArrowUp' && !neighbour(r, el, 'up')) { e.preventDefault(); focusEl(headerEntry()); }
  };

  // Android Back (remoteBack → `nexus:back`): from the results, back to the keyboard first.
  useEffect(() => {
    const r = rootRef.current;
    if (!r) return;
    const onBack = (e: Event) => { if (wide && !person && (e.target as HTMLElement).closest('.search-main') && focusKeyboard()) e.preventDefault(); };
    r.addEventListener('nexus:back', onBack);
    return () => r.removeEventListener('nexus:back', onBack);
  });

  // TV: a fresh visit starts on the keyboard's first key (also when opened from the header's search button).
  // Phones: the field takes focus (with the system keyboard).
  useEffect(() => {
    if (navType === 'POP') return;
    if (wide) {
      const id = requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('[data-kb="a"]')?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(id);
    }
    const input = rootRef.current?.querySelector<HTMLInputElement>('.search-field input');
    if (input) armTextField(input);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- opening results
  const remember = (key: string) => { writeSearchSession(profileId, { focus: key, query, category: active }); addRecentSearch(profileId, query); };
  const open = {
    channel: (c: Channel, key: string) => { remember(key); setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(c.key)}`); },
    media: (m: MediaItem, key: string) => { remember(key); navigate(`/${m.kind === 'movie' ? 'cinema' : 'series'}?item=${encodeURIComponent(m.id)}`); },
    person: (p: Person, key: string) => { remember(key); writeSearchSession(profileId, { person: p.name }); navigate(`/search?person=${encodeURIComponent(p.name)}`); },
  };
  const browseTo = (kind: 'channel' | 'movie' | 'series', value: string) => {
    if (kind === 'channel') {
      try { localStorage.setItem('nexus.live.filter.v1', JSON.stringify({ kind: 'category', value })); } catch { /* the Live list opens on its own filter */ }
      navigate('/live');
      return;
    }
    (kind === 'movie' ? moviesView : seriesView).set({ ...freshMoviesView(), category: value });
    navigate(kind === 'movie' ? '/cinema' : '/series');
  };
  const selectCategory = (c: SearchCategory, focusChip = false) => {
    setCategory(c);
    if (focusChip && wide) pendingFocus.current = `[data-search-chip="${c}"]`;
  };

  // ---- render
  const field = (
    <div className="search-field">
      <SearchField value={query} placeholder={t('searchPage.field')} aria-label={t('searchPage.title')}
        onChange={(e) => { closePerson(); setQuery(e.target.value.slice(0, 60)); }}
        onClear={() => { closePerson(); setQuery(''); setQ(''); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.currentTarget.readOnly) {
            e.preventDefault(); submit();
            const f = e.currentTarget; f.blur(); if (wide) f.focus({ preventScroll: true });
          }
        }} />
    </div>
  );

  const typed = q.trim();
  let content: ReactNode;
  if (!data.loaded) content = <Waiting text={t('searchPage.loading')} />;
  else if (data.nothing) content = (
    <StateView kind="empty" icon="search" title={t('searchPage.noSources')} message={t('searchPage.noSourcesHint')}
      action={<Button icon="plus" data-search-first="" onClick={() => navigate('/sources/new')}>{t('searchPage.addSource')}</Button>} />
  );
  else if (person) content = <PersonView name={person} onOpen={open.media} onBack={() => navigate(-1)} />;
  else if (!query.trim()) content = (
    <EmptyState recent={recent} incognito={incognito} browse={data.browse} onRecent={useRecent} onClear={() => setConfirmClear(true)} onBrowse={browseTo} />
  );
  else if ([...query.trim()].length < MIN_QUERY) content = <p className="search-note" role="status">{t('searchPage.minChars')}</p>;
  else if (!results || !data.indexes) content = <Waiting text={t('searchPage.indexing')} />;
  else if ([...typed].length < MIN_QUERY) content = null; // the first search runs a moment after the second character
  else if (!results.total) content = <NoResults query={typed} indexing={!data.programmesReady} />;
  else content = (
    <Results results={results} category={active} onSeeAll={(k) => selectCategory(k, true)} open={open} limit={limit}
      onMore={() => { setLimit((n) => n + PAGE); if (wide) pendingFocus.current = `[data-search-index="${limit}"] button`; }} />
  );

  const showChips = !person && !!results && results.total > 0 && [...typed].length >= MIN_QUERY && data.loaded && !data.nothing;
  const chips = showChips && (
    <div className="search-chips" role="group" aria-label={t('searchPage.categories')} data-nav-scroll-top="">
      {cats.map((c) => (
        <button key={c} type="button" data-search-chip={c} className={`search-chip${active === c ? ' is-active' : ''}`} aria-pressed={active === c} onClick={() => selectCategory(c)}>
          <span>{c === 'all' ? t('searchPage.all') : t(KIND_LABEL[c])}</span>
          <span className="search-chip__count">{formatNumber(c === 'all' ? results!.total : results![c].total)}</span>
        </button>
      ))}
    </div>
  );
  const childNote = par.profile.kind === 'child' && <p className="search-note search-note--child"><Icon name="lock" size={14} />{t('searchPage.child', { profile: profileLabel(par.profile, t) })}</p>;

  return (
    <div ref={rootRef} className={`screen screen--search ${wide ? 'search--tv' : 'search--phone'}`} onKeyDown={onKeyDown}
      onFocus={(e) => { const el = e.target as HTMLElement; if (el.closest('.search-main') && el.matches('button, a[href]')) lastResult.current = el; }}>
      {wide ? (
        <aside className="search-side" aria-label={t('searchPage.keyboard')}>
          <h1 className="search-side__title">{t('searchPage.title')}</h1>
          {field}
          <SearchKeyboard current={lastKey} onKey={press} onFocusKey={setLastKey} onEdge={onEdge} />
        </aside>
      ) : (
        <div className="sticky-top search-top">
          <div className="search-top__bar">
            <IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />
            {field}
          </div>
          {chips}
        </div>
      )}
      <section className="search-main" aria-label={t('searchPage.results')} data-nav-back="" aria-live="polite">
        {wide && chips}
        {childNote}
        {content}
      </section>
      <Sheet open={confirmClear} title={t('searchPage.clearRecent')} closeLabel={t('common.close')} onClose={() => setConfirmClear(false)}>
        <div className="search-confirm">
          <p className="nx-body">{t('searchPage.clearRecentConfirm', { profile: profileLabel(par.profile, t) })}</p>
          <div className="search-confirm__actions">
            <Button variant="secondary" data-autofocus="" onClick={() => setConfirmClear(false)}>{t('common.cancel')}</Button>
            <Button icon="trash" onClick={() => { clearRecentSearches(profileId); setConfirmClear(false); if (wide) pendingFocus.current = 'keyboard'; }}>{t('searchPage.clear')}</Button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

// ------------------------------------------------------------------ geometry helpers (TV)

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';
function focusables(scope: HTMLElement): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
}
/** Is there a control of `scope` to the left of `el` on its line / anywhere above it? (Items scrolled out of a rail count.) */
function neighbour(scope: HTMLElement, el: HTMLElement, dir: 'left' | 'up'): boolean {
  const a = el.getBoundingClientRect();
  return focusables(scope).some((x) => {
    if (x === el || x.contains(el) || el.contains(x)) return false;
    const r = x.getBoundingClientRect();
    if (dir === 'left') return sameLine(a, r) && (r.left + r.right) / 2 < a.left + 1;
    return (r.top + r.bottom) / 2 < a.top + 1 && r.bottom < (a.top + a.bottom) / 2;
  });
}

// ------------------------------------------------------------------ parts

function Waiting({ text }: { text: string }) {
  return <div className="search-waiting" role="status"><Spinner size={28} /><span>{text}</span></div>;
}

function NoResults({ query, indexing }: { query: string; indexing: boolean }) {
  const t = useT();
  return (
    <div className="search-empty" role="status">
      <span className="search-empty__icon"><Icon name="search" size={30} /></span>
      <p className="search-empty__title">{t('searchPage.none', { query })}</p>
      <p className="search-empty__hint">{t('searchPage.noneHint')}</p>
      {indexing && <p className="search-empty__hint">{t('searchPage.indexing')}</p>}
    </div>
  );
}

function EmptyState({ recent, incognito, browse, onRecent, onClear, onBrowse }: {
  recent: readonly string[]; incognito: boolean; browse: Browse; onRecent: (q: string) => void; onClear: () => void; onBrowse: (kind: 'channel' | 'movie' | 'series', value: string) => void;
}) {
  const t = useT();
  const sections: { kind: 'channel' | 'movie' | 'series'; title: MessageKey; items: { value: string; label: string; count: string }[] }[] = [
    { kind: 'channel', title: 'searchPage.browseChannels', items: browse.channel.map((x) => ({ value: x.value, label: t(`category.${x.value as CanonicalCategory}` as MessageKey), count: t('searchPage.channelsCount', { count: x.count }) })) },
    { kind: 'movie', title: 'searchPage.browseMovies', items: browse.movie.map((x) => ({ value: x.value, label: x.value, count: t('searchPage.titlesCount', { count: x.count }) })) },
    { kind: 'series', title: 'searchPage.browseSeries', items: browse.series.map((x) => ({ value: x.value, label: x.value, count: t('searchPage.titlesCount', { count: x.count }) })) },
  ];
  let first = true;
  const firstMark = () => { const f = first; first = false; return f ? { 'data-search-first': '' } : {}; };
  return (
    <div className="search-home">
      <section className="search-recent" data-nav-section="" aria-labelledby="search-recent-title">
        <div className="search-section-head">
          <h2 id="search-recent-title" className="search-section-title">{t('searchPage.recent')}</h2>
          {recent.length > 0 && <Button variant="ghost" icon="trash" className="search-recent__clear" onClick={onClear}>{t('searchPage.clearRecent')}</Button>}
        </div>
        {recent.length > 0 ? (
          <div className="search-recent__list" role="list">
            {recent.map((r) => (
              <span role="listitem" key={r} {...firstMark()}>
                <button type="button" className="search-recent__chip" aria-label={t('searchPage.recentAgain', { query: r })} onClick={() => onRecent(r)}>
                  <Icon name="clock" size={16} /><span>{r}</span>
                </button>
              </span>
            ))}
          </div>
        ) : <p className="search-note">{incognito ? t('searchPage.incognitoNoRecent') : t('searchPage.noRecent')}</p>}
        {incognito && recent.length > 0 && <p className="search-note"><Icon name="incognito" size={14} />{t('searchPage.incognitoNoRecent')}</p>}
      </section>
      {sections.some((s) => s.items.length > 0) && <h2 className="search-section-title search-browse-title">{t('searchPage.browse')}</h2>}
      {sections.filter((s) => s.items.length > 0).map((s) => (
        <section key={s.kind} className="vod-rail search-rail search-rail--browse" data-nav-section="">
          <SectionHeader title={t(s.title)} />
          <Rail label={t(s.title)}>
            {s.items.map((x) => (
              <div role="listitem" key={x.value} {...firstMark()}>
                <button type="button" className={`search-cat search-cat--${s.kind}`} onClick={() => onBrowse(s.kind, x.value)}>
                  <span className="search-cat__icon" aria-hidden="true"><Icon name={s.kind === 'channel' ? 'live' : s.kind === 'movie' ? 'cinema' : 'grid'} size={20} /></span>
                  <span className="search-cat__label">{x.label}</span>
                  <span className="search-cat__count">{x.count}</span>
                </button>
              </div>
            ))}
          </Rail>
        </section>
      ))}
    </div>
  );
}

type Openers = {
  channel: (c: Channel, key: string) => void;
  media: (m: MediaItem, key: string) => void;
  person: (p: Person, key: string) => void;
};

function Results({ results, category, onSeeAll, open, limit, onMore }: {
  results: SearchResults; category: SearchCategory; onSeeAll: (k: ResultKind) => void; open: Openers; limit: number; onMore: () => void;
}) {
  const t = useT();
  if (category !== 'all') {
    const kind = category as ResultKind;
    const found = results[kind];
    return (
      <section className="search-grid-section" aria-label={t(KIND_LABEL[kind])}>
        <p className="search-count">{t('searchPage.count', { count: found.total })}</p>
        <div className={`search-grid search-grid--${kind}${kind === 'movie' || kind === 'series' ? ' poster-grid' : ''}`} role="list" data-nav-zone="grid">
          {renderItems(kind, found.items, open, true)}
        </div>
        {found.total > found.items.length && found.items.length >= limit && (
          <div className="search-more"><Button variant="secondary" onClick={onMore}>{t('searchPage.showMore')}</Button></div>
        )}
      </section>
    );
  }
  let firstDone = false;
  return (
    <div className="search-rails">
      {KIND_ORDER.filter((k) => results[k].items.length > 0).map((k) => {
        const found = results[k];
        const first = !firstDone; firstDone = true;
        return (
          <section key={k} className={`vod-rail search-rail search-rail--${k}`} data-nav-section="" aria-label={t(KIND_LABEL[k])}>
            <SectionHeader title={`${t(KIND_LABEL[k])} · ${formatNumber(found.total)}`}
              action={found.total > 4 ? <Button variant="ghost" onClick={() => onSeeAll(k)}>{t('home.seeAll')}</Button> : undefined} />
            <Rail label={t(KIND_LABEL[k])}>{renderItems(k, found.items, open, first)}</Rail>
          </section>
        );
      })}
    </div>
  );
}

function renderItems(kind: ResultKind, items: readonly unknown[], open: Openers, markFirst: boolean): ReactNode {
  return items.map((x, i) => {
    const mark = { 'data-search-index': i, ...(markFirst && i === 0 ? { 'data-search-first': '' } : {}) };
    if (kind === 'channel') { const c = x as Channel; const key = `channel:${c.key}`; return <ChannelResult key={key} channel={c} skey={key} mark={mark} onOpen={open.channel} />; }
    if (kind === 'programme') { const p = x as ProgrammeHit; const key = `programme:${p.channel.key}:${p.start}`; return <ProgrammeResult key={key} hit={p} skey={key} mark={mark} onOpen={open.channel} />; }
    if (kind === 'person') { const p = x as Person; const key = `person:${p.key}`; return <PersonResult key={key} person={p} skey={key} mark={mark} onOpen={open.person} />; }
    const m = x as MediaItem; const key = `${kind}:${m.id}`;
    return <div key={key} className="search-item" data-search-key={key} {...mark}><MovieCard item={m} restoreKey={key} onOpen={(it) => open.media(it, key)} /></div>;
  });
}

type Mark = Record<string, string | number>;

const ChannelResult = memo(function ChannelResult({ channel: c, skey, mark, onOpen }: { channel: Channel; skey: string; mark: Mark; onOpen: Openers['channel'] }) {
  const t = useT();
  const epg = useEpg();
  const nn = epg.data && c.epgId ? epg.data.nowNext(c.epgId, Date.now()) : undefined;
  return (
    <div role="listitem" className="search-item vod-rail-item" data-search-key={skey} {...mark}>
      <PosterCard id={c.key} shape="landscape" title={c.name} image={c.logo} logo meta={nn?.now?.title ?? (c.group || undefined)}
        progress={nn?.now ? nn.progress : undefined} progressTone="live" progressLabel={t('common.progress')}
        badge={nn?.now ? <Badge tone="live">{t('home.live')}</Badge> : undefined} onSelect={() => onOpen(c, skey)} />
    </div>
  );
});

const ProgrammeResult = memo(function ProgrammeResult({ hit, skey, mark, onOpen }: { hit: ProgrammeHit; skey: string; mark: Mark; onOpen: Openers['channel'] }) {
  const t = useT();
  const locale = useLocale();
  const now = Date.now();
  const onAir = hit.start <= now && hit.stop > now;
  const when = onAir ? `${t('searchPage.onNow')} · ${hit.channel.name}` : t('search.programmeAt', { time: formatTime(hit.start, locale), channel: hit.channel.name });
  return (
    <div role="listitem" className="search-item vod-rail-item" data-search-key={skey} {...mark}>
      <PosterCard id={`${hit.channel.key}@${hit.start}`} shape="landscape" title={hit.title} image={hit.channel.logo} logo meta={when}
        progress={onAir ? (now - hit.start) / Math.max(1, hit.stop - hit.start) : undefined} progressTone="live" progressLabel={t('common.progress')}
        badge={onAir ? <Badge tone="live">{t('home.live')}</Badge> : undefined} onSelect={() => onOpen(hit.channel, skey)} />
    </div>
  );
});

/** A person's photo when a details page already found one on this device (no new lookup), else initials. */
function usePersonPhoto(name: string): string | undefined {
  const [src, setSrc] = useState<string | undefined>();
  useEffect(() => {
    let live = true;
    void cachedPersonPhoto(name).then((v) => { if (live) setSrc(v); });
    return () => { live = false; };
  }, [name]);
  return src;
}

const PersonResult = memo(function PersonResult({ person, skey, mark, onOpen }: { person: Person; skey: string; mark: Mark; onOpen: Openers['person'] }) {
  const t = useT();
  const photo = usePersonPhoto(person.name);
  return (
    <div role="listitem" className="search-item" data-search-key={skey} {...mark}>
      <PosterCard id={`person:${person.key}`} shape="round" title={person.name} image={photo} meta={t('searchPage.titlesCount', { count: person.titles.length })}
        onSelect={() => onOpen(person, skey)} />
    </div>
  );
});

/** The titles of one person (from the provider's credits), as poster rails: Films, then Series. */
function PersonView({ name, onOpen, onBack }: { name: string; onOpen: Openers['media']; onBack: () => void }) {
  const t = useT();
  const media = useMedia();
  const credits = useKnownCredits();
  const photo = usePersonPhoto(name);
  const par = useParental();
  const person = useMemo(() => {
    const catalogue = visibleTitles(media.data ?? [], { adultUnlocked: par.adultUnlocked });
    const key = normName(name);
    return buildPeople(catalogue, credits).find((p) => p.key === key);
  }, [media.data, credits, name, par.adultUnlocked]);
  const movies = person?.titles.filter((m) => m.kind === 'movie') ?? [];
  const series = person?.titles.filter((m) => m.kind === 'series') ?? [];
  let firstDone = false;
  const rail = (kind: 'movie' | 'series', items: MediaItem[]) => {
    if (!items.length) return null;
    const first = !firstDone; firstDone = true;
    const label = t(kind === 'movie' ? 'searchPage.movies' : 'searchPage.series');
    return (
      <section className="vod-rail search-rail" data-nav-section="" aria-label={label}>
        <SectionHeader title={`${label} · ${formatNumber(items.length)}`} />
        <Rail label={label}>{renderItems(kind, items, { media: onOpen, channel: () => {}, person: () => {} }, first)}</Rail>
      </section>
    );
  };
  return (
    <div className="search-person">
      <div className="search-person__head" data-nav-scroll-top="">
        <Button variant="ghost" icon="back" onClick={onBack}>{t('searchPage.personBack')}</Button>
        <div className="search-person__who">
          <CastPhoto person={{ name, role: 'cast', image: photo }} className="cast-card__photo search-person__photo" />
          <div>
            <h2 className="search-person__name">{t('searchPage.personTitle', { name })}</h2>
            <p className="search-note">{t('searchPage.personNote')}</p>
          </div>
        </div>
      </div>
      {rail('movie', movies)}
      {rail('series', series)}
      {!movies.length && !series.length && <NoResults query={name} indexing={false} />}
    </div>
  );
}

/** The focusable control of a marked result (the element itself, or the first button / link inside it). */
function controlOf(el: HTMLElement | null | undefined): HTMLElement | null {
  if (!el) return null;
  return el.matches('button, a[href]') ? el : el.querySelector<HTMLElement>('button, a[href]');
}
