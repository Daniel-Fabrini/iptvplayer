import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_ORDER, catchupInfo, canonicalCategory, channelLanguage, countBy, countryFlagEmoji, countryName, groupVariants, collapseVariants, variantIndex, languageName, type CanonicalCategory, type Channel, type Programme } from '@nexus/core';
import { AppBar, Button, Chip, ChipRow, ChannelRow, IconButton, OptionList, SearchField, Sheet, Skeleton, Spinner, StateView, Switch } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { health, useHealth } from '../state/health';
import { AddPlaylistPrompt, DemoBadge, RailItem, useNow } from '../layout/common';
import { CategoryOrderSheet, ReorderChip, reorderFor, useCategoryOrder } from '../layout/categoryOrder';
import { VirtualList } from '../layout/VirtualList';
import { SearchButton, SearchSheet } from '../layout/Search';
import { useShellSearch } from '../layout/shellSearch';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { setChannelLocked, unlockAdult, useParental } from '../state/parentalPin';
import { ParentalPinForm } from '../layout/ParentalPin';
import { setPlaybackList, usePersistentState } from '../state/liveContext';
import { formatNumber, formatTime, languageDisplayName, regionName, useLocale, useT } from '../i18n';
import { GUIDE_WINDOW_MS } from './guideLayout';
import { GuideGrid } from './live/GuideGrid';
import { ChannelGroupsSheet, VariantsSheet } from './live/OrganizeSheets';
import { organize, resolveCustomGroups, useOrganize } from '../state/organize';
import { ProgrammeDetails, programmeState } from './live/ProgrammeDetails';
import { useReminders } from '../state/reminders';
import { nativeBridge } from '../native/bridge';
import { nativePrefs, playerPrefs, usePlayerPrefs } from '../state/playerPrefs';
import { PreviewController } from './live/preview';
import { LivePreview, usePreview, type LivePreviewChannel } from './live/LivePreview';

const ALL = 'all', FAVS = 'favorites', RECENT = 'recent';
const ANY = '';
/** Phone card: 68px card + 6px gap. */
const COMPACT_ROW_HEIGHT = 74;
/** TV / wide card: the same phone card scaled for 10-foot viewing (88px card + 8px gap). */
const CARD_ROW_HEIGHT_WIDE = 96;
const LONG_PRESS_MS = 500;

/**
 * Remote / keyboard: a short OK plays the channel; holding OK (or the Menu / ContextMenu key) opens the
 * row options sheet — the same sheet a phone opens on long-press (guide, versions, add to list, lock).
 */
export function remoteRowKeys(open: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined; let fired = false; let held = false;
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  return {
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'ContextMenu' || e.key === 'Menu' || (e.key === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey)) { e.preventDefault(); e.stopPropagation(); clear(); open(); return; }
      if (e.key !== 'Enter' || !(e.target as HTMLElement).classList.contains('nx-channel__main')) return;
      e.preventDefault();
      if (e.repeat || held) return;
      held = true; fired = false; clear();
      timer = setTimeout(() => { fired = true; timer = undefined; open(); }, LONG_PRESS_MS);
    },
    onKeyUp: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' || !held) return;
      held = false; clear();
      if (!fired && (e.target as HTMLElement).classList.contains('nx-channel__main')) (e.target as HTMLElement).click();
      fired = false;
    },
    onBlur: () => { held = false; clear(); },
  };
}

/** Long-press on a phone card opens its options (contextmenu covers Android WebView; the timer covers the rest). */
function longPress(open: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined; let fired = false; let x = 0, y = 0;
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const fire = () => { clear(); if (!fired) { fired = true; open(); } };
  return {
    onPointerDown: (e: React.PointerEvent) => { fired = false; x = e.clientX; y = e.clientY; clear(); timer = setTimeout(fire, LONG_PRESS_MS); },
    onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.clientX - x) > 10 || Math.abs(e.clientY - y) > 10) clear(); },
    onPointerUp: clear, onPointerCancel: clear, onPointerLeave: clear,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); fire(); },
    onClickCapture: (e: React.MouseEvent) => { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } },
  };
}

/** Narrow touch screens (phones in portrait): row actions collapse into one "more" button. Never on TV. */
const COMPACT_QUERY = '(max-width: 599px)';
/** Narrow AND not a remote-only device. The Android phone app also has the native bridge, so the bridge
 *  alone never means "TV"; a touch screen (maxTouchPoints > 0) is never treated as TV even when an Android
 *  WebView reports `pointer: none`. A TV is also never 599 CSS px wide, so width is the primary gate. */
