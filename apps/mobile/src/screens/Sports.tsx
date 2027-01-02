import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { type Programme } from '@nexus/core';
import { Badge, Button, ChannelLogo, Icon, PosterCard, Rail, SectionHeader, Sheet, Skeleton, StateView } from '@nexus/ui';
import { useEpg } from '../data/DataContext';
import { useMinuteClock } from '../layout/AppHeader';
import { DemoBadge } from '../layout/common';
import { reveal } from '../layout/remoteNavigation';
import { useT, type MessageKey } from '../i18n';
import { library, useLibrary } from '../state/library';
import { setPlaybackList } from '../state/liveContext';
import { followIndex, useSportsFollows } from '../state/sportsFollows';
import { useSources } from '../sources/useSources';
import { accountLine, accountView } from '../sources/text';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { guidePath } from './guide/guideScope';
import type { LiveChannel } from './live/liveModel';
import { useSportsData } from './sports/sportsData';
import {
  PAST_WINDOW, calendarDays, dominantLeague, eventsOnDay, featuredEvents, heroEvent, isFollowedEvent, matchesFilter, officialChip, oneCardPerEvent, recentlyFinished, sectionOf, sectionOrder,
  startOfDay, upcomingOf,
  type SportFilter, type SportsEvent,
} from './sports/sportsModel';
import { rememberOpener, restoreSelector, sportsView, takeOpener } from './sports/sportsView';
import { EventCard, useEventChannels, useEventText, type CardActions } from './sports/SportsParts';
import { SportsHero } from './sports/SportsHero';
import { SportsCalendar } from './sports/SportsCalendar';
import { EventDetailsPage } from './sports/EventDetailsPage';
import { EventSheet, ManageFollowsSheet } from './sports/SportsSheets';
import { CompetitionPage } from './sports/CompetitionPage';
import { CompetitionsRail, FdAttribution } from './sports/SportsOfficial';
import { useFootballData, useFootballDataRefresh } from '../data/footballData';
import { useListingsRefresh } from '../data/listings';
import { ListingsCredit, listingSourcesOf } from './sports/SportsListingsCredit';
import { ReminderControl } from './live/ProgrammeDetails';
import './vod.css';
import './home/home.css';
import './guide/guide.css';
import './sports/sports.css';

/** TV / wide landscape screens (as Live TV and the guide). */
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
const unitFor = (w: number, h: number) => Math.min(2.4, Math.max(0.8, Math.min(w / 960, h / 540)));
const RAIL = 20;
/** The sport chips, in this order (each only when the guide has events of it). */
const isDemoChannel = (c: LiveChannel) => !c.sourceId || c.sourceId === DEMO_SOURCE_ID;

/**
 * Sports ("Desporto", Module 6; header tab). Everything comes from the list's own guide and channels: no external
 * sports service, no scores, no standings. Views (`?view=`): Destaques (default: the hero, "Em destaque", "Os meus
 * favoritos", one rail per sport — Futebol, Basquetebol, Voleibol, Ténis, Fórmula 1, MMA (sport key `ufc`), Competições internacionais,
 * Outros desportos —,
 * "Terminados recentemente" (time only) and "Canais de desporto") and Calendário (day chips and the day's agenda).
 * An event opens its page (`?event=<id>`; Back closes it and focus returns to what opened it). Toolbar: the view
 * switch, the sport chips (only sports that have events) and "Gerir favoritos". Adult / PIN-locked channels never
 * appear (Live's parental rules). "Últimos resultados" is not shown: the guide carries no results (see the report).
 * In a build with the football-data.org key, matched football games also show their official kick-off, state and score,
 * a "Competições" row opens each covered competition's page (table, top scorers, games), and the attribution is shown.
 */
