import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CATEGORY_ORDER, catchupAvailability, catchupInfo, canonicalCategory, channelLanguage, countBy, countryFlagEmoji, countryName,
  languageName, type CanonicalCategory, type Channel, type Programme, type VariantView,
} from '@nexus/core';
import { Button, ChannelLogo, Chip, ChipRow, Icon, IconButton, OptionList, SearchField, Sheet, Skeleton, Spinner, StateView, Switch } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { useLibrary } from '../state/library';
import { health, useHealth } from '../state/health';
import { AddPlaylistPrompt, DemoBadge, RailItem, useNow } from '../layout/common';
import { CategoryOrderSheet, ReorderChip, reorderFor, useCategoryOrder } from '../layout/categoryOrder';
import { VirtualList } from '../layout/VirtualList';
import { SearchButton, SearchSheet } from '../layout/Search';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { setChannelLocked, unlockAdult, useParental } from '../state/parentalPin';
import { ParentalPinForm } from '../layout/ParentalPin';
import { setPlaybackList, usePersistentState } from '../state/liveContext';
import { formatNumber, formatTime, languageDisplayName, regionName, useLocale, useT } from '../i18n';
import { GUIDE_WINDOW_MS } from './guideLayout';
import { guidePath, setGuideScope } from './guide/guideScope';
import { ChannelGroupsSheet, VariantsSheet } from './live/OrganizeSheets';
import { organize, resolveCustomGroups, useOrganize } from '../state/organize';
import { channelPrefs, hideDuplicatesOn, useChannelPrefs } from '../state/channelPrefs';
import { isFavouriteChannel, rememberVariant, toggleFavouriteChannel, useVariantView, variantChoices, variantLabelOf } from '../state/channelVariants';
import { ProgrammeDetails, programmeState } from './live/ProgrammeDetails';
import { useReminders } from '../state/reminders';
import { nativeBridge } from '../native/bridge';
import { nativePrefs, playerPrefs, usePlayerPrefs } from '../state/playerPrefs';
import { PreviewController } from './live/preview';
import { LivePreview, type LivePreviewChannel } from './live/LivePreview';
import { LiveHero, type HeroActions } from './live/LiveHero';
import { LiveRow, type RowActions } from './live/LiveRow';
import { Selection, minutesLeft, timeRange, type LiveChannel } from './live/liveModel';
import { runtime } from './vodModel';
import './live/live.css';

export { remoteRowKeys } from './live/LiveRow';

const ALL = 'all', FAVS = 'favorites', RECENT = 'recent';
const ANY = '';
/** Phone card: 76px card + 6px gap (the estimate is the pitch; the card has a fixed height). */
const CARD_PITCH = 82;
/** TV card at the 960×540 design size (scaled with the screen, see `useTvUnit`): 70px card + 6px gap. */
const TV_CARD = 70, TV_GAP = 6;

/** Narrow touch screens (phones in portrait). Never on TV. */
const COMPACT_QUERY = '(max-width: 599px)';
/** Narrow AND not a remote-only device. The Android phone app also has the native bridge, so the bridge
 *  alone never means "TV"; a touch screen (maxTouchPoints > 0) is never treated as TV even when an Android
 *  WebView reports `pointer: none`. A TV is also never 599 CSS px wide, so width is the primary gate. */