export const compactRowsFor = (narrow: boolean, pointerNone: boolean, touchPoints: number): boolean => narrow && (touchPoints > 0 || !pointerNone);
const compactNow = () => typeof matchMedia === 'function' && compactRowsFor(
  matchMedia(COMPACT_QUERY).matches, matchMedia('(pointer: none)').matches, typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
/** Wide landscape screens: the channel list gets a preview pane on the right (same breakpoint as the category rail). */
const SPLIT_QUERY = '(min-width: 760px) and (orientation: landscape)';
/** TV / keyboard: preview follows focus (debounced); touch screens preview on the first tap. */
export const previewInteractionFor = (pointerNone: boolean, touchPoints: number): 'tap' | 'focus' => (pointerNone || touchPoints === 0 ? 'focus' : 'tap');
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

export function useCompactRows(): boolean {
  const [compact, setCompact] = useState(compactNow);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(COMPACT_QUERY);
    const update = () => setCompact(compactNow());
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return compact;
}
const DEDUPE_KEY = 'nexus.prefs.hideDuplicates';

type Filter = { kind: 'special'; value: string } | { kind: 'category'; value: CanonicalCategory } | { kind: 'group'; value: string } | { kind: 'custom'; value: string };

interface LiveChannel extends Channel { cat: CanonicalCategory }

export function LiveTv() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const healthState = useHealth();
  const { sources } = useSources();
  const now = useNow();
  // Filters survive opening a channel and coming back (and app restarts); the search only this session.
  const [filter, setFilter] = usePersistentState<Filter>('nexus.live.filter.v1', { kind: 'special', value: ALL });
  // The search is a moment, not a setting: leaving the screen (or reopening the app) starts clean.
  const [query, setQuery] = useState('');
  const [country, setCountry] = usePersistentState('nexus.live.country.v1', ANY);
  const [countryQuery, setCountryQuery] = useState('');
  const [sourceId, setSourceId] = usePersistentState('nexus.live.source.v1', ANY);
  const [language, setLanguage] = usePersistentState('nexus.live.language.v1', ANY);
  const [hideDuplicates, setHideDuplicates] = useState(() => { try { return localStorage.getItem(DEDUPE_KEY) === '1'; } catch { return false; } });
  const [sheet, setSheet] = useState<'filters' | 'groups' | null>(null);
  const [searching, setSearching] = useState(false);
  useShellSearch(() => setSearching(true)); // the app header's search button opens the channel search
  // Favourite feedback: a short announcement, and (in the Favourites filter) channels un-favourited
  // here stay in place until the filter changes, so the list never jumps and focus is never lost.
  const [favNote, setFavNote] = useState('');
  const [keptInFavs, setKeptInFavs] = useState<ReadonlySet<string>>(() => new Set());
  const filterId = `${filter.kind}:${filter.value}`;
  useEffect(() => { setKeptInFavs(new Set()); }, [filterId]);
  useEffect(() => {
    if (!favNote) return;
    const id = setTimeout(() => setFavNote(''), 2200);
    return () => clearTimeout(id);
  }, [favNote]);
  const toggleFavourite = (key: string) => {
    const on = !lib.favoriteChannels.includes(key);
    library.toggleFavoriteChannel(key);
    if (!on) setKeptInFavs((s) => new Set(s).add(key));
    setFavNote(t(on ? 'fav.added' : 'fav.removed'));
  };
  const [guideChannel, setGuideChannel] = useState<LiveChannel | null>(null);
  const [showGuideGrid, setShowGuideGrid] = useState(false);
  const [details, setDetails] = useState<{ programme: Programme; channel: Channel; isNext?: boolean } | null>(null);
  // Per-channel guide sheet: how many hours before now / after the default window are shown.
  const [guideSpan, setGuideSpan] = useState({ back: 0, ahead: 0 });
  const reminderList = useReminders();
  const activeReminders = reminderList.filter((r) => r.stop > now).length;
  const reminderKeys = useMemo(() => new Set(reminderList.flatMap((r) => [r.id, `${r.channelKey}@${r.start}`])), [reminderList]);
  const par = useParental();
  const showAdult = par.adultUnlocked;
  const child = par.profile.kind !== 'adult';
  // What the PIN sheet is for: unlocking adult channels, or locking/unlocking one channel.
  const [pinFor, setPinFor] = useState<null | { kind: 'adult' } | { kind: 'lock'; channel: LiveChannel }>(null);
  const [lockError, setLockError] = useState('');
  const org = useOrganize();
  const [variantsFor, setVariantsFor] = useState<Channel | null>(null);
  const [groupsFor, setGroupsFor] = useState<Channel | null>(null);
  const [actionsFor, setActionsFor] = useState<LiveChannel | null>(null);
  const prefs = usePlayerPrefs();
  const split = useMatch(SPLIT_QUERY);
  const pointerNone = useMatch('(pointer: none)');
  // Phones (no split view) always preview on tap; the split view follows focus on TV / keyboard.
  const interaction = !split ? 'tap' : previewInteractionFor(pointerNone, typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
  // Channel preview: one controller for the screen's lifetime; it reads the latest guide / play path via refs.
  const playRef = useRef<(c: Channel) => void>(() => {});
  const epgRef = useRef(epg.data);
  epgRef.current = epg.data;
  const [preview] = useState(() => new PreviewController<LivePreviewChannel>({
    bridge: nativeBridge(),
    enabled: playerPrefs.get().channelPreview,
    openFullscreen: (p) => playRef.current(p.channel),
    request: (p, muted) => {
      const c = p.channel;
      const now = epgRef.current?.nowNext(c.epgId, Date.now()).now;
      return {
        key: c.key, title: c.name, url: c.url, muted,
        ...(now ? { programme: { title: now.title, start: now.start, stop: now.stop } } : {}),
        userAgent: c.hints?.['http-user-agent'], referrer: c.hints?.['http-referrer'],
        prefs: nativePrefs(playerPrefs.get(), true),
      };
    },
  }));
  useEffect(() => { preview.setEnabled(prefs.channelPreview); }, [preview, prefs.channelPreview]);
  // Leaving Live TV (route change) releases the preview; the shell answers through window.__nexusPreview.
  useEffect(() => {
    const receive = (json: string) => { preview.receive(json); };
    window.__nexusPreview = receive;
    return () => { if (window.__nexusPreview === receive) delete window.__nexusPreview; preview.stop(); };
  }, [preview]);
  const previewOn = prefs.channelPreview;
  const previewSnap = usePreview(preview);
  const phonePreviewOpen = previewOn && !split && !!previewSnap.channel;
  const splitPreview = previewOn && split;
  const asPreview = (c: LiveChannel): LivePreviewChannel => ({ key: c.key, name: c.name, url: c.url, locked: par.restricted(c), channel: c });
  const screenRef = useRef<HTMLDivElement>(null);

  const country$ = (code: string) => regionName(code, locale, countryName(code));
  const language$ = (code: string) => languageDisplayName(code, locale, languageName(code));

  const all = useMemo<LiveChannel[]>(() => (channels.data ?? []).map((c) => ({ ...c, cat: c.category as CanonicalCategory ?? canonicalCategory(c.group, c.name) })), [channels.data]);
  const languages = useMemo(() => countBy(all, (c) => channelLanguage(c)?.code), [all]);
  const someLanguagesInferred = useMemo(() => all.some((c) => channelLanguage(c)?.inferred), [all]);
  const filteredAll = useMemo(() => all.filter((c) => !par.hidden(c)
      && (!country || c.country === country) && (!sourceId || (c.sourceId ?? DEMO_SOURCE_ID) === sourceId)
      && (!language || channelLanguage(c)?.code === language)), [all, par, country, sourceId, language]);
  // Quality variants of the same channel (SD/HD/FHD/4K, ²/³…), with the user's preferred version and splits.
  const variantGroups = useMemo(() => groupVariants(filteredAll, { preferred: org.preferredVariant, split: org.splitVariants }), [filteredAll, org.preferredVariant, org.splitVariants]);
  const variantsOf = useMemo(() => variantIndex(variantGroups), [variantGroups]);
  // Opt-in only: each channel is listed once (its preferred version); the others stay one tap away. Nothing is deleted.
  const base = useMemo(() => (hideDuplicates ? (collapseVariants(filteredAll, variantGroups) as LiveChannel[]) : filteredAll), [filteredAll, variantGroups, hideDuplicates]);
  const customGroups = useMemo(() => resolveCustomGroups(org, all).filter((g) => !g.group.hidden), [org, all]);

  const categories = useMemo(() => {
    const present = new Set(base.map((c) => c.cat));
    return [...CATEGORY_ORDER, 'adult' as const].filter((k) => present.has(k));
  }, [base]);
  const catOrder = useCategoryOrder(`live:${sourceId || 'all'}`, categories);
  const groups = useMemo(() => countBy(base, (c) => c.group), [base]);
  const categoryCounts = useMemo(() => { const m = new Map<CanonicalCategory, number>(); for (const c of base) m.set(c.cat, (m.get(c.cat) ?? 0) + 1); return m; }, [base]);
  const countries = useMemo(() => countBy(all.filter((c) => !par.hidden(c)), (c) => c.country), [all, par]);
  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLocaleLowerCase(locale);
    return q
      ? countries.filter((item) => regionName(item.value, locale, countryName(item.value)).toLocaleLowerCase(locale).includes(q) || countryName(item.value).toLocaleLowerCase().includes(q) || item.value.toLowerCase().includes(q))
      : countries;
  }, [countries, countryQuery, locale]);
  const enabledSources = (sources ?? []).filter((s) => s.enabled);
  const demoOn = enabledSources.some((s) => s.id === DEMO_SOURCE_ID);
  const tagDemo = demoOn && enabledSources.length > 1;

  const visible = useMemo(() => {
    let out: LiveChannel[];
    if (filter.kind === 'special' && filter.value === FAVS) out = base.filter((c) => lib.favoriteChannels.includes(c.key) || keptInFavs.has(c.key));
    else if (filter.kind === 'special' && filter.value === RECENT) {
      const byKey = new Map(base.map((c) => [c.key, c]));
      out = lib.recentChannels.map((k) => byKey.get(k)).filter((c): c is LiveChannel => !!c);
    } else if (filter.kind === 'category') out = base.filter((c) => c.cat === filter.value);
    else if (filter.kind === 'group') out = base.filter((c) => c.group === filter.value);
    else if (filter.kind === 'custom') {
      const g = customGroups.find((x) => x.group.id === filter.value);
      const byKey = new Map(base.map((c) => [c.key, c]));
      const seen = new Set<string>();
      out = [];
      for (const k of g?.keys ?? []) {
        // With duplicates hidden, a member that is a non-preferred version shows as its preferred one.
        const c = byKey.get(k) ?? byKey.get(variantsOf.get(k)?.preferred.key ?? '');
        if (c && !seen.has(c.key)) { seen.add(c.key); out.push(c); }
      }
    }
    else out = base;

    const q = query.trim().toLocaleLowerCase();
    if (q) {
      out = out.filter((c) => {
        if ([c.name, c.group, String(c.number ?? '')].some((s) => s.toLocaleLowerCase().includes(q))) return true;
        // Programme search: on now and in the next hours.
        return !!c.epgId && !!epg.data?.range(c.epgId, now, now + GUIDE_WINDOW_MS).some((p) => p.title.toLocaleLowerCase().includes(q));
      });
    }
    return out;
  }, [base, filter, query, lib.favoriteChannels, lib.recentChannels, epg.data, now, customGroups, variantsOf, keptInFavs]);

  const isSel = (f: Filter) => filter.kind === f.kind && filter.value === f.value;

  // What the viewer is browsing, e.g. "Brazil · News": the player zaps and lists within it.
  const listLabel = [
    country ? country$(country) : '',
    language ? language$(language) : '',
    filter.kind === 'category' ? t(`category.${filter.value}`) : filter.kind === 'group' ? filter.value
      : filter.kind === 'custom' ? customGroups.find((g) => g.group.id === filter.value)?.group.name ?? ''
      : filter.value === FAVS ? t('live.favorites') : filter.value === RECENT ? t('live.recent') : '',
    query.trim() ? `“${query.trim()}”` : '',
  ].filter(Boolean).join(' · ') || t('live.allChannels');
  const play = (c: Channel) => {
    setPlaybackList({ keys: visible.map((x) => x.key), label: listLabel });
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  playRef.current = play;
  // Row activation: with the preview on, a touch tap previews first (a second tap opens); OK on TV opens at once.
  const selectRow = (c: LiveChannel) => {
    if (!previewOn) { play(c); return; }
    if (interaction === 'focus') preview.open(asPreview(c));
    else preview.tap(asPreview(c));
  };
  const nowNextFor = (c: Channel) => epg.data?.nowNext(c.epgId, now);
  // Mini guide in the TV preview pane: same index as the guide grid ('' epgId = no guide → empty).
  const upcomingFor = useCallback((c: Channel): Programme[] => (c.epgId && epg.data ? epg.data.range(c.epgId, now, now + GUIDE_WINDOW_MS) : []), [epg.data, now]);
  const filtersActive = !!country || !!sourceId || !!language;
  const guideLoading = epg.status === 'loading';

  const empty = () => {
    if (query) return <StateView kind="empty" title={t('live.noMatches')} message={t('live.noMatchesFor', { query })} />;
    if (filter.kind === 'special' && filter.value === FAVS) return <StateView kind="empty" title={t('live.noFavorites')} message={t('live.noFavoritesHint')} />;
    if (filter.kind === 'special' && filter.value === RECENT) return <StateView kind="empty" title={t('live.noRecent')} message={t('live.noRecentHint')} />;
    if (all.length === 0) {
      return <StateView kind="empty" title={t('live.noChannels')} message={t('live.noChannelsHint')}
        action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('live.addSource')}</Button>} />;
    }
    return <StateView kind="empty" title={t('live.noChannels')} message={t('live.noChannelsFilters')} />;
  };

  // Category chips: on a phone with the preview open they stay pinned under the video (inside its sticky block).
  const chipsRow = (
      <div className="live-mobile-categories">
      <ChipRow label={t('live.categories')}>
        <Chip selected={isSel({ kind: 'special', value: ALL })} onClick={() => setFilter({ kind: 'special', value: ALL })}>{t('live.all')}</Chip>
        <Chip selected={isSel({ kind: 'special', value: FAVS })} onClick={() => setFilter({ kind: 'special', value: FAVS })}>{t('live.favorites')}</Chip>
        <Chip selected={isSel({ kind: 'special', value: RECENT })} onClick={() => setFilter({ kind: 'special', value: RECENT })}>{t('live.recent')}</Chip>
        {customGroups.map((g) => <Chip key={g.group.id} selected={isSel({ kind: 'custom', value: g.group.id })} onClick={() => setFilter({ kind: 'custom', value: g.group.id })}>{g.group.favorite ? '★ ' : ''}{g.group.name}</Chip>)}
        {catOrder.ordered.map((c, i) => <ReorderChip key={c} selected={isSel({ kind: 'category', value: c })} onClick={() => setFilter({ kind: 'category', value: c })} reorder={reorderFor(catOrder, c, i)}>{t(`category.${c}`)}</ReorderChip>)}
        {groups.length > 1 && <Chip selected={filter.kind === 'group'} onClick={() => setSheet('groups')}>{filter.kind === 'group' ? filter.value : t('live.groupsCount', { count: groups.length })}</Chip>}
      </ChipRow>
    </div>
  );

  return (
    <div className={`screen screen--live${splitPreview ? ' has-preview' : ''}${phonePreviewOpen ? ' has-phone-preview' : ''}`} ref={screenRef}>
      {/* Phone: the preview keeps its full size, pinned at the top; header and filters scroll away under it. */}
      {previewOn && !split && <div className="live-preview-sticky"><LivePreview ctl={preview} layout="phone" guide={nowNextFor} guideLoading={guideLoading} />{phonePreviewOpen && chipsRow}</div>}
      <div className="sticky-top">

        <AppBar title={<h1 className="nx-title1">{t('live.title')}</h1>} trailing={(
          <div className="row live-actions">
            {demoOn && <DemoBadge />}
            <IconButton icon="bell" label={activeReminders ? `${t('reminders.title')} (${activeReminders})` : t('reminders.title')} active={activeReminders > 0} onClick={() => navigate('/settings/reminders')} />
            <IconButton icon="filter" label={t('live.filters')} active={filtersActive} onClick={() => setSheet('filters')} />
            <IconButton icon="server" label={t('live.sources')} onClick={() => navigate('/sources')} />
          </div>
        )} />
        {/* A button, not a text field: arrow keys never land in a field (no keyboard without OK). */}
        <div className="pad live-search"><SearchButton query={query} onOpen={() => setSearching(true)} onClear={() => setQuery('')} /></div>
        <div className="pad live-guide-entry"><Button variant="secondary" block icon="grid" onClick={() => setShowGuideGrid(true)}>{t('live.guideButton')}</Button></div>
        <AddPlaylistPrompt />
        {countries.length > 0 && (
          <div className="live-country-filter pad">
            <button type="button" className={`live-country-filter__button${country ? ' is-active' : ''}`}
              onClick={() => setSheet('filters')} aria-label={country ? t('live.filterByCountry', { country: country$(country) }) : t('live.filterChannelsByCountry')}>
              <span className="live-country-filter__icon">{country ? countryFlagEmoji(country) : '🌐'}</span>
              <span className="live-country-filter__text">{country ? country$(country) : t('live.chooseCountry')}</span>
              <span className="live-country-filter__hint">{country ? t('live.changeCountry') : t('live.countriesCount', { count: countries.length })}</span>
              <span aria-hidden="true">⌄</span>
            </button>
            {country && <IconButton icon="close" label={t('live.showAllCountries')} size="md" onClick={() => setCountry(ANY)} />}
          </div>
        )}
        {!phonePreviewOpen && chipsRow}
        {(country || sourceId || language) && (
          <p className="inline-note" role="status">
            {[country && `${countryFlagEmoji(country)} ${country$(country)}`, sourceId && enabledSources.find((s) => s.id === sourceId)?.name, language && language$(language)].filter(Boolean).join(' · ')}
            {' · '}<button type="button" onClick={() => { setCountry(ANY); setSourceId(ANY); setLanguage(ANY); }}>{t('live.clearFilters')}</button>
          </p>
        )}
        {epg.status === 'error' && <p className="inline-note" role="status">{t('live.guideUnavailableRetry')} <button type="button" onClick={epg.retry}>{t('common.retryShort')}</button></p>}
      </div>
      <div className="live-layout">
        {channels.data && all.length > 0 && (
          <aside className="live-category-rail" data-nav-zone="sidebar" aria-label={t('live.categories')}>
            <p className={`live-category-rail__eyebrow${catOrder.editing ? ' category-order-hint' : ''}`} aria-live="polite">{catOrder.editing ? t('catOrder.hint') : t('live.categories')}</p>
            <RailItem className="live-category-rail__item" active={isSel({ kind: 'special', value: ALL })} count={base.length} onClick={() => setFilter({ kind: 'special', value: ALL })}>{t('live.all')}</RailItem>
            <RailItem className="live-category-rail__item" active={isSel({ kind: 'special', value: FAVS })} onClick={() => setFilter({ kind: 'special', value: FAVS })}>{t('live.favorites')}</RailItem>
            <RailItem className="live-category-rail__item" active={isSel({ kind: 'special', value: RECENT })} onClick={() => setFilter({ kind: 'special', value: RECENT })}>{t('live.recent')}</RailItem>
            {customGroups.length > 0 && <div className="live-category-rail__divider" />}
            {customGroups.map((g) => <RailItem className="live-category-rail__item" key={g.group.id} active={isSel({ kind: 'custom', value: g.group.id })} count={g.keys.length} onClick={() => setFilter({ kind: 'custom', value: g.group.id })}>{g.group.favorite ? '★ ' : ''}{g.group.name}</RailItem>)}
            <div className="live-category-rail__divider" />
            {catOrder.ordered.map((category, i) => <RailItem className="live-category-rail__item" key={category} active={isSel({ kind: 'category', value: category })} count={categoryCounts.get(category)} onClick={() => setFilter({ kind: 'category', value: category })} reorder={reorderFor(catOrder, category, i)}>{t(`category.${category}`)}</RailItem>)}
            {groups.length > 1 && <><div className="live-category-rail__divider" /><RailItem className="live-category-rail__item" active={filter.kind === 'group'} onClick={() => setSheet('groups')}>{filter.kind === 'group' ? filter.value : t('live.groupsCount', { count: groups.length })}</RailItem></>}
          </aside>
        )}
        <div className="live-content">
      {channels.status === 'error' && !channels.data ? (
        <StateView kind="error" title={t('live.loadError')} message={channels.error.message} onRetry={channels.retry} />
      ) : !channels.data ? (
        <div className="list-skeleton" aria-label={t('live.loadingChannels')}>
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="list-skeleton__row"><Skeleton width={44} height={44} /><div><Skeleton width="60%" height={14} /><Skeleton width="85%" height={12} /></div></div>)}
        </div>
      ) : visible.length === 0 ? empty() : (
        <VirtualList label={t('live.channels')} items={visible} rowHeight={split ? CARD_ROW_HEIGHT_WIDE : COMPACT_ROW_HEIGHT} getKey={(c) => c.key}
          render={(c) => {
            const nn = epg.data?.nowNext(c.epgId, now);
            return (
              <div className={`live-channel-with-guide is-compact${split ? ' is-wide' : ''}${previewSnap.channel?.key === c.key ? ' is-previewing' : ''}`} {...longPress(() => setActionsFor(c))} {...remoteRowKeys(() => setActionsFor(c))}
                onFocus={previewOn && interaction === 'focus' ? () => preview.focus(asPreview(c)) : undefined}>
                <ChannelRow
                  name={c.name} logo={c.logo}
                  nowTitle={nn?.now?.title ?? (guideLoading ? t('live.loadingGuide') : t('mapping.noGuide'))}
                  progress={nn?.now ? nn.progress : undefined}
                  favorite={lib.favoriteChannels.includes(c.key)} active={lib.recentChannels[0] === c.key}
                  unavailable={health.isUnavailable(c.key, healthState, now)}
                  // Catch-up only when the provider declares it for this channel (never assumed).
                  tag={tagDemo && (c.sourceId ?? DEMO_SOURCE_ID) === DEMO_SOURCE_ID ? t('live.demoTag') : catchupInfo(c) ? t('guide.catchupDays', { days: catchupInfo(c)!.days }) : undefined}
                  locked={par.locked.has(c.key)}
                  // The player asks for the PIN for locked channels (same gate for every route into playback).
                  onSelect={() => selectRow(c)}
                  onToggleFavorite={() => toggleFavourite(c.key)}
                  // Lock, versions and add-to-list live in the row options sheet (long-press / hold OK / Menu key).
                />
                {/* Same card on phone and TV: only favourite + guide inline; versions, lists and lock are in the options sheet. */}
                {c.epgId ? <IconButton icon="grid" size="md" className="live-guide-icon" label={t('live.guideFor', { name: c.name })} onClick={() => setGuideChannel(c)} /> : <span className="live-guide-icon live-guide-icon--empty" aria-hidden="true" />}
              </div>
            );
          }}
        />
      )}
      </div>
        {splitPreview && channels.data && all.length > 0 && (
          <aside className="live-preview-pane">
            <LivePreview ctl={preview} layout="split" guide={nowNextFor} guideLoading={guideLoading} upcoming={upcomingFor} />
          </aside>
        )}
      </div>
      <CategoryOrderSheet order={catOrder} label={(c) => t(`category.${c}`)} />
      <Sheet open={!!actionsFor} title={actionsFor?.name ?? ''} closeLabel={t('common.close')} onClose={() => setActionsFor(null)}>
        {actionsFor && (
          <div className="live-row-actions">
            {actionsFor.epgId && <Button variant="secondary" icon="grid" data-autofocus="" onClick={() => { const c = actionsFor; setActionsFor(null); setGuideChannel(c); }}>{t('live.guide')}</Button>}
            {variantsOf.has(actionsFor.key) && (
              <Button variant="secondary" icon="quality" onClick={() => { const c = actionsFor; setActionsFor(null); setVariantsFor(c); }}>
                {t('variants.count', { count: variantsOf.get(actionsFor.key)!.variants.length })}
              </Button>
            )}
            <Button variant="secondary" icon="plus" onClick={() => { const c = actionsFor; setActionsFor(null); setGroupsFor(c); }}>{t('live.addToGroup')}</Button>
            <Button variant="secondary" icon={par.locked.has(actionsFor.key) ? 'lockOpen' : 'lock'}
              onClick={() => { const c = actionsFor; setActionsFor(null); setLockError(''); setPinFor({ kind: 'lock', channel: c }); }}>
              {par.locked.has(actionsFor.key) ? t('live.unlockChannel') : t('live.protectChannel')}
            </Button>
          </div>
        )}
      </Sheet>
      <Sheet open={showGuideGrid} size="full" closeLabel={t('common.close')} title={listLabel === t('live.allChannels') ? t('live.tvGuide') : t('live.tvGuideFor', { label: listLabel })} onClose={() => setShowGuideGrid(false)}>
        {showGuideGrid && (!epg.data && guideLoading ? <Spinner label={t('live.loadingProgrammeGuide')} /> : !epg.data || epg.data.size === 0 ? (
          guideLoading ? <Spinner label={t('live.guideUpdating')} /> : <StateView kind="empty" title={t('live.guideUnavailable')} message={t('live.guideUnavailableHint')} />
        ) : (
          <GuideGrid channels={visible} epg={epg.data} now={now}
            earliest={now - Math.min(7, visible.reduce((m, c) => Math.max(m, catchupInfo(c)?.days ?? 0), 0)) * 86_400_000 - 2 * 3_600_000}
            onPlay={(c) => { setShowGuideGrid(false); play(c); }}
            onProgramme={(programme, channel) => setDetails({ programme, channel, isNext: epg.data?.nowNext(channel.epgId, now).next?.start === programme.start })} />
        ))}
      </Sheet>
      <Sheet open={!!details} title={details?.programme.title ?? t('live.programmeDetails')} closeLabel={t('common.close')} onClose={() => setDetails(null)}>
        {details && (
          <ProgrammeDetails programme={details.programme} channel={details.channel} now={now} isNext={details.isNext}
            onWatch={() => { setDetails(null); setShowGuideGrid(false); setGuideChannel(null); play(details.channel); }}
            onReplay={() => { setDetails(null); setShowGuideGrid(false); setGuideChannel(null); navigate(`/player/catchup/${encodeURIComponent(details.channel.key)}?start=${details.programme.start}&stop=${details.programme.stop}`); }} />
        )}
      </Sheet>
      <Sheet open={!!guideChannel} title={guideChannel ? t('live.guideTitleFor', { name: guideChannel.name }) : t('live.programmeGuide')} closeLabel={t('common.close')} onClose={() => { setGuideChannel(null); setGuideSpan({ back: 0, ahead: 0 }); }}>
        {guideChannel && (
          <div className="live-guide">
            {!epg.data && guideLoading ? <Spinner label={t('live.loadingProgrammeGuide')} /> : !epg.data ? (
              <StateView kind="empty" title={t('live.guideUnavailable')} message={t('live.guideChannelUnavailable')} />
            ) : (() => {
              const from = now - guideSpan.back * 3_600_000, to = now + GUIDE_WINDOW_MS + guideSpan.ahead * 3_600_000;
              const programmes = epg.data.range(guideChannel.epgId, from, to);
              const nextStart = programmes.find((p) => p.start > now)?.start;
              const maxBack = Math.max(24, Math.min(7, catchupInfo(guideChannel)?.days ?? 0) * 24);
              return (
                <>
                  {guideSpan.back < maxBack && (
                    <Button variant="ghost" size="md" icon="back" onClick={() => setGuideSpan((g) => ({ ...g, back: g.back + 6 }))}>{t('guide.showEarlier')}</Button>
                  )}
                  {programmes.length ? programmes.map((p) => {
                    const isNext = p.start === nextStart;
                    return (
                      <button type="button" className={`live-guide__programme live-guide__programme--button${p.stop <= now ? ' is-past' : p.start <= now ? ' is-live' : ''}`} key={`${p.channelId}-${p.start}`}
                        onClick={() => setDetails({ programme: p, channel: guideChannel, isNext })}>
                        <span className="live-guide__time">{programmeState(t, p, now, isNext, locale)} · {formatTime(p.start, locale)} – {formatTime(p.stop, locale)}{reminderKeys.has(`${guideChannel.key}@${p.start}`) ? ` · ${t('reminders.title')}` : ''}</span>
                        <span className="live-guide__title">{p.title}</span>
                        {p.description && <span className="live-guide__description">{p.description}</span>}
                        {p.category && <span className="live-guide__category">{p.category}</span>}
                      </button>
                    );
                  }) : <StateView kind="empty" title={t('live.noUpcoming')} message={t('live.noUpcomingHint')} />}
                  {guideSpan.ahead < 48 && (
                    <Button variant="ghost" size="md" icon="chevronRight" onClick={() => setGuideSpan((g) => ({ ...g, ahead: g.ahead + 6 }))}>{t('guide.showLater')}</Button>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </Sheet>
      <Sheet open={!!pinFor} closeLabel={t('common.close')} title={pinFor?.kind === 'adult' ? t('live.parentalControls') : pinFor && par.locked.has(pinFor.channel.key) ? t('live.unlockChannel') : t('live.protectChannel')} onClose={() => setPinFor(null)}>
        {pinFor && (
          <>
            <ParentalPinForm key={pinFor.kind === 'lock' ? pinFor.channel.key : 'adult'}
              prompt={pinFor.kind === 'adult' ? t('live.adultPrompt')
                : t(par.locked.has(pinFor.channel.key) ? 'live.unlockPrompt' : 'live.lockPrompt', { name: pinFor.channel.name })}
              submitLabel={pinFor.kind === 'adult' ? t('live.showAdultButton') : par.locked.has(pinFor.channel.key) ? t('live.unlockChannel') : t('live.lockButton')}
              onVerified={(created) => {
                if (pinFor.kind === 'adult') { unlockAdult(true); setPinFor(null); setSheet(null); return; }
                try {
                  // A PIN created from "lock this channel" locks it; otherwise toggle.
                  setChannelLocked(pinFor.channel.key, created || !par.locked.has(pinFor.channel.key));
                  setPinFor(null);
                } catch { setLockError(t('live.lockSaveFailed')); }
              }} />
            {lockError && <p className="source-alert" role="alert">{lockError}</p>}
          </>
        )}
      </Sheet>
      <VariantsSheet channel={variantsFor} group={variantsFor ? variantsOf.get(variantsFor.key) : undefined} splitKeys={org.splitVariants}
        onClose={() => setVariantsFor(null)} onPlay={(c) => { setVariantsFor(null); play(c); }}
        onPrefer={(id, key) => organize.setPreferredVariant(id, key)} onSplit={(key, split) => organize.setSplit(key, split)} />
      <ChannelGroupsSheet channel={groupsFor} onClose={() => setGroupsFor(null)} />
      <Sheet open={sheet === 'groups'} title={t('live.providerGroups')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        <OptionList label={t('live.providerGroups')} value={filter.kind === 'group' ? filter.value : ''}
          options={groups.map((g) => ({ value: g.value, label: g.value, detail: formatNumber(g.count, locale) }))}
          onChange={(v) => { setFilter({ kind: 'group', value: v }); setSheet(null); }} />
      </Sheet>
      <Sheet open={sheet === 'filters'} title={t('live.filters')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        <div className="settings">
          {countries.length > 0 && (
            <section className="stack-sm">
              <h3 className="nx-overline">{t('live.country')}</h3>
              <SearchField placeholder={t('live.searchCountries')} value={countryQuery} onChange={(event) => setCountryQuery(event.target.value)}
                onClear={() => setCountryQuery('')} aria-label={t('live.searchCountries')} />
              <OptionList label={t('live.country')} value={country}
                options={[{ value: ANY, label: `🌐  ${t('live.allCountries')}` }, ...filteredCountries.map((c) => ({
                  value: c.value, label: `${countryFlagEmoji(c.value) || '🏳️'}  ${country$(c.value)}`, detail: formatNumber(c.count, locale),
                }))]}
                onChange={(v) => { setCountry(v); setCountryQuery(''); }} />
              {filteredCountries.length === 0 && <p className="inline-note">{t('live.noCountries')}</p>}
            </section>
          )}
          {languages.length > 1 && (
            <section className="stack-sm">
              <h3 className="nx-overline">{t('live.language')}</h3>
              <OptionList label={t('live.language')} value={language}
                options={[{ value: ANY, label: t('live.allLanguages') }, ...languages.map((l) => ({ value: l.value, label: language$(l.value), detail: formatNumber(l.count, locale) }))]}
                onChange={(v) => setLanguage(v)} />
              {someLanguagesInferred && <p className="inline-note">{t('live.languageInferred')}</p>}
            </section>
          )}
          {enabledSources.length > 1 && (
            <section className="stack-sm">
              <h3 className="nx-overline">{t('live.source')}</h3>
              <OptionList label={t('live.source')} value={sourceId}
                options={[{ value: ANY, label: t('live.allSources') }, ...enabledSources.map((s) => ({ value: s.id, label: s.name }))]}
                onChange={(v) => setSourceId(v)} />
            </section>
          )}
          <label className="row setting-row">
            <span>{t('live.hideDuplicates')}</span>
            <Switch checked={hideDuplicates} label={t('live.hideDuplicates')} onChange={(v) => { setHideDuplicates(v); try { localStorage.setItem(DEDUPE_KEY, v ? '1' : '0'); } catch { /* ignore */ } }} />
          </label>
          {!child && (
            <label className="row setting-row">
              <span>{t('live.showAdult')}</span>
              <Switch checked={showAdult} label={t('live.showAdult')} onChange={(v) => { if (!v) unlockAdult(false); else setPinFor({ kind: 'adult' }); }} />
            </label>
          )}
          <Button variant="ghost" block icon="lock" onClick={() => { setSheet(null); navigate('/settings/parental'); }}>{t('live.parentalSettings')}</Button>
          <Button variant="secondary" block onClick={() => setSheet(null)}>{t('common.done')}</Button>
        </div>
      </Sheet>
      <SearchSheet open={searching} onClose={() => setSearching(false)} value={query} onChange={setQuery}
        placeholder={t('live.searchPlaceholder')} label={t('live.searchLabel')}>
        {query.trim() && <p className="search-sheet__count" aria-live="polite">{t('search.channelsFound', { count: visible.length })}</p>}
      </SearchSheet>
      <div className="nx-toast" aria-live="polite" aria-atomic="true">{favNote}</div>
    </div>
  );
}