export function Sports() {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const sports = useSportsData(true);
  const epg = useEpg();
  const follows = useSportsFollows();
  const lib = useLibrary();
  const now = useMinuteClock();
  const { sources } = useSources();
  const tv = useMatch(SPLIT_QUERY);
  const [unit, setUnit] = useState(() => (typeof window === 'undefined' ? 1 : unitFor(window.innerWidth || 960, window.innerHeight || 540)));
  useEffect(() => {
    const update = () => setUnit(unitFor(window.innerWidth || 960, window.innerHeight || 540));
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const text = useEventText();

  const remembered = sportsView.get();
  const [filter, setFilterState] = useState<SportFilter>(remembered.filter);
  const [favouritesOnly, setFavouritesOnly] = useState(remembered.favouritesOnly);
  const [day, setDay] = useState(remembered.day);
  useEffect(() => { sportsView.set({ filter, favouritesOnly, day }); }, [filter, favouritesOnly, day]);
  const [sheet, setSheet] = useState<{ event: SportsEvent; followOnly: boolean } | null>(null);
  const [remindFor, setRemindFor] = useState<SportsEvent | null>(null);
  const [manage, setManage] = useState(false);
  const [channelFor, setChannelFor] = useState<LiveChannel | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(''), 2400); return () => clearTimeout(id); }, [note]);

  const data = sports.data;
  const events = useMemo(() => data?.events ?? [], [data]);
  const channels = useMemo(() => data?.channels ?? new Map<string, LiveChannel>(), [data]);
  // Each channel once (quality versions collapsed, as Live TV lists them).
  const channelsOf = useEventChannels(channels);
  const index = useMemo(() => followIndex(follows), [follows]);
  const isFollowed = useCallback((e: SportsEvent) => isFollowedEvent(e, index), [index]);
  const followedIds = useMemo(() => new Set(events.filter(isFollowed).map((e) => e.id)), [events, isFollowed]);
  // The sport chips: only sections with events not long over, in the hub's order (sectionOrder), then international
  // competitions, then "other".
  const present = useMemo((): SportFilter[] => {
    const live = events.filter((e) => e.stop > now - PAST_WINDOW);
    const sections = sectionOrder(live);
    const head = sections.filter((s) => s !== 'other');
    return [...head, ...(live.some((e) => e.international) ? ['international' as const] : []), ...(sections.includes('other') ? ['other' as const] : [])];
  }, [events, now]);
  const activeFilter: SportFilter = filter === 'all' || present.includes(filter) ? filter : 'all';
  const filtered = useMemo(() => (activeFilter === 'all' ? events : events.filter((e) => matchesFilter(e, activeFilter))), [events, activeFilter]);
  // One card per event (its other airings are on its page).
  const cards = useMemo(() => oneCardPerEvent(filtered, now), [filtered, now]);
  const demo = useMemo(() => !!data && data.sportsChannels.concat([...channels.values()]).some(isDemoChannel), [data, channels]);

  const view = params.get('view') === 'calendar' ? 'calendar' : 'highlights';
  const eventId = params.get('event');
  const selected = eventId ? events.find((e) => e.id === eventId) : undefined;
  // Official football data (football-data.org; only in a build with the key): fixtures kept fresh while Sports is open —
  // every 2 min only while a matched game is on now — and each covered competition's page (`?competition=<code>`).
  const fd = useFootballData();
  const competition = fd.available ? params.get('competition') : null;
  const liveMatched = useMemo(() => events.some((e) => { const c = officialChip(e, now); return c === 'live' || c === 'halftime'; }), [events, now]);
  useFootballDataRefresh(true, { live: liveMatched, focused: true });
  // The TV listings' channels (Trivela, Onde Dá?): each page at most every 3 h while Sports is open (setting on).
  useListingsRefresh(true);

  // ---------------------------------------------------------------- highlights
  const hero = useMemo(() => heroEvent(cards, now, isFollowed), [cards, now, isFollowed]);
  const featured = useMemo(() => featuredEvents(cards, now, isFollowed, RAIL), [cards, now, isFollowed]);
  const favouriteEvents = useMemo(() => upcomingOf(cards, now, isFollowed, RAIL), [cards, now, isFollowed]);
  // One rail per section, in the chips' order (international competitions before "other sports"); a section most of
  // whose events are one league names it ("Futebol americano · NFL").
  const sportRails = useMemo(() => {
    const out: { id: string; filter: SportFilter; title: string; items: SportsEvent[] }[] = [];
    for (const s of present) {
      if (activeFilter !== 'all' && activeFilter !== s) continue;
      const items = upcomingOf(cards, now, s === 'international' ? (e) => e.international : (e) => sectionOf(e) === s, RAIL);
      if (!items.length) continue;
      const base = t(`sports.rail.${s}` as MessageKey);
      const league = s === 'international' || s === 'other' || s === 'football' ? undefined : dominantLeague(items);
      out.push({ id: s, filter: s, title: league && !base.includes(league) ? `${base} · ${league}` : base, items });
    }
    return out;
  }, [cards, now, activeFilter, t, present]);
  const finished = useMemo(() => recentlyFinished(cards, now, PAST_WINDOW, RAIL), [cards, now]);

  // ---------------------------------------------------------------- calendar
  const calendarPool = useMemo(() => (favouritesOnly ? filtered.filter(isFollowed) : filtered), [filtered, favouritesOnly, isFollowed]);
  const days = useMemo(() => calendarDays(filtered, now, data?.catchupDays ?? 0), [filtered, now, data?.catchupDays]);
  const dayStart = days.some((d) => d.start === day) ? day : startOfDay(now);
  const dayEvents = useMemo(() => oneCardPerEvent(eventsOnDay(calendarPool, dayStart, now), now), [calendarPool, dayStart, now]);
  // The listings whose channels the hub / the day shows (their attribution in the footer).
  const listedSources = useMemo(() => listingSourcesOf(events), [events]);
  const dayListedSources = useMemo(() => listingSourcesOf(dayEvents), [dayEvents]);

  // ---------------------------------------------------------------- actions
  const setFilter = (f: SportFilter) => setFilterState(f);
  const setView = (v: 'highlights' | 'calendar') => {
    const next = new URLSearchParams(params);
    if (v === 'calendar') next.set('view', 'calendar'); else next.delete('view');
    next.delete('event');
    setParams(next, { replace: true });
  };
  const seeAll = (f: SportFilter) => { setFilterState(f); setDay(startOfDay(now)); setView('calendar'); };
  const openEvent = useCallback((e: SportsEvent) => {
    const a = document.activeElement as HTMLElement | null;
    const key = a?.closest<HTMLElement>('[data-restore-key]')?.dataset.restoreKey;
    rememberOpener(key ? restoreSelector(key) : '', document.getElementById('main')?.scrollTop ?? 0);
    setSheet(null);
    const next = new URLSearchParams(params);
    next.delete('competition');
    next.set('event', e.id);
    setParams(next);
  }, [params, setParams]);
  const openRef = useRef(openEvent);
  openRef.current = openEvent;
  const cardActions = useMemo<CardActions>(() => ({ open: (e) => openRef.current(e), options: (e) => setSheet({ event: e, followOnly: false }) }), []);
  const openCompetition = useCallback((code: string) => {
    const a = document.activeElement as HTMLElement | null;
    const key = a?.closest<HTMLElement>('[data-restore-key]')?.dataset.restoreKey;
    if (!params.get('event')) rememberOpener(key ? restoreSelector(key) : '', document.getElementById('main')?.scrollTop ?? 0);
    setSheet(null);
    const next = new URLSearchParams(params);
    next.delete('event');
    next.set('competition', code);
    setParams(next);
  }, [params, setParams]);
  const closeEvent = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof idx === 'number' && idx > 0) { navigate(-1); return; }
    const next = new URLSearchParams(params); next.delete('event'); setParams(next, { replace: true });
  };
  const play = (c: LiveChannel, keys: readonly string[], label: string) => {
    setPlaybackList(keys.length > 1 ? { keys: [...keys], label } : null);
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };
  const watch = (e: SportsEvent, c?: LiveChannel) => {
    const list = channelsOf(e);
    const target = c ?? list[0];
    if (!target) return;
    setSheet(null);
    play(target, list.map((x) => x.key), e.title);
  };
  const archive = (c: LiveChannel, p: Programme) => navigate(`/player/catchup/${encodeURIComponent(c.key)}?start=${p.start}&stop=${p.stop}`);
  const openSportsLive = () => {
    try { localStorage.setItem('nexus.live.filter.v1', JSON.stringify({ kind: 'category', value: 'sports' })); } catch { /* the Live list opens on its own filter */ }
    navigate('/live');
  };

  // Back from an event's (or a competition's) page: the hub as it was, focus on what opened it.
  const pageId = eventId ?? competition;
  const lastEvent = useRef(pageId);
  useLayoutEffect(() => {
    const prev = lastEvent.current;
    lastEvent.current = pageId;
    if (!prev || pageId) return;
    const o = takeOpener();
    const main = document.getElementById('main');
    if (!o || !main) return;
    main.scrollTop = o.scrollTop;
    const marked = o.restore ? document.querySelector<HTMLElement>(`#main ${o.restore}`) : null;
    // The mark sits on a card's list item or on the control itself (agenda rows, hero buttons).
    const el = marked && (marked.matches('button, a[href]') ? marked : marked.querySelector<HTMLElement>('button, a[href]'));
    if (el) { el.focus({ preventScroll: true }); reveal(main, el); }
  }, [pageId]);

  // ---------------------------------------------------------------- states
  const ownSources = (sources ?? []).filter((s) => s.enabled && s.id !== DEMO_SOURCE_ID);
  const expired = ownSources.filter((s) => accountView(s)?.state === 'expired');
  const guideSource = ownSources.find((s) => s.epgStatus === 'error') ?? ownSources.find((s) => s.epgStatus === 'ok') ?? ownSources[0];
  const channelsLoading = sports.channelsStatus === 'loading' || sports.channelsStatus === 'idle';
  const noGuide = !epg.data && epg.status === 'error' || (!!epg.data && epg.data.size === 0 && epg.status !== 'loading');
  const loading = !data && !noGuide && (channelsLoading || epg.status === 'loading' || sports.status !== 'ready');
  const sheets = (
    <>
      <EventSheet event={sheet?.event ?? null} followOnly={sheet?.followOnly} now={now} channels={channels} onClose={() => setSheet(null)} onWatch={watch}
        onArchive={(c, p) => { setSheet(null); archive(c, p); }} onDetails={openEvent} onNote={setNote} onCompetition={fd.available ? openCompetition : undefined} />
      <ManageFollowsSheet open={manage} onClose={() => setManage(false)} onNote={setNote} />
      <Sheet open={!!remindFor} title={remindFor?.title ?? ''} closeLabel={t('common.close')} onClose={() => setRemindFor(null)}>
        {remindFor && (() => {
          const c = channelsOf(remindFor)[0];
          const p = c ? remindFor.airings.find((a) => a.channelKey === c.key)?.programme : undefined;
          return c && p ? (
            <div className="sports-remind">
              <p className="nx-caption nx-muted">{c.name} · {text.startLabel(p.start, now)}</p>
              <ReminderControl programme={p} channel={c} now={now} autoFocus />
              <Button variant="ghost" onClick={() => setRemindFor(null)}>{t('common.close')}</Button>
            </div>
          ) : null;
        })()}
      </Sheet>
      <Sheet open={!!channelFor} title={channelFor?.name ?? ''} closeLabel={t('common.close')} onClose={() => setChannelFor(null)}>
        {channelFor && (
          <>
            <div className="live-options__head"><ChannelLogo name={channelFor.name} src={channelFor.logo} size={48} /><div className="live-options__text"><p className="live-options__meta">{channelFor.group}</p></div></div>
            <div className="live-row-actions">
              <Button icon="play" data-autofocus="" onClick={() => { const c = channelFor; setChannelFor(null); play(c, [], c.name); }}>{t('live.watchNowShort')}</Button>
              <Button variant="secondary" icon="star" onClick={() => { library.toggleFavoriteChannel(channelFor.key); setNote(t(lib.favoriteChannels.includes(channelFor.key) ? 'fav.removed' : 'fav.added')); }}>
                {lib.favoriteChannels.includes(channelFor.key) ? t('live.removeFromFavourites') : t('live.addToFavourites')}
              </Button>
              {channelFor.epgId && <Button variant="secondary" icon="guide" onClick={() => { const c = channelFor; setChannelFor(null); navigate(guidePath(c.key, false)); }}>{t('guide.openInGuide')}</Button>}
            </div>
          </>
        )}
      </Sheet>
      <div className="nx-toast" aria-live="polite" aria-atomic="true">{note}</div>
    </>
  );
  const rootClass = `screen screen--sports sports${tv ? ' sports--tv' : ' sports--phone'}`;
  const rootStyle = tv ? { ['--u' as string]: `${unit}px` } : undefined;

  // ---------------------------------------------------------------- competition page (football-data.org)
  if (competition) {
    return (
      <div className={`${rootClass} is-detail is-competition`} style={rootStyle}>
        <CompetitionPage key={competition} code={competition} events={events} now={now} channelsOf={channelsOf} follows={index} tv={tv}
          onClose={closeEvent} onOpenEvent={openEvent} />
        {sheets}
      </div>
    );
  }

  // ---------------------------------------------------------------- event page
  if (eventId) {
    return (
      <div className={`${rootClass} is-detail`} style={rootStyle}>
        {selected ? (
          <EventDetailsPage key={selected.id} event={selected} events={events} now={now} channels={channels} epg={epg.data} guideLoading={epg.status === 'loading'} followedIds={followedIds} tv={tv}
            onClose={closeEvent} onOpen={openEvent} onOptions={(e) => setSheet({ event: e, followOnly: false })} onWatch={watch} onArchive={archive}
            onChannelOptions={setChannelFor} onGuide={(c) => navigate(guidePath(c.key, false))} onNote={setNote} onCompetition={fd.available ? openCompetition : undefined} />
        ) : loading || sports.status !== 'ready' ? (
          <div className="sports-page sports-page--loading" role="status" aria-label={t('sports.loading')} aria-busy="true">
            <div className="sports-page__top"><Skeleton height={14} width={120} /><Skeleton height={44} width="52%" /><Skeleton height={16} width="34%" />
              <div className="sports-page__actions"><Skeleton height={48} width={180} radius={999} /><Skeleton height={48} width={140} radius={999} /></div></div>
          </div>
        ) : (
          <div className="sports-gone">
            <StateView kind="empty" icon="sports" title={t('sports.eventGoneTitle')} message={t('sports.eventGoneText')}
              action={<Button icon="back" data-nav-primary="" onClick={() => { const next = new URLSearchParams(params); next.delete('event'); setParams(next, { replace: true }); }}>{t('sports.backToSports')}</Button>} />
          </div>
        )}
        {sheets}
      </div>
    );
  }

  // ---------------------------------------------------------------- hub
  // Many sports: the chips scroll sideways (TV: inside the toolbar); the one the remote reaches comes into view.
  const chipInView = (ev: FocusEvent<HTMLButtonElement>) => {
    const chip = ev.currentTarget;
    const row = chip.parentElement;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const left = chip.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft) row.scrollLeft = Math.max(0, left - 24);
    else if (left + chip.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + chip.offsetWidth - row.clientWidth + 24;
  };
  const chips = present.length > 0 && (
    <div className="sports-chips" role="group" aria-label={t('sports.filter')}>
      <button type="button" className={`sports-chip-btn${activeFilter === 'all' ? ' is-active' : ''}`} aria-pressed={activeFilter === 'all'} onClick={() => setFilter('all')} onFocus={chipInView}>{text.sportLabel('all')}</button>
      {present.map((f) => (
        <button key={f} type="button" className={`sports-chip-btn${activeFilter === f ? ' is-active' : ''}`} aria-pressed={activeFilter === f} onClick={() => setFilter(f)} onFocus={chipInView}>{text.sportLabel(f)}</button>
      ))}
    </div>
  );
  const toolbar = (
    <div className={`sports-toolbar${tv && present.length > 4 ? ' is-crowded' : ''}${tv && present.length > 6 ? ' is-packed' : ''}`} role="group" aria-label={t('sports.toolbar')} data-nav-scroll-top="">
      <div className="sports-switch" role="group" aria-label={t('sports.view')}>
        <button type="button" className={`sports-switch__item${view === 'highlights' ? ' is-active' : ''}`} aria-pressed={view === 'highlights'} onClick={() => setView('highlights')}>
          <Icon name="sparkle" size={17} /><span>{t('sports.viewHighlights')}</span>
        </button>
        <button type="button" className={`sports-switch__item${view === 'calendar' ? ' is-active' : ''}`} aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}>
          <Icon name="guide" size={17} /><span>{t('sports.viewCalendar')}</span>
        </button>
      </div>
      {tv && chips}
      <span className="sports-toolbar__spacer" />
      {demo && tv && <DemoBadge />}
      <button type="button" className="sports-tool sports-tool--manage" onClick={() => setManage(true)} aria-label={t('sports.manageFollows')}>
        <Icon name="star" size={17} filled={follows.items.length > 0} /><span className="sports-tool__text">{t('sports.manageFollows')}</span>
        {follows.items.length > 0 && <span className="sports-tool__count" aria-hidden="true">{follows.items.length}</span>}
      </button>
    </div>
  );
  const notes = expired.length > 0 && (
    <div className="guide-notes sports-notes">
      {expired.map((s) => (
        <p key={s.id} className="guide-note" role="status"><Icon name="alert" size={15} /><span>{s.name} · {accountLine(s, t)}</span>
          <button type="button" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}>{t('live.manageSources')}</button></p>
      ))}
    </div>
  );

  let body;
  if (sports.channelsStatus === 'error' && !sports.hasChannels) {
    body = <StateView kind="error" title={t('live.loadError')} />;
  } else if (!channelsLoading && !sports.hasChannels) {
    body = <StateView kind="empty" icon="sports" title={t('live.noChannels')} message={t('live.noChannelsHint')} action={<Button icon="plus" data-nav-primary="" onClick={() => navigate('/sources/new')}>{t('live.addSource')}</Button>} />;
  } else if (noGuide) {
    const failed = epg.status === 'error' || ownSources.some((s) => s.epgStatus === 'error');
    body = (
      <div className="guide-state sports-state" role={failed ? 'alert' : 'status'}>
        <span className="guide-state__icon" aria-hidden="true"><Icon name={failed ? 'alert' : 'guide'} size={34} /></span>
        <h2 className="guide-state__title">{t(failed ? 'guide.failedTitle' : 'guide.noSourceTitle')}</h2>
        <p className="guide-state__text">{t(failed ? 'guide.failedText' : 'guide.noSourceText')} {t('sports.noSportsText')}</p>
        <div className="guide-state__actions">
          {failed && <Button icon="refresh" data-nav-primary="" onClick={epg.retry}>{t('common.retry')}</Button>}
          <Button variant={failed ? 'secondary' : 'primary'} icon="server" data-nav-primary={failed ? undefined : ''} onClick={() => navigate(guideSource ? `/sources/${encodeURIComponent(guideSource.id)}` : '/sources')}>{t('live.manageSources')}</Button>
          {guideSource && <Button variant="secondary" icon="link" onClick={() => navigate(`/sources/${encodeURIComponent(guideSource.id)}/epg`)}>{t('detail.mapping')}</Button>}
        </div>
      </div>
    );
  } else if (loading || !data) {
    body = (
      <div className="sports-loading" role="status" aria-label={t('sports.loading')} aria-busy="true">
        <div className="home-hero home-hero--loading sports-hero sports-hero--loading"><Skeleton height="100%" radius={0} /></div>
        <p className="sports-loading__text">{t('sports.loading')}</p>
        <section className="vod-rail sports-rail" aria-hidden="true">
          <Rail label={t('sports.loading')}>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="sports-skeleton-card" />)}</Rail>
        </section>
      </div>
    );
  } else if (!events.length) {
    const hasSportsLive = data.sportsChannels.length > 0;
    body = (
      <>
        <div className="guide-state sports-state" role="status">
          <span className="guide-state__icon" aria-hidden="true"><Icon name="sports" size={34} /></span>
          <h2 className="guide-state__title">{t(hasSportsLive ? 'sports.noEventsTitle' : 'sports.noSportsTitle')}</h2>
          <p className="guide-state__text">{t(hasSportsLive ? 'sports.noEventsText' : 'sports.noSportsText')}</p>
          <div className="guide-state__actions">
            {hasSportsLive ? <Button icon="live" data-nav-primary="" onClick={openSportsLive}>{t('sports.openSportsLive')}</Button>
              : <Button variant="secondary" icon="server" data-nav-primary="" onClick={() => navigate(guideSource ? `/sources/${encodeURIComponent(guideSource.id)}` : '/sources')}>{t('live.manageSources')}</Button>}
          </div>
        </div>
        {hasSportsLive && <ChannelsRail channels={data.sportsChannels} now={now} onPlay={(c) => play(c, data.sportsChannels.map((x) => x.key), t('sports.rail.channels'))} />}
      </>
    );
  } else if (view === 'calendar') {
    body = (
      <>
        <SportsCalendar days={days} day={dayStart} onDay={setDay} events={dayEvents} now={now} channels={channels} followedIds={followedIds}
          favouritesOnly={favouritesOnly} onFavouritesOnly={setFavouritesOnly} actions={cardActions} tv={tv} />
        {fd.available && dayEvents.some((e) => e.official) && <FdAttribution className="sports-fd-credit--footer" />}
        <ListingsCredit sources={dayListedSources} className="sports-listings-credit--footer" />
      </>
    );
  } else if (!filtered.length) {
    body = <StateView kind="empty" icon="filter" title={t('sports.filterEmptyTitle')} message={t('sports.filterEmptyText')} action={<Button icon="sports" data-nav-primary="" onClick={() => setFilter('all')}>{t('sports.showAll')}</Button>} />;
  } else {
    const rail = (id: string, title: string, items: readonly SportsEvent[], more?: () => void, note?: string) => (
      <section key={id} className="vod-rail sports-rail" data-nav-section="" data-rail={id} aria-label={title}>
        <SectionHeader title={title} overline={note} action={more ? <Button variant="ghost" onClick={more}>{t('home.seeAll')}</Button> : undefined} />
        <Rail label={title}>
          {items.map((e) => <EventCard key={e.id} event={e} now={now} channels={channelsOf(e)} followed={followedIds.has(e.id)} restoreKey={`${id}:${e.id}`} actions={cardActions} />)}
        </Rail>
      </section>
    );
    body = (
      <>
        {hero ? (
          <div className="sports-hero-wrap">
            <SportsHero event={hero} now={now} channels={channelsOf(hero)} followed={isFollowed(hero)} demo={demo && channelsOf(hero).every(isDemoChannel)}
              onWatch={(e) => watch(e)} onRemind={setRemindFor} onDetails={openEvent} onFollow={(e) => setSheet({ event: e, followOnly: true })} />
          </div>
        ) : <div className="sports-hero-spacer" />}
        {!tv && chips}
        {notes}
        <div className="sports-rails" role="region" aria-label={t('sports.title')}>
          {featured.length > 0 && rail('featured', t('sports.rail.featured'), featured, () => seeAll(activeFilter))}
          {follows.items.length === 0 ? (
            <section className="sports-hint" data-nav-section="" aria-label={t('sports.rail.favourites')}>
              <SectionHeader title={t('sports.rail.favourites')} />
              <div className="sports-hint__box"><Icon name="star" size={20} /><p>{t('sports.favouritesHint')}</p>
                <Button variant="secondary" icon="star" onClick={() => setManage(true)}>{t('sports.manageFollows')}</Button></div>
            </section>
          ) : favouriteEvents.length > 0 ? rail('favourites', t('sports.rail.favourites'), favouriteEvents, () => { setFavouritesOnly(true); seeAll(activeFilter); })
            : (
              <section className="sports-hint" data-nav-section="" aria-label={t('sports.rail.favourites')}>
                <SectionHeader title={t('sports.rail.favourites')} />
                <div className="sports-hint__box"><Icon name="star" size={20} filled /><p>{t('sports.favouritesNone')}</p>
                  <Button variant="secondary" icon="star" onClick={() => setManage(true)}>{t('sports.manageFollows')}</Button></div>
              </section>
            )}
          {sportRails.map((r) => rail(r.id, r.title, r.items, () => seeAll(r.filter)))}
          {fd.available && (activeFilter === 'all' || activeFilter === 'football') && <CompetitionsRail onOpen={openCompetition} />}
          {finished.length > 0 && rail('finished', t('sports.rail.finished'), finished, undefined, finished.some((e) => e.official?.score) ? undefined : t('sports.rail.finishedNote'))}
          {data.sportsChannels.length > 0 && <ChannelsRail channels={data.sportsChannels} now={now} onPlay={(c) => play(c, data.sportsChannels.map((x) => x.key), t('sports.rail.channels'))} />}
          {fd.available && <FdAttribution className="sports-fd-credit--footer" />}
          <ListingsCredit sources={listedSources} className="sports-listings-credit--footer" />
        </div>
      </>
    );
  }

  const calendar = view === 'calendar' && !!data && events.length > 0;
  return (
    <div className={`${rootClass}${calendar ? ' is-calendar' : ' is-highlights'}${hero && view === 'highlights' ? ' has-hero' : ''}`} style={rootStyle}>
      <h1 className="nx-visually-hidden">{t('sports.title')}</h1>
      {toolbar}
      {calendar && !tv && chips}
      {calendar && notes}
      {body}
      {sheets}
    </div>
  );
}

