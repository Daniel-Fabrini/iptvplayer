import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, ChannelLogo, Icon, StateView } from '@nexus/ui';
import { formatDate, useLocale, useT } from '../../i18n';
import { VirtualList } from '../../layout/VirtualList';
import { longPress, remoteRowKeys } from '../live/LiveRow';
import type { LiveChannel } from '../live/liveModel';
import { nowIndex, officialChip, officialScore, shownStatus, type CalendarDay, type ShownStatus, type SportsEvent } from './sportsModel';
import { OfficialChipView, useEventChannels, useEventText, type CardActions } from './SportsParts';

/** The calendar's state filter (device test: "filtros de encerrado, reprise, ao vivo…"): live includes "on air". */
export type StateFilter = 'all' | 'live' | 'upcoming' | 'replay' | 'finished';
export const STATE_FILTERS: readonly StateFilter[] = ['all', 'live', 'upcoming', 'replay', 'finished'];
export function stateOf(s: ShownStatus): Exclude<StateFilter, 'all'> {
  return s === 'onair' ? 'live' : s;
}
/** The events of one state (all: every event). */
export function byState<E extends Pick<SportsEvent, 'start' | 'stop' | 'liveFlag' | 'replay' | 'official'>>(events: readonly E[], filter: StateFilter, now: number): E[] {
  return filter === 'all' ? [...events] : events.filter((e) => stateOf(shownStatus(e, now)) === filter);
}

/**
 * "Calendário" of the Sports hub (Module 6, `/sports?view=calendar`): day chips (Hoje, Amanhã, weekdays, as far as
 * the guide goes; past days only with catch-up), "Agora" and "Só favoritos" (the sport chips live in the hub's toolbar),
 * then the day's events as a windowed agenda (only the rows near the viewport are drawn: long days stay smooth). Each row:
 * the time (once per time slot), status, competition, the sides, the channels' logos. OK opens the event's page; holding
 * OK / Menu opens its options. Today opens on the first event live or still to come.
 */