export const compactRowsFor = (narrow: boolean, pointerNone: boolean, touchPoints: number): boolean => narrow && (touchPoints > 0 || !pointerNone);
const compactNow = () => typeof matchMedia === 'function' && compactRowsFor(
  matchMedia(COMPACT_QUERY).matches, matchMedia('(pointer: none)').matches, typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
/** Wide landscape screens (TV): categories | channel list | preview hero, the screen fixed and the list scrolling on its own. */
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

/** Phone list geometry: the pitch of the VirtualList inside `list` and the viewport top of row `i`. */
function rowGeometry(list: HTMLElement | null, count: number): { pitch: number; top: (i: number) => number } | null {
  const vlist = list?.querySelector<HTMLElement>('.vlist');
  if (!vlist || count <= 0) return null;
  const pitch = vlist.offsetHeight / count;
  if (!(pitch > 0)) return null;
  const top0 = vlist.getBoundingClientRect().top;
  return { pitch, top: (i) => top0 + i * pitch };
}

/**
 * Phone with a preview (the YouTube model, device tests): header, the preview and the category chips stay put and the
 * channel list scrolls in its own container below them, so nothing ever passes under or over the preview and the
 * preview is always in view (it always starts). Without a preview the page scrolls as usual. Switching keeps the list
 * where it was: the tapped row stays under the finger (or just below the chips when it would be under the preview),
 * and closing the preview brings the rows that were in view back to the same place on the page.
 */
function usePhoneListScroller(list: RefObject<HTMLDivElement | null>, open: boolean, count: number) {
  const anchor = useRef<{ index: number; top: number } | null>(null);
  const saved = useRef<{ index: number; offset: number } | null>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (open) {
      wasOpen.current = true;
      const geo = rowGeometry(el, count);
      const a = anchor.current;
      anchor.current = null;
      if (geo && a && a.index < count) {
        const want = Math.max(el.getBoundingClientRect().top, a.top);
        el.scrollTop = Math.max(0, el.scrollTop + geo.top(a.index) - want);
      }
      const remember = () => {
        const g = rowGeometry(el, count);
        if (!g) return;
        const listTop = el.getBoundingClientRect().top;
        const index = Math.max(0, Math.min(count - 1, Math.floor((listTop - g.top(0)) / g.pitch)));
        saved.current = { index, offset: g.top(index) - listTop };
      };
      remember();
      el.addEventListener('scroll', remember, { passive: true });
      return () => el.removeEventListener('scroll', remember);
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const geo = rowGeometry(el, count);
    const main = document.getElementById('main');
    const s = saved.current;
    saved.current = null;
    if (!geo || !main || !s || s.index >= count) return;
    const chips = el.closest('.screen--live')?.querySelector<HTMLElement>('.live-chips');
    const want = main.getBoundingClientRect().top + (chips?.offsetHeight ?? 0) + s.offset;
    main.scrollTop = Math.max(0, main.scrollTop + geo.top(s.index) - want);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Called on the tap that opens the preview, before the layout changes: where the tapped row is on screen. */
  return (index: number) => {
    const geo = rowGeometry(list.current, count);
    anchor.current = geo && index >= 0 ? { index, top: geo.top(index) } : null;
  };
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

/** The TV layout is designed at 960×540 CSS px and scales with the screen: the same unit as live.css `--u`. */
export const tvUnit = (w: number, h: number): number => Math.min(2.4, Math.max(0.8, Math.min(w / 960, h / 540)));
function useTvUnit(on: boolean): number {
  const read = () => (typeof window === 'undefined' ? 1 : tvUnit(window.innerWidth || 960, window.innerHeight || 540));
  const [u, setU] = useState(read);
  useEffect(() => {
    if (!on) return;
    const update = () => setU(read());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [on]);
  return u;
}

type Filter = { kind: 'special'; value: string } | { kind: 'category'; value: CanonicalCategory } | { kind: 'group'; value: string } | { kind: 'custom'; value: string };

/**
 * Where the viewer was in the TV list (memory only): coming back from the player restores the list's scroll
 * and puts remote focus on the channel they watched.
 */
const listMemory = { key: '', scroll: 0, list: '' };

/**
 * Live TV ("Em direto", Module 2).
 * TV / wide screens: the app header, a calm toolbar (what is listed and how many · search · country · TV guide ·
 * reminders · filters), then three columns that fill the screen: categories (fixed entries, my groups, canonical
 * categories with counts, provider groups) · the channel list (virtualised, scrolling on its own: number, logo,
 * name, programme on air with time and live progress, what follows) · the preview hero of the selected channel
 * (LiveHero). Remote: Left/Right between the columns, the hero's actions on Right, OK plays, hold OK / Menu opens
 * the row options.
 * Phones: toolbar, country, category chips, rich channel cards; a tap previews (pinned at the top with the chips),
 * a second tap plays; long-press opens the options.
 */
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
  const [sheet, setSheet] = useState<'filters' | 'groups' | 'country' | null>(null);
  const [searching, setSearching] = useState(false);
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
  // A channel listed once stands for all its versions: favourite when any version is, and un-favouriting clears them all.
  const toggleFavourite = (key: string) => {
    const on = toggleFavouriteChannel(viewRef.current?.groupOf(key), key);
    if (!on) setKeptInFavs((s) => new Set(s).add(key));
    setFavNote(t(on ? 'fav.added' : 'fav.removed'));
  };
  const [guideChannel, setGuideChannel] = useState<LiveChannel | null>(null);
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
  const viewRef = useRef<VariantView<LiveChannel>>(undefined);
  const [variantsFor, setVariantsFor] = useState<Channel | null>(null);
  const [groupsFor, setGroupsFor] = useState<Channel | null>(null);
  const [actionsFor, setActionsFor] = useState<LiveChannel | null>(null);
  const prefs = usePlayerPrefs();
  const split = useMatch(SPLIT_QUERY);
  const pointerNone = useMatch('(pointer: none)');
  const unit = useTvUnit(split);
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
  // Phone only: whether something is previewed (the pinned preview opens). On TV the screen never re-renders
  // for the preview (focus moves, the preview starting or stopping): the hero and the rows subscribe themselves.
  const previewing = useSyncExternalStore(preview.subscribe, () => !split && !!preview.get().channel, () => false);
  const phonePreviewOpen = previewOn && !split && previewing;
  // The selected channel: TV — the focused row (the hero shows it); phone — the previewed one (highlighted).
  const [selection] = useState(() => new Selection<LiveChannel>());
  useEffect(() => {
    if (split) return;
    const sync = () => selection.set((preview.get().channel?.channel as LiveChannel | undefined) ?? null);
    sync();
    return preview.subscribe(sync);
  }, [split, preview, selection]);
  const asPreview = (c: LiveChannel): LivePreviewChannel => ({ key: c.key, name: c.name, url: c.url, locked: par.restricted(c), channel: c });
  const listRef = useRef<HTMLDivElement>(null);
  // Set below, once the list is known (the phone list scroller needs the row count).
  const anchorRow = useRef<(index: number) => void>(() => {});

  const country$ = (code: string) => regionName(code, locale, countryName(code));
  const language$ = (code: string) => languageDisplayName(code, locale, languageName(code));

  const all = useMemo<LiveChannel[]>(() => (channels.data ?? []).map((c) => ({ ...c, cat: c.category as CanonicalCategory ?? canonicalCategory(c.group, c.name) })), [channels.data]);
  const languages = useMemo(() => countBy(all, (c) => channelLanguage(c)?.code), [all]);
  const someLanguagesInferred = useMemo(() => all.some((c) => channelLanguage(c)?.inferred), [all]);
  const filteredAll = useMemo(() => all.filter((c) => !par.hidden(c)
      && (!country || c.country === country) && (!sourceId || (c.sourceId ?? DEMO_SOURCE_ID) === sourceId)
      && (!language || channelLanguage(c)?.code === language)), [all, par, country, sourceId, language]);
  // "Hide duplicate channels" (ON unless turned off per source): quality versions (SD/HD/FHD/4K, ²/³…) and exact copies
  // are listed once, as the preferred version; the others stay inside the channel ("Quality"). Nothing is deleted.
  const view = useVariantView(filteredAll);
  viewRef.current = view;
  const base = view.list;
  const altLabel = (n: number) => t('variants.alternative', { n });
  const favSet = useMemo(() => new Set(lib.favoriteChannels), [lib.favoriteChannels]);
  const isFav = (c: Channel) => isFavouriteChannel(view.groupOf(c.key), c.key, favSet);
  // Protecting a channel protects every version of it; it shows as protected when any version is.
  const lockedKeys = (c: Channel) => view.groupOf(c.key)?.variants.map((v) => v.key) ?? [c.key];
  const isLocked = (c: Channel) => lockedKeys(c).some((k) => par.locked.has(k));
  const shownFavourites = useMemo(() => view.mapKeys(lib.favoriteChannels), [view, lib.favoriteChannels]);
  const shownRecents = useMemo(() => view.mapKeys(lib.recentChannels), [view, lib.recentChannels]);
  const cprefs = useChannelPrefs();
  const customGroups = useMemo(() => resolveCustomGroups(org, all).filter((g) => !g.group.hidden), [org, all]);

  const categories = useMemo(() => {
    const present = new Set(base.map((c) => c.cat));
    return [...CATEGORY_ORDER, 'adult' as const].filter((k) => present.has(k));
  }, [base]);
  const catOrder = useCategoryOrder(`live:${sourceId || 'all'}`, categories);
  const groups = useMemo(() => countBy(base, (c) => c.group), [base]);
  const categoryCounts = useMemo(() => { const m = new Map<CanonicalCategory, number>(); for (const c of base) m.set(c.cat, (m.get(c.cat) ?? 0) + 1); return m; }, [base]);
  const baseKeys = useMemo(() => new Set(base.map((c) => c.key)), [base]);
  const favouriteCount = useMemo(() => shownFavourites.filter((k) => baseKeys.has(k)).length, [shownFavourites, baseKeys]);
  const recentCount = useMemo(() => shownRecents.filter((k) => baseKeys.has(k)).length, [shownRecents, baseKeys]);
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
  // The filters' switch is the same per-source setting as Manage channels, for every enabled source at once.
  const dedupeSources = enabledSources.length ? enabledSources.map((s) => s.id) : [DEMO_SOURCE_ID];
  const hideDuplicates = dedupeSources.every((id) => hideDuplicatesOn(cprefs, id));

  const visible = useMemo(() => {
    let out: LiveChannel[];
    if (filter.kind === 'special' && filter.value === FAVS) { const favs = new Set(shownFavourites); out = base.filter((c) => favs.has(c.key) || keptInFavs.has(c.key)); }
    else if (filter.kind === 'special' && filter.value === RECENT) {
      const byKey = new Map(base.map((c) => [c.key, c]));
      out = shownRecents.map((k) => byKey.get(k)).filter((c): c is LiveChannel => !!c);
    } else if (filter.kind === 'category') out = base.filter((c) => c.cat === filter.value);
    else if (filter.kind === 'group') out = base.filter((c) => c.group === filter.value);
    else if (filter.kind === 'custom') {
      const g = customGroups.find((x) => x.group.id === filter.value);
      const byKey = new Map(base.map((c) => [c.key, c]));
      const seen = new Set<string>();
      out = [];
      for (const k of g?.keys ?? []) {
        // With duplicates hidden, a member that is another version shows as the channel's listed version.
        const c = byKey.get(view.shownKey(k));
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
  }, [base, filter, query, shownFavourites, shownRecents, epg.data, now, customGroups, view, keptInFavs]);
  // TV: which channels are listed (the hero shows the selected one only while it is listed).
  const visibleKeys = useMemo(() => (split ? new Set(visible.map((c) => c.key)) : new Set<string>()), [split, visible]);
  const listId = `${filterId}|${country}|${sourceId}|${language}|${query.trim()}`;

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
  const sourceName = sourceId ? enabledSources.find((s) => s.id === sourceId)?.name : undefined;
  const play = (c: Channel) => {
    listMemory.key = c.key;
    setPlaybackList({ keys: visible.map((x) => x.key), label: listLabel });
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  playRef.current = play;
  // Row activation: with the preview on, a touch tap previews first (a second tap opens); OK on TV opens at once.
  const selectRow = (c: LiveChannel) => {
    if (!previewOn) { play(c); return; }
    if (interaction === 'focus') {
      // TV (device test: "one click loads the preview"): OK on the channel already previewing (or showing its lock /
      // poster) opens it full screen; on one whose preview has not started yet it starts the preview now.
      const s = preview.get();
      const shown = s.channel?.key === c.key && (s.status === 'loading' || s.status === 'playing' || s.status === 'locked' || s.status === 'fallback');
      if (shown) preview.open(asPreview(c)); else preview.select(asPreview(c));
      return;
    }
    // Phone: the first tap opens the preview and the list moves into its own scroller; keep this row where it is.
    if (!split && !phonePreviewOpen) anchorRow.current(visible.indexOf(c));
    preview.tap(asPreview(c));
  };
  const nowNextFor = (c: Channel) => epg.data?.nowNext(c.epgId, now);
  // "Guia de TV" (and "Open in the TV guide"): the guide screen on this very list, at now, on `key`'s row.
  const openGuide = (key?: string) => {
    // Before the list has loaded there is no list to hand over: the guide then shows its own filter.
    const handOver = !!channels.data && visible.length > 0;
    setGuideScope(handOver ? { keys: visible.map((x) => x.key), label: listLabel } : null);
    preview.stop();
    navigate(guidePath(key, handOver));
  };
  const filtersActive = !!sourceId || !!language;
  const guideLoading = epg.status === 'loading';
  const tagFor = (c: LiveChannel) => {
    if (tagDemo && (c.sourceId ?? DEMO_SOURCE_ID) === DEMO_SOURCE_ID) return t('live.demoTag');
    const catchup = catchupInfo(c);
    return catchup ? t('guide.catchupDays', { days: catchup.days }) : undefined;
  };

  // One stable object for the memoised rows and the hero: each call reads this render's state.
  const [actions] = useState(() => ({}) as RowActions & HeroActions);
  Object.assign(actions, {
    activate: (c: LiveChannel) => selectRow(c),
    focus: (c: LiveChannel) => { selection.set(c); if (previewOn) preview.focus(asPreview(c)); },
    options: (c: LiveChannel) => setActionsFor(c),
    versions: (c: LiveChannel) => setVariantsFor(c),
    toggleFavourite: (c: LiveChannel) => toggleFavourite(c.key),
    guide: (c: LiveChannel) => setGuideChannel(c),
    watch: (c: LiveChannel) => (previewOn ? preview.open(asPreview(c)) : play(c)),
    programme: (p: Programme, c: LiveChannel, isNext: boolean) => setDetails({ programme: p, channel: c, isNext }),
    retry: (c: LiveChannel) => preview.select(asPreview(c)),
  } satisfies RowActions & HeroActions);

  // TV: a channel no longer listed (another category) stops previewing; the hero then shows the new list's first.
  useEffect(() => {
    if (!split) return;
    const p = preview.get().channel;
    if (p && !visibleKeys.has(p.key)) preview.stop();
  }, [split, visibleKeys, preview]);
  // TV: the list scrolls on its own. A new list starts at its top; coming back from the player restores it.
  // Its offset is tracked from its scroll events, so a category change never reads (or writes) layout for nothing:
  // touching scrollTop right after the rows changed forced a synchronous layout of the whole new list.
  const shownList = useRef('');
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!split || !el || !visible.length) return;
    if (!shownList.current) {
      shownList.current = listId;
      if (listMemory.list === listId && listMemory.scroll > 0) el.scrollTop = listMemory.scroll;
      else { listMemory.list = listId; listMemory.scroll = 0; }
      return;
    }
    if (shownList.current !== listId) {
      shownList.current = listId;
      if (listMemory.scroll > 0) el.scrollTop = 0;
      listMemory.list = listId; listMemory.scroll = 0;
    }
  }, [split, listId, visible.length]);
  useEffect(() => {
    const el = listRef.current;
    if (!split || !el) return;
    const save = () => { listMemory.scroll = el.scrollTop; listMemory.list = shownList.current; };
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [split, channels.data]);
  // Remote focus lands on the channel watched last when it is listed, else on the first row.
  const primaryKey = split ? (visibleKeys.has(listMemory.key) ? listMemory.key : visible[0]?.key) : undefined;

  const empty = () => {
    if (query) return <StateView kind="empty" icon="search" title={t('live.noMatches')} message={t('live.noMatchesFor', { query })} />;
    if (filter.kind === 'special' && filter.value === FAVS) return <StateView kind="empty" icon="star" title={t('live.noFavorites')} message={t('live.noFavoritesHint')} />;
    if (filter.kind === 'special' && filter.value === RECENT) return <StateView kind="empty" icon="clock" title={t('live.noRecent')} message={t('live.noRecentHint')} />;
    if (all.length === 0) {
      return <StateView kind="empty" icon="live" title={t('live.noChannels')} message={t('live.noChannelsHint')}
        action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('live.addSource')}</Button>} />;
    }
    return <StateView kind="empty" icon="filter" title={t('live.noChannels')} message={t('live.noChannelsFilters')} />;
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

  const ready = !!channels.data && all.length > 0;
  anchorRow.current = usePhoneListScroller(listRef, phonePreviewOpen, visible.length);
  const summary = [listLabel, sourceName].filter(Boolean).join(' · ');

  return (
    <div className={`screen screen--live live${split ? ' live--tv has-preview' : ' live--phone'}${phonePreviewOpen ? ' has-phone-preview' : ''}`}
      style={split ? { ['--u' as string]: `${unit}px` } : undefined}>
      <div className="live-toolbar">
        <div className="live-toolbar__summary">
          <h1 className="nx-visually-hidden">{t('live.title')}</h1>
          <p className="live-toolbar__label">{summary}</p>
          <p className="live-toolbar__count" aria-live="polite">
            {channels.data ? t('live.channelCount', { count: visible.length }) : t('live.loadingChannels')}
            {demoOn && <DemoBadge />}
          </p>
        </div>
        {filtersActive && (
          <p className="live-toolbar__filters" role="status">
            <span className="live-toolbar__filters-text">{[sourceName, language ? language$(language) : ''].filter(Boolean).join(' · ')}</span>
            <button type="button" onClick={() => { setSourceId(ANY); setLanguage(ANY); }}>{t('live.clearFilters')}</button>
          </p>
        )}
        {/* A button, not a text field: arrow keys never land in a field (no keyboard without OK). */}
        <div className="live-toolbar__search"><SearchButton query={query} onOpen={() => setSearching(true)} onClear={() => setQuery('')} /></div>
        {countries.length > 0 && (
          <div className="live-toolbar__country live-country">
            <button type="button" className={`live-country__button${country ? ' is-active' : ''}`}
              onClick={() => setSheet('country')} aria-label={country ? t('live.filterByCountry', { country: country$(country) }) : t('live.filterChannelsByCountry')}>
              <span className="live-country__flag" aria-hidden="true">{country ? countryFlagEmoji(country) || <Icon name="globe" size={18} /> : <Icon name="globe" size={18} />}</span>
              <span className="live-country__text">{country ? country$(country) : t('live.chooseCountry')}</span>
              {!country && <span className="live-country__hint">{t('live.countriesCount', { count: countries.length })}</span>}
              <Icon name="chevronRight" size={16} className="live-country__chevron" />
            </button>
            {country && <IconButton icon="close" size="sm" className="live-country__clear" label={t('live.showAllCountries')} onClick={() => setCountry(ANY)} />}
          </div>
        )}
        <div className="live-toolbar__tools">
          <Button variant="secondary" icon="guide" className="live-tool live-tool--guide" onClick={() => openGuide(selection.get()?.key ?? primaryKey)}>{t('live.guideButton')}</Button>
          <button type="button" className={`nx-icon-btn live-tool live-tool--icon${activeReminders ? ' is-active' : ''}`} onClick={() => navigate('/settings/reminders')}
            aria-label={activeReminders ? `${t('reminders.title')} (${activeReminders})` : t('reminders.title')} title={t('reminders.title')}>
            <Icon name="bell" size={20} />
            {activeReminders > 0 && <span className="live-tool__badge" aria-hidden="true">{activeReminders > 99 ? '99+' : activeReminders}</span>}
          </button>
          <button type="button" className={`nx-icon-btn live-tool live-tool--icon${filtersActive ? ' is-active' : ''}`} onClick={() => setSheet('filters')}
            aria-label={t('live.filters')} title={t('live.filters')} aria-pressed={filtersActive}>
            <Icon name="filter" size={20} />
            {filtersActive && <span className="live-tool__dot" aria-hidden="true" />}
          </button>
        </div>
      </div>
      {/* Phone with a preview: the preview and the chips stay put and the list scrolls in its own container below them
          (usePhoneListScroller); without one, the page scrolls with the chips pinned. */}
      {previewOn && !split && <div className="live-preview-block"><LivePreview ctl={preview} guide={nowNextFor} now={now} /></div>}
      {!split && <div className="live-chips">{chipsRow}</div>}
      <div className={`live-layout${ready && visible.length === 0 ? ' is-empty' : ''}${ready ? '' : ' is-loading'}`}>
        {ready ? (
          <aside className="live-category-rail" data-nav-zone="sidebar" aria-label={t('live.categories')}>
            <RailItem className="live-category-rail__item" icon="live" active={isSel({ kind: 'special', value: ALL })} count={base.length} onClick={() => setFilter({ kind: 'special', value: ALL })}>{t('live.all')}</RailItem>
            <RailItem className="live-category-rail__item" icon="star" active={isSel({ kind: 'special', value: FAVS })} count={favouriteCount || undefined} onClick={() => setFilter({ kind: 'special', value: FAVS })}>{t('live.favorites')}</RailItem>
            <RailItem className="live-category-rail__item" icon="clock" active={isSel({ kind: 'special', value: RECENT })} count={recentCount || undefined} onClick={() => setFilter({ kind: 'special', value: RECENT })}>{t('live.recent')}</RailItem>
            {customGroups.length > 0 && <p className="live-category-rail__label">{t('live.myGroups')}</p>}
            {customGroups.map((g) => <RailItem className="live-category-rail__item" key={g.group.id} icon="folder" active={isSel({ kind: 'custom', value: g.group.id })} count={g.keys.length} onClick={() => setFilter({ kind: 'custom', value: g.group.id })}>{g.group.favorite ? '★ ' : ''}{g.group.name}</RailItem>)}
            <p className={`live-category-rail__label${catOrder.editing ? ' category-order-hint' : ''}`} aria-live="polite">{catOrder.editing ? t('catOrder.hint') : t('live.categories')}</p>
            {catOrder.ordered.map((category, i) => <RailItem className="live-category-rail__item" key={category} active={isSel({ kind: 'category', value: category })} count={categoryCounts.get(category)} onClick={() => setFilter({ kind: 'category', value: category })} reorder={reorderFor(catOrder, category, i)}>{t(`category.${category}`)}</RailItem>)}
            {groups.length > 1 && <><div className="live-category-rail__divider" /><RailItem className="live-category-rail__item" icon="folder" active={filter.kind === 'group'} onClick={() => setSheet('groups')}>{filter.kind === 'group' ? filter.value : t('live.groupsCount', { count: groups.length })}</RailItem></>}
          </aside>
        ) : split && !channels.data && channels.status !== 'error' ? (
          <div className="live-category-rail live-category-rail--skeleton" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="live-skeleton-pill" />)}</div>
        ) : null}
        <div className="live-content live-list" ref={listRef} data-nav-remember="">
          <AddPlaylistPrompt />
          {epg.status === 'error' && <p className="live-note" role="status"><Icon name="alert" size={16} /><span>{t('live.guideUnavailableRetry')}</span> <button type="button" onClick={epg.retry}>{t('common.retryShort')}</button></p>}
          {channels.status === 'error' && !channels.data ? (
            <StateView kind="error" title={t('live.loadError')} message={channels.error.message} onRetry={channels.retry} />
          ) : !channels.data ? (
            <div className="list-skeleton live-skeleton-list" aria-label={t('live.loadingChannels')}>
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="list-skeleton__row live-skeleton-row">
                  <Skeleton className="live-skeleton-row__logo" />
                  <div><Skeleton width="58%" height={13} /><Skeleton width="82%" height={11} /><Skeleton width="40%" height={9} /></div>
                </div>
              ))}
            </div>
          ) : visible.length === 0 ? empty() : (
            <VirtualList key={split ? `tv:${unit}` : 'card'} scrollKey={phonePreviewOpen ? 'inner' : 'page'} label={t('live.channels')} items={visible} getKey={(c) => c.key}
              rowHeight={split ? Math.round((TV_CARD + TV_GAP) * unit) : CARD_PITCH}
              render={(c) => (
                <LiveRow channel={c} epg={epg.data} now={now} variant={split ? 'tv' : 'card'} selection={selection} actions={actions}
                  favorite={isFav(c)} recent={shownRecents[0] === c.key}
                  unavailable={health.isUnavailable(c.key, healthState, now)} locked={isLocked(c)}
                  // Catch-up only when the provider declares it for this channel (never assumed).
                  tag={tagFor(c)} guideLoading={guideLoading} primary={c.key === primaryKey} />
              )}
            />
          )}
        </div>
        {split && ready && visible.length > 0 && (
          <div className="live-hero-pane" data-nav-zone="aside">
            <LiveHero ctl={preview} selection={selection} visible={visible} visibleKeys={visibleKeys} epg={epg.data} now={now} guideLoading={guideLoading}
              favourites={shownFavourites} reminderKeys={reminderKeys} tagFor={tagFor} actions={actions}
              qualityOf={(c) => { const g = view.groupOf(c.key); return g ? variantLabelOf(variantChoices(g, altLabel), c.key) : undefined; }} />
          </div>
        )}
        {split && !channels.data && channels.status !== 'error' && (
          <div className="live-hero-pane live-hero-pane--skeleton" aria-hidden="true">
            <Skeleton className="live-skeleton-stage" />
            <Skeleton width="44%" height={12} /><Skeleton width="78%" height={20} /><Skeleton width="60%" height={12} />
          </div>
        )}
      </div>
      <CategoryOrderSheet order={catOrder} label={(c) => t(`category.${c}`)} />
      <Sheet open={!!actionsFor} title={actionsFor?.name ?? ''} closeLabel={t('common.close')} onClose={() => setActionsFor(null)}>
        {actionsFor && (() => {
          const c = actionsFor;
          const on = epg.data?.nowNext(c.epgId, now).now;
          const fav = isFav(c);
          const choices = variantChoices(view.groupOf(c.key), altLabel);
          const quality = variantLabelOf(choices, c.key);
          const replay = !!on && catchupAvailability(c, on, now).status === 'available';
          const left = on ? minutesLeft(on, now) : 0;
          return (
            <>
              <div className="live-options__head">
                <ChannelLogo name={c.name} src={c.logo} size={48} />
                <div className="live-options__text">
                  {on ? (
                    <>
                      <p className="live-options__now">{on.title}</p>
                      <p className="live-options__meta">{timeRange(on, (ms) => formatTime(ms, locale))} · {left >= 60 ? t('vod.timeLeft', { time: runtime(left * 60, t) }) : t('live.minutesLeft', { count: Math.max(1, left) })}</p>
                    </>
                  ) : (
                    <p className="live-options__meta">{[t(`category.${c.cat}`), c.country ? country$(c.country) : ''].filter(Boolean).join(' · ')}</p>
                  )}
                </div>
              </div>
              <div className="live-row-actions">
                <Button icon="play" data-autofocus="" onClick={() => { setActionsFor(null); actions.watch(c); }}>{t('live.watchNowShort')}</Button>
                <Button variant="secondary" icon="star" onClick={() => toggleFavourite(c.key)}>{fav ? t('live.removeFromFavourites') : t('live.addToFavourites')}</Button>
                {c.epgId && <Button variant="secondary" icon="guide" onClick={() => { setActionsFor(null); setGuideChannel(c); }}>{t('live.channelGuide')}</Button>}
                {replay && <Button variant="secondary" icon="rewind" onClick={() => { setActionsFor(null); navigate(`/player/catchup/${encodeURIComponent(c.key)}?start=${on!.start}&stop=${on!.stop}`); }}>{t('live.watchArchive')}</Button>}
                {choices.length > 1 && (
                  <Button variant="secondary" icon="quality" onClick={() => { setActionsFor(null); setVariantsFor(c); }}
                    aria-label={`${t('variants.qualityOf', { label: quality ?? '' })} · ${t('variants.count', { count: choices.length })}`}>
                    {t('variants.qualityOf', { label: quality ?? '' })}
                  </Button>
                )}
                <Button variant="secondary" icon="plus" onClick={() => { setActionsFor(null); setGroupsFor(c); }}>{t('live.addToGroup')}</Button>
                <Button variant="secondary" icon={isLocked(c) ? 'lockOpen' : 'lock'}
                  onClick={() => { setActionsFor(null); setLockError(''); setPinFor({ kind: 'lock', channel: c }); }}>
                  {isLocked(c) ? t('live.unlockChannel') : t('live.protectChannel')}
                </Button>
              </div>
            </>
          );
        })()}
      </Sheet>
      <Sheet open={!!details} title={details?.programme.title ?? t('live.programmeDetails')} closeLabel={t('common.close')} onClose={() => setDetails(null)}>
        {details && (
          <ProgrammeDetails programme={details.programme} channel={details.channel} now={now} isNext={details.isNext}
            onWatch={() => { setDetails(null); setGuideChannel(null); play(details.channel); }}
            onReplay={() => { setDetails(null); setGuideChannel(null); navigate(`/player/catchup/${encodeURIComponent(details.channel.key)}?start=${details.programme.start}&stop=${details.programme.stop}`); }} />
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
                  <Button variant="secondary" size="md" icon="guide" className="live-guide__open" onClick={() => { const key = guideChannel.key; setGuideChannel(null); openGuide(key); }}>{t('guide.openInGuide')}</Button>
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
      <Sheet open={!!pinFor} closeLabel={t('common.close')} title={pinFor?.kind === 'adult' ? t('live.parentalControls') : pinFor && isLocked(pinFor.channel) ? t('live.unlockChannel') : t('live.protectChannel')} onClose={() => setPinFor(null)}>
        {pinFor && (
          <>
            <ParentalPinForm key={pinFor.kind === 'lock' ? pinFor.channel.key : 'adult'}
              prompt={pinFor.kind === 'adult' ? t('live.adultPrompt')
                : t(isLocked(pinFor.channel) ? 'live.unlockPrompt' : 'live.lockPrompt', { name: pinFor.channel.name })}
              submitLabel={pinFor.kind === 'adult' ? t('live.showAdultButton') : isLocked(pinFor.channel) ? t('live.unlockChannel') : t('live.lockButton')}
              onVerified={(created) => {
                if (pinFor.kind === 'adult') { unlockAdult(true); setPinFor(null); setSheet(null); return; }
                try {
                  // A PIN created from "lock this channel" locks it; otherwise toggle. Every version of the channel follows.
                  const lock = created || !isLocked(pinFor.channel);
                  for (const k of lockedKeys(pinFor.channel)) setChannelLocked(k, lock);
                  setPinFor(null);
                } catch { setLockError(t('live.lockSaveFailed')); }
              }} />
            {lockError && <p className="source-alert" role="alert">{lockError}</p>}
          </>
        )}
      </Sheet>
      <VariantsSheet channel={variantsFor} group={variantsFor ? view.groupOf(variantsFor.key) : undefined} splitKeys={org.splitVariants}
        isLocked={(c) => par.restricted(c)}
        onClose={() => setVariantsFor(null)}
        // Choosing a version plays it and makes it the channel's preferred one.
        onPlay={(c, groupId) => { setVariantsFor(null); if (groupId) rememberVariant(groupId, c.key); play(c); }}
        onPrefer={(id, key) => organize.setPreferredVariant(id, key)} onSplit={(key, split) => organize.setSplit(key, split)} />
      <ChannelGroupsSheet channel={groupsFor} onClose={() => setGroupsFor(null)} />
      <Sheet open={sheet === 'groups'} title={t('live.providerGroups')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        <OptionList label={t('live.providerGroups')} value={filter.kind === 'group' ? filter.value : ''}
          options={groups.map((g) => ({ value: g.value, label: g.value, detail: formatNumber(g.count, locale) }))}
          onChange={(v) => { setFilter({ kind: 'group', value: v }); setSheet(null); }} />
      </Sheet>
      <Sheet open={sheet === 'country'} title={t('live.country')} closeLabel={t('common.close')} onClose={() => { setSheet(null); setCountryQuery(''); }}>
        <div className="stack-sm live-country-sheet">
          <SearchField placeholder={t('live.searchCountries')} value={countryQuery} onChange={(event) => setCountryQuery(event.target.value)}
            onClear={() => setCountryQuery('')} aria-label={t('live.searchCountries')} />
          <OptionList label={t('live.country')} value={country}
            options={[{ value: ANY, label: `🌐  ${t('live.allCountries')}` }, ...filteredCountries.map((c) => ({
              value: c.value, label: `${countryFlagEmoji(c.value) || '🏳️'}  ${country$(c.value)}`, detail: formatNumber(c.count, locale),
            }))]}
            onChange={(v) => { setCountry(v); setCountryQuery(''); setSheet(null); }} />
          {filteredCountries.length === 0 && <p className="inline-note">{t('live.noCountries')}</p>}
        </div>
      </Sheet>
      <Sheet open={sheet === 'filters'} title={t('live.filters')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        <div className="settings">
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
          <label className="row setting-row live-dedupe">
            <span className="live-dedupe__text">
              <span>{t('live.hideDuplicates')}</span>
              <span className="nx-caption nx-muted">{t('live.hideDuplicatesHint')}</span>
            </span>
            <Switch checked={hideDuplicates} label={t('live.hideDuplicates')} onChange={(v) => channelPrefs.setHideDuplicatesFor(dedupeSources, v)} />
          </label>
          {!child && (
            <label className="row setting-row">
              <span>{t('live.showAdult')}</span>
              <Switch checked={showAdult} label={t('live.showAdult')} onChange={(v) => { if (!v) unlockAdult(false); else setPinFor({ kind: 'adult' }); }} />
            </label>
          )}
          <Button variant="ghost" block icon="lock" onClick={() => { setSheet(null); navigate('/settings/parental'); }}>{t('live.parentalSettings')}</Button>
          <Button variant="ghost" block icon="server" onClick={() => { setSheet(null); navigate('/sources'); }}>{t('live.manageSources')}</Button>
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