/** "Canais de desporto": the sports channels with what is on now (Live's channel cards); OK plays. */
function ChannelsRail({ channels, now, onPlay }: { channels: readonly LiveChannel[]; now: number; onPlay: (c: LiveChannel) => void }) {
  const t = useT();
  const epg = useEpg();
  const shown = channels.slice(0, 24);
  return (
    <section className="vod-rail sports-rail sports-rail--channels" data-nav-section="" data-rail="channels" aria-label={t('sports.rail.channels')}>
      <SectionHeader title={t('sports.rail.channels')} />
      <Rail label={t('sports.rail.channels')}>
        {shown.map((c) => {
          const nn = epg.data ? epg.data.nowNext(c.epgId, now) : undefined;
          return (
            <div role="listitem" key={c.key} className="vod-rail-item" data-restore-key={`channels:${c.key}`}>
              <PosterCard id={c.key} shape="landscape" title={c.name} image={c.logo} logo meta={nn?.now?.title ?? (c.group || undefined)}
                progress={nn?.progress} progressTone="live" progressLabel={t('common.progress')} badge={nn?.now ? <Badge tone="live">{t('home.live')}</Badge> : undefined} onSelect={() => onPlay(c)} />
            </div>
          );
        })}
      </Rail>
    </section>
  );
}