export function SportsCalendar({ days, day, onDay, events: all, now, channels, followedIds, favouritesOnly, onFavouritesOnly, actions, tv }: {
  days: readonly CalendarDay[]; day: number; onDay: (start: number) => void;
  events: readonly SportsEvent[]; now: number; channels: ReadonlyMap<string, LiveChannel>;
  followedIds: ReadonlySet<string>; favouritesOnly: boolean; onFavouritesOnly: (on: boolean) => void; actions: CardActions; tv: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const counts = useMemo(() => {
    const m = new Map<StateFilter, number>([['all', all.length]]);
    for (const e of all) { const k = stateOf(shownStatus(e, now)); m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  }, [all, now]);
  // A state with nothing left (a live game ended) falls back to every event.
  const activeState = stateFilter !== 'all' && !counts.get(stateFilter) ? 'all' : stateFilter;
  const events = useMemo(() => byState(all, activeState, now), [all, activeState, now]);
  const channelsOf = useEventChannels(channels);
  const text = useEventText();
  const listRef = useRef<HTMLDivElement>(null);
  const current = days.find((d) => d.start === day) ?? days.find((d) => d.offset === 0)!;
  const isToday = current.offset === 0;
  const rowHeight = tv ? Math.round(64 * Math.min(2.4, Math.max(0.8, Math.min(window.innerWidth / 960, window.innerHeight / 540)))) : 76;

  /** Scrolls the agenda so row `i` is near the top, then focuses it (remote) once it is drawn. */
  const jumpTo = useCallback((i: number, focus: boolean) => {
    const box = listRef.current;
    const scroller = box?.closest<HTMLElement>('.sports-calendar__scroll') ?? document.getElementById('main');
    const list = box?.querySelector<HTMLElement>('.vlist');
    if (!scroller || !list) return;
    const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const want = tv ? top + i * rowHeight - rowHeight * 0.25 : top + i * rowHeight - scroller.clientHeight * 0.35;
    // Phones: the page scrolls; the first rows keep the day chips and tools in view.
    scroller.scrollTop = tv ? Math.max(0, want) : want <= top ? 0 : want;
    if (!focus) return;
    let tries = 0;
    const tick = () => {
      const row = list.querySelector<HTMLElement>(`[aria-posinset="${i + 1}"] .sports-row`);
      if (row) { row.focus({ preventScroll: true }); return; }
      if (++tries < 8) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [rowHeight, tv]);

  // A new day starts at its top; today at "now".
  const start = isToday ? nowIndex(events, now) : 0;
  const lastDay = useRef<number | null>(null);
  // The viewer stays on the day chips meanwhile; Down enters the list on the first row shown.
  useLayoutEffect(() => {
    if (lastDay.current === current.start) return;
    lastDay.current = current.start;
    jumpTo(start, false);
  }, [current.start, start, jumpTo]);
  // The list changed under the same day (filter, favourites only): back to its start / to now.
  const listKey = `${events.length}:${events[0]?.id ?? ''}`;
  useEffect(() => { if (lastDay.current === current.start) jumpTo(start, false); }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (ms: number) => text.dayName(ms, now);
  return (
    <div className="sports-calendar" ref={listRef}>
      <div className="sports-calendar__tools" role="group" aria-label={t('sports.calendar')}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' || e.defaultPrevented || !events.length) return;
          e.preventDefault();
          const list = listRef.current?.querySelector<HTMLElement>('.vlist');
          const rows = [...(list?.querySelectorAll<HTMLElement>('.sports-row') ?? [])];
          const scroller = listRef.current?.querySelector<HTMLElement>('.sports-calendar__scroll') ?? document.getElementById('main');
          const box = scroller?.getBoundingClientRect();
          const first = rows.find((r) => { const b = r.getBoundingClientRect(); return !box || (b.top >= box.top - 2 && b.bottom <= box.bottom + 2); }) ?? rows[0];
          first?.focus({ preventScroll: false });
        }}>
        <div className="sports-days" role="group" aria-label={t('sports.days')}>
          {days.map((d) => (
            <button key={d.start} type="button" className={`sports-day${d.start === current.start ? ' is-active' : ''}`} aria-pressed={d.start === current.start}
              aria-label={t('guide.dayChip', { label: label(d.start), date: formatDate(d.start, locale, { weekday: 'long', day: 'numeric', month: 'long' }) })}
              onClick={() => onDay(d.start)}>
              <span>{label(d.start)}</span>
              {d.count > 0 && <span className="sports-day__count" aria-hidden="true">{d.count}</span>}
            </button>
          ))}
        </div>
        <div className="sports-days sports-states" role="group" aria-label={t('sports.stateFilter.label')}>
          {STATE_FILTERS.filter((f) => f === 'all' || (counts.get(f) ?? 0) > 0).map((f) => (
            <button key={f} type="button" className={`sports-day sports-state is-${f}${f === activeState ? ' is-active' : ''}`} aria-pressed={f === activeState}
              onClick={() => setStateFilter(f)}>
              <span>{t(`sports.stateFilter.${f}`)}</span>
              {f !== 'all' && <span className="sports-day__count" aria-hidden="true">{counts.get(f)}</span>}
            </button>
          ))}
        </div>
        <span className="sports-calendar__spacer" />
        {isToday && events.length > 0 && (
          <button type="button" className="sports-tool sports-tool--now" onClick={() => jumpTo(nowIndex(events, now), true)}>
            <Icon name="clock" size={17} /><span>{t('live.guideNow')}</span>
          </button>
        )}
        <button type="button" className={`sports-tool sports-tool--favs${favouritesOnly ? ' is-active' : ''}`} aria-pressed={favouritesOnly} onClick={() => onFavouritesOnly(!favouritesOnly)}>
          <Icon name="star" size={17} filled={favouritesOnly} /><span>{t('sports.onlyFavourites')}</span>
        </button>
      </div>
      <div className="sports-calendar__scroll">
        {events.length === 0 ? (
          <div className="sports-calendar__empty">
            <StateView kind="empty" icon={favouritesOnly ? 'star' : 'sports'} title={favouritesOnly ? t('sports.noFollowsTitle') : t('sports.dayEmptyTitle')}
              message={favouritesOnly && !followedIds.size ? t('sports.noFollowsText') : t('sports.dayEmptyText')}
              action={favouritesOnly ? <Button variant="secondary" icon="star" onClick={() => onFavouritesOnly(false)}>{t('sports.showAll')}</Button> : undefined} />
          </div>
        ) : (
          <VirtualList items={events} rowHeight={rowHeight} overscan={6} label={t('sports.agenda', { day: formatDate(current.start, locale, { weekday: 'long', day: 'numeric', month: 'long' }) })}
            getKey={(e) => e.id}
            render={(e, i) => <AgendaRow event={e} prev={events[i - 1]} now={now} channels={channelsOf(e)} followed={followedIds.has(e.id)} primary={i === start} maxLogos={tv ? 3 : 1} actions={actions} />} />
        )}
      </div>
    </div>
  );
}

/** One compact agenda row: time (only when it differs from the row above), status, competition and sides, channels. */
const AgendaRow = memo(function AgendaRow({ event: e, prev, now, channels, followed, primary, maxLogos, actions }: {
  event: SportsEvent; prev?: SportsEvent; now: number; channels: readonly LiveChannel[]; followed: boolean; primary: boolean; maxLogos: number; actions: CardActions;
}) {
  const t = useT();
  const text = useEventText();
  const s = shownStatus(e, now);
  const open = useCallback(() => actions.options(e), [actions, e]);
  const handlers = useMemo(() => ({ ...longPress(open), ...remoteRowKeys(open, 'sports-row') }), [open]);
  const sameSlot = !!prev && text.time(prev.start) === text.time(e.start);
  // Red "live" only when the guide marks it live; on now without that mark: the neutral "on air".
  const chip = officialChip(e, now);
  const score = officialScore(e, now);
  const status = chip ? <OfficialChipView chip={chip} />
    : s === 'replay' ? <span className="sports-chip is-replay">{text.replayLabel(e)}</span>
    : s === 'live' ? <Badge tone="live">{t('home.live')}</Badge>
      : s === 'onair' ? <span className="sports-chip is-onair">{t('sports.status.onAir')}</span>
        : s === 'finished' ? <span className="sports-chip is-finished">{t('sports.status.finished')}</span> : null;
  const label = t('sports.cardLabel', { title: e.title, competition: text.overline(e), when: text.when(e, now), channels: channels.map((c) => c.name).join(', ') });
  return (
    <div className={`sports-row-wrap is-${s}`} {...handlers}>
      <button type="button" className={`sports-row is-${s}${e.replay ? ' is-replay' : ''}`} data-restore-key={`agenda:${e.id}`} data-nav-primary={primary ? '' : undefined} onClick={() => actions.open(e)} aria-label={followed ? `${label}, ${t('sports.followed')}` : label}>
        <span className={`sports-row__time${sameSlot ? ' is-same' : ''}`} aria-hidden="true">{text.time(e.start)}</span>
        <span className="sports-row__status" aria-hidden="true">{status}</span>
        <span className="sports-row__main">
          <span className="sports-row__comp">{status && <span className="sports-row__inline-status" aria-hidden="true">{status}</span>}<span>{text.overline(e)}{e.phase && e.participants.length === 2 ? ` · ${e.phase}` : ''}</span></span>
          <span className="sports-row__title">{score && e.participants.length === 2 ? <>{e.participants[0]} <span className="sports-row__score">{score}</span> {e.participants[1]}</> : e.title}</span>
        </span>
        {followed && <Icon name="star" size={15} filled className="sports-row__fav" />}
        <span className="sports-row__logos" aria-hidden="true">
          {channels.slice(0, maxLogos).map((c) => <ChannelLogo key={c.key} name={c.name} src={c.logo} size={30} />)}
          {channels.length > maxLogos && <span className="sports-logos__more">+{channels.length - maxLogos}</span>}
        </span>
      </button>
    </div>
  );
});
