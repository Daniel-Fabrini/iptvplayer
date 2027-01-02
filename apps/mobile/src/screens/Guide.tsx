import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import {
  CATEGORY_ORDER, canonicalCategory, catchupAvailability, catchupInfo, countBy, countryFlagEmoji, countryName, type CanonicalCategory, type Channel, type Programme,
} from '@nexus/core';
import { Button, ChannelLogo, Icon, OptionList, Sheet, Skeleton, StateView } from '@nexus/ui';
import { useChannels, useEpg } from '../data/DataContext';
import { useMinuteClock } from '../layout/AppHeader';
import { DemoBadge } from '../layout/common';
import { applyCategoryOrder, readCategoryOrder } from '../layout/categoryOrder';
import { formatDate, formatNumber, formatTime, regionName, useLocale, useT } from '../i18n';
import { useLibrary } from '../state/library';
import { toggleFavouriteChannel, useVariantView } from '../state/channelVariants';
import { useParental } from '../state/parentalPin';
import { setPlaybackList, usePersistentState } from '../state/liveContext';
import { resolveCustomGroups, useOrganize } from '../state/organize';
import { useReminders } from '../state/reminders';
import { nativePrefs, playerPrefs, usePlayerPrefs } from '../state/playerPrefs';
import { nativeBridge } from '../native/bridge';
import { useSources } from '../sources/useSources';
import { accountLine, accountView } from '../sources/text';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { PreviewController } from './live/preview';
import type { LivePreviewChannel } from './live/LivePreview';
import { Selection, minutesLeft, timeRange, type LiveChannel } from './live/liveModel';
import { runtime } from './vodModel';
import { EpgGrid, type EpgGridHandle, type GuideSelection } from './guide/EpgGrid';
import { GuideBand } from './guide/GuideBand';
import { GuideDetails } from './guide/GuideDetails';
import { guideMemory, guideScope } from './guide/guideScope';
import { HOUR, MAX_DAYS, dayIndexAt, dayOffset, floorHalfHour, guideAxis, guideDays, guideExtent, startOfDay } from './guide/guideModel';
import './live/live.css';
import './guide/guide.css';

const ALL = 'all', FAVS = 'favorites', RECENT = 'recent';
type GuideFilter = { kind: 'special'; value: string } | { kind: 'category'; value: CanonicalCategory } | { kind: 'group'; value: string } | { kind: 'custom'; value: string };

/** TV / wide landscape screens: the preview band, the toolbar and the grid fill the space under the app header. */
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
/** Same unit as Live TV (live.css `--u`): the TV layout is drawn at 960×540 CSS px and scales with the screen. */
const unitFor = (w: number, h: number) => Math.min(2.4, Math.max(0.8, Math.min(w / 960, h / 540)));
function useUnit(on: boolean): number {
  const read = () => (typeof window === 'undefined' ? 1 : unitFor(window.innerWidth || 960, window.innerHeight || 540));
  const [u, setU] = useState(read);
  useEffect(() => {
    if (!on) return;
    const update = () => setU(read());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [on]);
  return u;
}

/**
 * TV guide ("Guia de TV", Module 5; header tab, and Live TV's "Guia de TV" opens it on Live's own list).
 * TV: the app header, a preview band (the selected channel's stage and programme: title, time, DIRETO / time left,
 * episode, genre, synopsis, up next), a toolbar (days the guide covers, Now, favourites, the channel filter) and the
 * programme grid (EpgGrid: sticky channels and ruler, cards as long as the programmes, a now line).
 * Phones: the toolbar and the grid only (a narrow column of logos; the grid scrolls both ways); a tap on a
 * programme opens its details.
 * Details: Watch now / from the start (archive), Remind me, Watch (archive) for past programmes when catch-up allows
 * it, Watch the channel now. Every word comes from the channel list and the provider's guide.
 */
export function Guide() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const navType = useNavigationType();
  const [params] = useSearchParams();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const par = useParental();
  const org = useOrganize();
  const { sources } = useSources();
  const prefs = usePlayerPrefs();
  const reminderList = useReminders();
  const now = useMinuteClock();
  const split = useMatch(SPLIT_QUERY);
  const unit = useUnit(split);
  const grid = useRef<EpgGridHandle>(null);

  // Live TV's list ("Guia de TV" there), while the viewer keeps it; else the guide's own filter (kept between visits).
  const [scope, setScope] = useState(() => { const s = params.get('from') === 'live' ? guideScope() : null; return s?.keys.length ? s : null; });
  const [filter, setFilter] = usePersistentState<GuideFilter>('nexus.guide.filter.v1', { kind: 'special', value: ALL });
  const [country, setCountry] = usePersistentState('nexus.guide.country.v1', '');
  const [sheet, setSheet] = useState<'filter' | 'groups' | null>(null);
  const [details, setDetails] = useState<{ channel: LiveChannel; programme: Programme } | null>(null);
  const [optionsFor, setOptionsFor] = useState<LiveChannel | null>(null);
  const [favNote, setFavNote] = useState('');
  useEffect(() => {
    if (!favNote) return;
    const id = setTimeout(() => setFavNote(''), 2200);
    return () => clearTimeout(id);
  }, [favNote]);

  const visibleAll = useMemo<LiveChannel[]>(() => (channels.data ?? []).filter((c) => !par.hidden(c))
    .map((c) => ({ ...c, cat: c.category as CanonicalCategory ?? canonicalCategory(c.group, c.name) })), [channels.data, par]);
  // "Hide duplicate channels": one row per channel (its preferred version), like Live TV; keys of other versions
  // (favourites, recents, Live TV's list, custom groups) land on that row.
  const variants = useVariantView(visibleAll);
  const all = variants.list;
  const byKey = useMemo(() => new Map(all.map((c) => [c.key, c])), [all]);
  const rowOf = useCallback((k: string) => byKey.get(variants.shownKey(k)), [byKey, variants]);
  const shownRecents = useMemo(() => variants.mapKeys(lib.recentChannels), [variants, lib.recentChannels]);
  const lockedRows = useMemo(() => new Set([...par.locked].map((k) => variants.shownKey(k))), [par.locked, variants]);
  const base = useMemo(() => (country ? all.filter((c) => c.country === country) : all), [all, country]);
  const customGroups = useMemo(() => resolveCustomGroups(org, visibleAll).filter((g) => !g.group.hidden), [org, visibleAll]);
  const categories = useMemo(() => {
    const present = new Set(base.map((c) => c.cat));
    // Same order as Live TV's category column (the viewer may have reordered it there).
    return applyCategoryOrder([...CATEGORY_ORDER, 'adult' as const].filter((k) => present.has(k)), readCategoryOrder('live:all'));
  }, [base]);
  const categoryCounts = useMemo(() => { const m = new Map<CanonicalCategory, number>(); for (const c of base) m.set(c.cat, (m.get(c.cat) ?? 0) + 1); return m; }, [base]);
  const groups = useMemo(() => countBy(base, (c) => c.group), [base]);
  const countries = useMemo(() => countBy(all, (c) => c.country), [all]);
  const favourites = useMemo(() => new Set(variants.mapKeys(lib.favoriteChannels)), [variants, lib.favoriteChannels]);

  const visible = useMemo<LiveChannel[]>(() => {
    if (scope) return [...new Set(scope.keys.map((k) => rowOf(k)).filter((c): c is LiveChannel => !!c))];
    if (filter.kind === 'special' && filter.value === FAVS) return base.filter((c) => favourites.has(c.key));
    if (filter.kind === 'special' && filter.value === RECENT) {
      const m = new Map(base.map((c) => [c.key, c]));
      return shownRecents.map((k) => m.get(k)).filter((c): c is LiveChannel => !!c);
    }
    if (filter.kind === 'category') return base.filter((c) => c.cat === filter.value);
    if (filter.kind === 'group') return base.filter((c) => c.group === filter.value);
    if (filter.kind === 'custom') {
      const g = customGroups.find((x) => x.group.id === filter.value);
      const m = new Map(base.map((c) => [c.key, c]));
      return [...new Set((g?.keys ?? []).map((k) => variants.shownKey(k)))].map((k) => m.get(k)).filter((c): c is LiveChannel => !!c);
    }
    return base;
  }, [scope, rowOf, filter, base, favourites, shownRecents, customGroups, variants]);

  const filterLabel = scope ? scope.label : [
    country ? regionName(country, locale, countryName(country)) : '',
    filter.kind === 'category' ? t(`category.${filter.value}`) : filter.kind === 'group' ? filter.value
      : filter.kind === 'custom' ? customGroups.find((g) => g.group.id === filter.value)?.group.name ?? ''
        : filter.value === FAVS ? t('live.favorites') : filter.value === RECENT ? t('live.recent') : '',
  ].filter(Boolean).join(' · ') || t('live.allChannels');
  const filtered = scope ? scope.label !== t('live.allChannels') : !!country || !(filter.kind === 'special' && filter.value === ALL);

  // The guide's span and the days it covers (past days only with catch-up), on an axis that moves every half hour.
  const now30 = floorHalfHour(now);
  const catchupDays = useMemo(() => Math.min(7, visible.reduce((m, c) => Math.max(m, catchupInfo(c)?.days ?? 0), 0)), [visible]);
  const extent = useMemo(() => (epg.data ? guideExtent((id, f, to) => epg.data!.range(id, f, to), visible.map((c) => c.epgId), now30) : undefined), [epg.data, visible, now30]);
  const today = startOfDay(now);
  const days = useMemo(() => guideDays(extent, now30, catchupDays), [extent, today, catchupDays]); // eslint-disable-line react-hooks/exhaustive-deps
  const hourPx = split ? 330 * unit : 220;
  const axis = useMemo(() => guideAxis(days, extent, now30, catchupDays, hourPx / HOUR), [days, extent, now30, catchupDays, hourPx]);
  const metrics = useMemo(() => (split
    ? { col: Math.round(176 * unit), pitch: Math.round(50 * unit), ruler: Math.round(30 * unit), logo: Math.round(30 * unit), gap: 1.5 * unit, unit }
    : { col: 76, pitch: 64, ruler: 30, logo: 38, gap: 2, unit: 1 }), [split, unit]);
  const hasGuide = useMemo(() => !!epg.data && visible.some((c) => !!c.epgId && epg.data!.has(c.epgId)), [epg.data, visible]);
  const reminderKeys = useMemo(() => new Set(reminderList.filter((r) => r.stop > now).map((r) => `${r.channelKey}@${r.start}`)), [reminderList, now]);

  const dayLabel = useCallback((ms: number) => {
    const d = dayOffset(now, ms);
    if (d === 0) return t('guide.today');
    if (d === 1) return t('guide.tomorrow');
    if (d === -1) return t('guide.yesterday');
    // Like the header's date ("seg., 28 dez"): pt weekdays shortened to three letters and a dot.
    let wd = formatDate(ms, locale, { weekday: 'short' });
    if (locale.startsWith('pt') && !wd.endsWith('.')) wd = `${wd.slice(0, 3)}.`;
    return `${wd.charAt(0).toLocaleUpperCase(locale)}${wd.slice(1)} ${formatDate(ms, locale, { day: 'numeric' })}`;
  }, [now, t, locale]);
  const [moment, setMoment] = useState(now);
  // The filter sheet opens on the option in use (with a remote, not on its close button).
  useEffect(() => {
    if (!sheet) return;
    const id = requestAnimationFrame(() => document.querySelector<HTMLElement>('dialog[open] .nx-option.is-selected')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [sheet]);
  const dayIndex = dayIndexAt(days, moment);

  // Channel preview (TV): Live TV's controller and rules (focus rests a second; one preview; released before the player).
  const playRef = useRef<(c: Channel) => void>(() => {});
  const epgRef = useRef(epg.data);
  epgRef.current = epg.data;
  const [preview] = useState(() => new PreviewController<LivePreviewChannel>({
    bridge: nativeBridge(),
    enabled: playerPrefs.get().channelPreview,
    openFullscreen: (p) => playRef.current(p.channel),
    request: (p, muted) => {
      const c = p.channel;
      const on = epgRef.current?.nowNext(c.epgId, Date.now()).now;
      return {
        key: c.key, title: c.name, url: c.url, muted,
        ...(on ? { programme: { title: on.title, start: on.start, stop: on.stop } } : {}),
        userAgent: c.hints?.['http-user-agent'], referrer: c.hints?.['http-referrer'],
        prefs: nativePrefs(playerPrefs.get(), true),
      };
    },
  }));
  const previewOn = split && prefs.channelPreview;
  useEffect(() => { preview.setEnabled(split && prefs.channelPreview); }, [preview, split, prefs.channelPreview]);
  useEffect(() => {
    const receive = (json: string) => { preview.receive(json); };
    window.__nexusPreview = receive;
    return () => { if (window.__nexusPreview === receive) delete window.__nexusPreview; preview.stop(); };
  }, [preview]);
  const asPreview = (c: LiveChannel): LivePreviewChannel => ({ key: c.key, name: c.name, url: c.url, locked: par.restricted(c), channel: c });
  const [selection] = useState(() => new Selection<GuideSelection>());

  const play = (c: Channel) => {
    setPlaybackList({ keys: visible.map((x) => x.key), label: filterLabel });
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  playRef.current = play;
  // The preview, when it runs for this channel, is handed to the player; any other is released first.
  const watch = (c: LiveChannel) => (previewOn ? preview.open(asPreview(c)) : play(c));
  const archive = (c: Channel, p: Programme) => {
    preview.stop();
    navigate(`/player/catchup/${encodeURIComponent(c.key)}?start=${p.start}&stop=${p.stop}`);
  };
  const toggleFavourite = (c: LiveChannel) => {
    const on = toggleFavouriteChannel(variants.groupOf(c.key), c.key);
    setFavNote(t(on ? 'fav.added' : 'fav.removed'));
  };

  // Where the grid starts: Back from the player (or a screen opened from here) returns to the same place.
  const [initial] = useState(() => ({ key: params.get('channel') ?? undefined, memory: navType === 'POP' ? guideMemory.current ?? undefined : undefined }));

  const ownSources = (sources ?? []).filter((s) => s.enabled && s.id !== DEMO_SOURCE_ID);
  const demoOn = (sources ?? []).some((s) => s.enabled && s.id === DEMO_SOURCE_ID);
  const expired = ownSources.filter((s) => accountView(s)?.state === 'expired');
  const guideSource = ownSources.find((s) => s.epgStatus === 'error') ?? ownSources.find((s) => s.epgStatus === 'ok') ?? ownSources[0];
  const guideLoading = epg.status === 'loading';
  const clearFilters = () => { setScope(null); setFilter({ kind: 'special', value: ALL }); setCountry(''); };
  const pick = (f: GuideFilter) => { setScope(null); setFilter(f); setSheet(null); };
  const jumpToDay = (i: number) => {
    const d = days[i];
    if (!d) return;
    if (d.offset === 0) { grid.current?.jumpTo(now, { now: true }); return; }
    const at = new Date(d.start);
    const n = new Date(now);
    at.setHours(n.getHours(), n.getMinutes(), 0, 0);
    grid.current?.jumpTo(at.getTime());
  };

  const ready = !!channels.data && all.length > 0;
  const noGuideData = ready && !guideLoading && (!epg.data || epg.data.size === 0);
  const showGrid = ready && !noGuideData && !(guideLoading && !epg.data) && visible.length > 0;

  let body;
  if (channels.status === 'error' && !channels.data) body = <StateView kind="error" title={t('live.loadError')} message={channels.error.message} onRetry={channels.retry} />;
  else if (!channels.data || (ready && guideLoading && !epg.data)) body = <GuideSkeleton tv={split} label={t('live.loadingProgrammeGuide')} />;
  else if (all.length === 0) {
    body = <StateView kind="empty" icon="guide" title={t('live.noChannels')} message={t('live.noChannelsHint')}
      action={<Button icon="plus" onClick={() => navigate('/sources/new')}>{t('live.addSource')}</Button>} />;
  } else if (noGuideData) {
    const failed = epg.status === 'error' || ownSources.some((s) => s.epgStatus === 'error');
    body = (
      <div className="guide-state" role={failed ? 'alert' : 'status'}>
        <span className="guide-state__icon" aria-hidden="true"><Icon name={failed ? 'alert' : 'guide'} size={34} /></span>
        <h2 className="guide-state__title">{t(failed ? 'guide.failedTitle' : 'guide.noSourceTitle')}</h2>
        <p className="guide-state__text">{t(failed ? 'guide.failedText' : 'guide.noSourceText')}</p>
        <div className="guide-state__actions">
          {failed && <Button icon="refresh" data-nav-primary="" onClick={epg.retry}>{t('common.retry')}</Button>}
          <Button variant={failed ? 'secondary' : 'primary'} icon="server" data-nav-primary={failed ? undefined : ''} onClick={() => navigate(guideSource ? `/sources/${encodeURIComponent(guideSource.id)}` : '/sources')}>{t('live.manageSources')}</Button>
          {failed && guideSource && <Button variant="secondary" icon="link" onClick={() => navigate(`/sources/${encodeURIComponent(guideSource.id)}/epg`)}>{t('detail.mapping')}</Button>}
        </div>
      </div>
    );
  } else if (visible.length === 0) {
    body = <StateView kind="empty" icon="filter" title={t('guide.emptyFilterTitle')} message={t('guide.emptyFilterText')}
      action={<Button icon="guide" onClick={clearFilters}>{t('guide.showAll')}</Button>} />;
  } else {
    body = (
      <EpgGrid ref={grid} channels={visible} epg={epg.data} axis={axis} now={now} tv={split} metrics={metrics}
        favourites={favourites} locked={lockedRows} reminderKeys={reminderKeys} initial={initial} memory={guideMemory} dayLabel={dayLabel}
        onSelect={(s) => { selection.set(s); if (previewOn) preview.focus(asPreview(s.channel)); }}
        onMoment={setMoment} onPlay={watch} onDetails={(channel, programme) => setDetails({ channel, programme })} onChannelOptions={setOptionsFor} />
    );
  }

  const options = optionsFor;
  const optionsNow = options ? epg.data?.nowNext(options.epgId, now).now : undefined;
  const optionsReplay = !!options && !!optionsNow && catchupAvailability(options, optionsNow, now).status === 'available';

  return (
    <div className={`screen screen--guide guide${split ? ' guide--tv' : ' guide--phone'}`} style={split ? { ['--u' as string]: `${unit}px` } : undefined}>
      <h1 className="nx-visually-hidden">{t('live.tvGuide')}</h1>
      {split && showGrid && <GuideBand selection={selection} ctl={preview} now={now} guideLoading={guideLoading} dayLabel={dayLabel} onOpen={watch} />}
      {split && !showGrid && !noGuideData && channels.status !== 'error' && (!ready || visible.length > 0) && (!channels.data || guideLoading) && (
        <div className="guide-band guide-band--skeleton" aria-hidden="true"><Skeleton className="guide-band__stage-skeleton" /><div><Skeleton width="40%" height={12} /><Skeleton width="70%" height={20} /><Skeleton width="55%" height={12} /></div></div>
      )}
      {ready && !noGuideData && (
        <div className="guide-toolbar" role="group" aria-label={t('guide.toolbar')}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' && showGrid && !e.defaultPrevented) { e.preventDefault(); grid.current?.focusSelected(); } }}>
          <div className="guide-days" role="group" aria-label={t('guide.days')}>
            {days.slice(0, MAX_DAYS).map((d, i) => (
              <button type="button" key={d.start} className={`guide-day${i === dayIndex ? ' is-active' : ''}`} aria-pressed={i === dayIndex} disabled={!showGrid}
                aria-label={t('guide.dayChip', { label: dayLabel(d.start), date: formatDate(d.start, locale, { weekday: 'long', day: 'numeric', month: 'long' }) })}
                onClick={() => jumpToDay(i)}>
                {dayLabel(d.start)}
              </button>
            ))}
          </div>
          <button type="button" className="guide-tool guide-tool--now" disabled={!showGrid} aria-label={t('guide.jumpNow')} onClick={() => grid.current?.jumpTo(now, { now: true })}>
            <Icon name="clock" size={18} /><span className="guide-tool__text">{t('live.guideNow')}</span>
          </button>
          <span className="guide-toolbar__spacer" />
          {demoOn && split && <DemoBadge />}
          <button type="button" className={`guide-tool guide-tool--icon${!scope && filter.kind === 'special' && filter.value === FAVS ? ' is-active' : ''}`}
            aria-pressed={!scope && filter.kind === 'special' && filter.value === FAVS} aria-label={t('guide.favouritesOnly')} title={t('live.favorites')}
            onClick={() => (!scope && filter.kind === 'special' && filter.value === FAVS ? pick({ kind: 'special', value: ALL }) : pick({ kind: 'special', value: FAVS }))}>
            <Icon name="star" size={18} filled={!scope && filter.kind === 'special' && filter.value === FAVS} />
          </button>
          <button type="button" className={`guide-tool guide-tool--filter${filtered ? ' is-active' : ''}`} aria-label={t('guide.filterLabel', { label: filterLabel })} onClick={() => setSheet('filter')}>
            <Icon name="filter" size={18} />
            <span className="guide-tool__text guide-tool__label">{filterLabel}</span>
            <span className="guide-tool__count" aria-hidden="true">{formatNumber(visible.length, locale)}</span>
          </button>
        </div>
      )}
      {ready && !noGuideData && (expired.length > 0 || epg.status === 'error' || (showGrid && !hasGuide && !guideLoading)) && (
        <div className="guide-notes">
          {expired.map((s) => (
            <p key={s.id} className="guide-note" role="status"><Icon name="alert" size={15} /><span>{s.name} · {accountLine(s, t)}</span>
              <button type="button" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}>{t('live.manageSources')}</button></p>
          ))}
          {epg.status === 'error' && <p className="guide-note" role="status"><Icon name="alert" size={15} /><span>{t('live.guideUnavailableRetry')}</span> <button type="button" onClick={epg.retry}>{t('common.retryShort')}</button></p>}
          {showGrid && !hasGuide && !guideLoading && epg.status !== 'error' && (
            <p className="guide-note" role="status"><Icon name="info" size={15} /><span>{t('guide.noMatchNote')}</span>
              {guideSource && <button type="button" onClick={() => navigate(`/sources/${encodeURIComponent(guideSource.id)}/epg`)}>{t('detail.mapping')}</button>}</p>
          )}
        </div>
      )}
      <div className="guide-body">{body}</div>

      <Sheet open={!!details} title={details?.programme.title ?? t('live.programmeDetails')} closeLabel={t('common.close')} onClose={() => setDetails(null)}>
        {details && (
          <GuideDetails channel={details.channel} programme={details.programme} now={Date.now()}
            onWatch={() => { const c = details.channel; setDetails(null); watch(c); }}
            onArchive={() => { const d = details; setDetails(null); archive(d.channel, d.programme); }}
            onClose={() => setDetails(null)} />
        )}
      </Sheet>
      <Sheet open={!!options} title={options?.name ?? ''} closeLabel={t('common.close')} onClose={() => setOptionsFor(null)}>
        {options && (
          <>
            <div className="live-options__head">
              <ChannelLogo name={options.name} src={options.logo} size={48} />
              <div className="live-options__text">
                {optionsNow ? (
                  <>
                    <p className="live-options__now">{optionsNow.title}</p>
                    <p className="live-options__meta">{timeRange(optionsNow, (ms) => formatTime(ms, locale))} · {(() => { const left = minutesLeft(optionsNow, now); return left >= 60 ? t('vod.timeLeft', { time: runtime(left * 60, t) }) : t('live.minutesLeft', { count: Math.max(1, left) }); })()}</p>
                  </>
                ) : (
                  <p className="live-options__meta">{[t(`category.${options.cat}`), options.country ? regionName(options.country, locale, countryName(options.country)) : ''].filter(Boolean).join(' · ')}</p>
                )}
              </div>
            </div>
            <div className="live-row-actions">
              <Button icon="play" data-autofocus="" onClick={() => { const c = options; setOptionsFor(null); watch(c); }}>{t('live.watchNowShort')}</Button>
              <Button variant="secondary" icon="star" onClick={() => toggleFavourite(options)}>{favourites.has(options.key) ? t('live.removeFromFavourites') : t('live.addToFavourites')}</Button>
              {optionsReplay && <Button variant="secondary" icon="rewind" onClick={() => { const c = options; setOptionsFor(null); archive(c, optionsNow!); }}>{t('live.watchArchive')}</Button>}
            </div>
          </>
        )}
      </Sheet>
      <Sheet open={sheet === 'filter'} title={t('guide.filterTitle')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        <div className="settings guide-filter">
          {scope && (
            <section className="stack-sm">
              <OptionList label={t('guide.list')} value="scope" onChange={() => setSheet(null)} options={[{ value: 'scope', label: t('guide.fromLive', { label: scope.label }), detail: formatNumber(visible.length, locale) }]} />
            </section>
          )}
          <section className="stack-sm">
            <h3 className="nx-overline">{t('guide.list')}</h3>
            <OptionList label={t('guide.list')} value={!scope && (filter.kind === 'special' || filter.kind === 'custom') ? `${filter.kind}:${filter.value}` : ''}
              options={[
                { value: `special:${ALL}`, label: t('live.all'), detail: formatNumber(base.length, locale) },
                { value: `special:${FAVS}`, label: t('live.favorites'), detail: formatNumber(base.filter((c) => favourites.has(c.key)).length, locale) },
                { value: `special:${RECENT}`, label: t('live.recent'), detail: formatNumber(shownRecents.filter((k) => base.some((c) => c.key === k)).length, locale) },
                ...customGroups.map((g) => ({ value: `custom:${g.group.id}`, label: `${g.group.favorite ? '★ ' : ''}${g.group.name}`, detail: formatNumber(g.keys.length, locale) })),
              ]}
              onChange={(v) => { const [kind, ...rest] = v.split(':'); pick(kind === 'custom' ? { kind: 'custom', value: rest.join(':') } : { kind: 'special', value: rest.join(':') }); }} />
          </section>
          {categories.length > 0 && (
            <section className="stack-sm">
              <h3 className="nx-overline">{t('live.categories')}</h3>
              <OptionList label={t('live.categories')} value={!scope && filter.kind === 'category' ? filter.value : ''}
                options={categories.map((c) => ({ value: c, label: t(`category.${c}`), detail: formatNumber(categoryCounts.get(c) ?? 0, locale) }))}
                onChange={(v) => pick({ kind: 'category', value: v as CanonicalCategory })} />
            </section>
          )}
          {groups.length > 1 && (
            <Button variant="ghost" block icon="folder" onClick={() => setSheet('groups')}>
              {!scope && filter.kind === 'group' ? filter.value : t('live.groupsCount', { count: groups.length })}
            </Button>
          )}
          {countries.length > 1 && (
            <section className="stack-sm">
              <h3 className="nx-overline">{t('live.country')}</h3>
              <OptionList label={t('live.country')} value={country}
                options={[{ value: '', label: `🌐  ${t('live.allCountries')}` }, ...countries.map((c) => ({
                  value: c.value, label: `${countryFlagEmoji(c.value) || '🏳️'}  ${regionName(c.value, locale, countryName(c.value))}`, detail: formatNumber(c.count, locale),
                }))]}
                onChange={(v) => { setScope(null); setCountry(v); setSheet(null); }} />
            </section>
          )}
          <Button variant="secondary" block onClick={() => setSheet(null)}>{t('common.done')}</Button>
        </div>
      </Sheet>
      <Sheet open={sheet === 'groups'} title={t('live.providerGroups')} closeLabel={t('common.close')} onClose={() => setSheet('filter')}>
        <OptionList label={t('live.providerGroups')} value={!scope && filter.kind === 'group' ? filter.value : ''}
          options={groups.map((g) => ({ value: g.value, label: g.value, detail: formatNumber(g.count, locale) }))}
          onChange={(v) => pick({ kind: 'group', value: v })} />
      </Sheet>
      <div className="nx-toast" aria-live="polite" aria-atomic="true">{favNote}</div>
    </div>
  );
}

/** Loading: the grid's shape (ruler, channel column, cards) in skeleton blocks, never a fake programme. */
function GuideSkeleton({ tv, label }: { tv: boolean; label: string }) {
  const rows = tv ? 5 : 9;
  return (
    <div className="guide-skeleton" role="status" aria-label={label}>
      <div className="guide-skeleton__ruler">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="guide-skeleton__mark" />)}</div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="guide-skeleton__row">
          <div className="guide-skeleton__chan"><Skeleton className="guide-skeleton__logo" /><Skeleton className="guide-skeleton__name" /></div>
          {[34, 22, 28, 16].map((w, i) => <Skeleton key={i} className="guide-skeleton__cell" width={`${(w + ((r * 7 + i * 5) % 9)) * (tv ? 1 : 1.6)}%`} />)}
        </div>
      ))}
    </div>
  );
}
