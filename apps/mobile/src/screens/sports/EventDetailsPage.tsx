import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigationType } from 'react-router-dom';
import { catchupAvailability, catchupUrl, findReminder, type EpgIndex, type Programme } from '@nexus/core';
import { Badge, Button, Icon, ProgressBar, Rail, SectionHeader, Sheet } from '@nexus/ui';
import { useT } from '../../i18n';
import { remoteLikely, reveal } from '../../layout/remoteNavigation';
import { library, useLibrary } from '../../state/library';
import { useReminders } from '../../state/reminders';
import { LiveRow, type RowActions } from '../live/LiveRow';
import { ReminderControl } from '../live/ProgrammeDetails';
import { Selection, type LiveChannel } from '../live/liveModel';
import { competitionKey, eventProgress, eventStatus, qualityOf, startOfDay, type SportsEvent } from './sportsModel';
import { EventArt, EventCard, SideBadge, StatusChip, eventChannels, useEventText, type CardActions } from './SportsParts';
import { FollowButtons } from './SportsSheets';
import { runtime } from '../vodModel';
import '../live/live.css';

/**
 * The "Onde ver" row that started playback (memory only): Back from the player lands on that row, as Back does on the
 * Live, Guide and Series rows, instead of the page's first action.
 */
let whereReturn: { eventId: string; channelKey: string; scrollTop: number } | null = null;

/**
 * An event's page (`/sports?event=<id>`, Module 6), a full page like the Movies / Series details: the artwork (the
 * guide's image, else our sport photograph) under the gradients; the competition, the sides with their badges (a free
 * crest for football / basketball when Commons has one), day, time, duration, DIRETO / when, replay or live flags, the
 * guide's description and its own title in small print when the hub reads it differently; then the actions (Ver agora on
 * air, Lembrar-me for what is still to come, Ver (arquivo) when the engine can replay it, exactly as the TV guide does),
 * the follow toggles, "Onde ver" (every channel carrying it, as Live's rows: OK plays) and the rails "Mais de
 * <competição>" / "Também hoje". Nothing here is a score, a standing or a result: the guide has none.
 */
export function EventDetailsPage({ event, events, now, channels, epg, guideLoading, followedIds, tv, onClose, onOpen, onOptions, onWatch, onArchive, onChannelOptions, onGuide, onNote }: {
  event: SportsEvent; events: readonly SportsEvent[]; now: number; channels: ReadonlyMap<string, LiveChannel>; epg?: EpgIndex; guideLoading: boolean;
  followedIds: ReadonlySet<string>;
  /** TV / wide landscape layout (Live's TV rows in "Onde ver"). */
  tv: boolean;
  onClose: () => void; onOpen: (e: SportsEvent) => void; onOptions: (e: SportsEvent) => void;
  onWatch: (e: SportsEvent, c: LiveChannel) => void; onArchive: (c: LiveChannel, p: Programme) => void;
  onChannelOptions: (c: LiveChannel) => void; onGuide: (c: LiveChannel) => void; onNote: (text: string) => void;
}) {
  const t = useT();
  const text = useEventText();
  const lib = useLibrary();
  const reminders = useReminders();
  const rootRef = useRef<HTMLElement>(null);
  const [remind, setRemind] = useState(false);
  const [crest, setCrest] = useState(false);
  const list = useMemo(() => eventChannels(event, channels), [event, channels]);
  const s = eventStatus(event, now);
  const first = list[0];
  const airingOf = (c: LiveChannel) => event.airings.find((a) => a.channelKey === c.key)?.programme;
  const firstAiring = first ? airingOf(first) : undefined;
  const reminder = first && firstAiring ? findReminder(reminders, first.key, firstAiring.start) : undefined;
  // Replay: the first channel whose provider archive covers the event and for which the engine can build the address.
  const archive = s !== 'upcoming' ? list.map((c) => ({ c, p: airingOf(c) })).find(({ c, p }) => !!p && catchupAvailability(c, p, now).status === 'available' && !!catchupUrl(c, p, now)) : undefined;
  const favourites = useMemo(() => new Set(lib.favoriteChannels), [lib.favoriteChannels]);
  const [selection] = useState(() => new Selection<LiveChannel>());
  const rowActions = useMemo<RowActions>(() => ({
    activate: (c) => {
      whereReturn = { eventId: event.id, channelKey: c.key, scrollTop: document.getElementById('main')?.scrollTop ?? 0 };
      onWatch(event, c);
    },
    focus: (c) => selection.set(c), options: onChannelOptions,
    toggleFavourite: (c) => library.toggleFavoriteChannel(c.key), guide: onGuide,
  }), [event, onWatch, onChannelOptions, onGuide, selection]);
  const cardActions = useMemo<CardActions>(() => ({ open: onOpen, options: onOptions }), [onOpen, onOptions]);

  const compKey = event.competition ? competitionKey(event.competition) : '';
  const more = useMemo(() => (compKey ? events.filter((e) => e.id !== event.id && e.stop > now && e.competition && competitionKey(e.competition) === compKey).slice(0, 16) : []), [events, event.id, compKey, now]);
  const today = useMemo(() => {
    const day = startOfDay(event.start);
    const skip = new Set(more.map((e) => e.id));
    return events.filter((e) => e.id !== event.id && !skip.has(e.id) && e.stop > now && startOfDay(e.start) === day).slice(0, 16);
  }, [events, event.id, event.start, more, now]);

  // Opening: the top of the page, its first action focused (remote). Back from the player started on an "Onde ver"
  // row: that row again, where it was.
  const navType = useNavigationType();
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    const back = navType === 'POP' && whereReturn?.eventId === event.id ? whereReturn : null;
    whereReturn = null;
    const rows = back ? [...(rootRef.current?.querySelectorAll<HTMLElement>('.sports-where__row') ?? [])] : [];
    const row = rows.find((r) => r.dataset.channelKey === back?.channelKey)?.querySelector<HTMLElement>('.nx-channel__main');
    if (main) main.scrollTop = row ? back!.scrollTop : 0;
    if (row && main) { row.focus({ preventScroll: true }); reveal(main, row); return; }
    rootRef.current?.querySelector<HTMLElement>('[data-nav-primary]')?.focus({ preventScroll: true });
  }, [event.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const duration = Math.round((event.stop - event.start) / 60_000);
  const until = Math.max(0, Math.ceil((event.start - now) / 60_000));
  const kind = event.sport === 'formula1' ? t('sports.formula1') : event.sport === 'ufc' ? 'UFC' : t(`sports.discipline.${event.discipline}` as 'sports.discipline.other');
  const overline = [kind, event.competition && event.competition !== kind ? event.competition : '', event.international ? t('sports.sport.international') : ''].filter(Boolean);
  const athletes = event.sport === 'ufc' || event.discipline === 'combat' || event.discipline === 'tennis';
  const rawDiffers = event.rawTitle.trim() !== event.title.trim();
  const reminderProgramme = firstAiring;

  return (
    <article ref={rootRef} className={`sports-page is-${s}`} aria-labelledby="sports-page-title" data-nav-snap=""
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <div className="sports-page__art" aria-hidden="true"><EventArt event={event} /></div>
      <div className="sports-page__scrim" aria-hidden="true" />
      <div className="sports-page__top" data-nav-snap="">
        {!remoteLikely() && <button type="button" className="sports-page__back" onClick={onClose} aria-label={t('detail.back')}><Icon name="back" size={20} /></button>}
        <p className="sports-page__overline">{overline.join(' · ')}</p>
        {event.participants.length === 2 ? (
          <h1 id="sports-page-title" className="sports-page__title sports-page__title--duel">
            <span className="sports-page__side"><SideBadge name={event.participants[0]!} kind={athletes ? 'athlete' : 'team'} sport={event.sport} className="sports-page__badge" onCrest={() => setCrest(true)} /><span className="sports-page__name">{event.participants[0]}</span></span>
            <span className="sports-page__second">
              <span className="sports-page__vs">{event.separator === '@' ? '@' : 'vs'}</span>
              <span className="sports-page__side"><SideBadge name={event.participants[1]!} kind={athletes ? 'athlete' : 'team'} sport={event.sport} className="sports-page__badge" onCrest={() => setCrest(true)} /><span className="sports-page__name">{event.participants[1]}</span></span>
            </span>
          </h1>
        ) : (
          <h1 id="sports-page-title" className="sports-page__title">
            <span className="sports-page__side"><SideBadge name={event.competition ?? event.title} kind="competition" sport={event.sport} className="sports-page__badge" onCrest={() => setCrest(true)} /><span className="sports-page__name">{event.title}</span></span>
          </h1>
        )}
        <p className="sports-page__meta">
          {s === 'upcoming' && !event.replay ? (until < 24 * 60 && <span className="sports-chip">{until < 60 ? t('guide.startsIn', { count: Math.max(1, until) }) : t('guide.startsInTime', { time: runtime(until * 60, t) })}</span>)
            : <StatusChip event={event} now={now} />}
          <span className="sports-page__fact">{t('live.timeRange', { day: text.dayName(event.start, now), start: text.time(event.start), end: text.time(event.stop) })}</span>
          <span className="sports-page__fact">{t('live.durationMin', { count: duration })}</span>
          {event.phase && event.participants.length === 2 && <span className="sports-page__fact">{event.phase}</span>}
          {event.liveFlag && !event.replay && s !== 'finished' && <Badge tone="neutral">{t('sports.liveBroadcast')}</Badge>}
        </p>
        {s === 'live' && !event.replay && <ProgressBar value={eventProgress(event, now)} tone="live" className="sports-page__progress" label={t('common.progress')} />}
        <div className="sports-page__actions" data-nav-scroll-top="">
          {s === 'live' && first && <Button size="lg" icon="play" data-nav-primary="" onClick={() => onWatch(event, first)}>{t('live.watchNowShort')}</Button>}
          {s === 'live' && archive && <Button size="lg" variant="secondary" icon="rewind" onClick={() => onArchive(archive.c, archive.p!)}>{t('live.watchArchive')}</Button>}
          {s === 'upcoming' && first && (
            <Button size="lg" icon="bell" data-nav-primary="" aria-pressed={!!reminder} onClick={() => setRemind(true)}>{reminder ? t('sports.reminderOn') : t('reminders.remindMe')}</Button>
          )}
          {s === 'finished' && archive && <Button size="lg" icon="rewind" data-nav-primary="" onClick={() => onArchive(archive.c, archive.p!)}>{t('guide.watchArchive')}</Button>}
          {s !== 'live' && first && (
            <Button size="lg" variant={s === 'finished' && !archive ? 'primary' : 'secondary'} icon="play" data-nav-primary={s === 'finished' && !archive ? '' : undefined}
              onClick={() => onWatch(event, first)}>{t('guide.watchChannelNow')}</Button>
          )}
        </div>
        {s === 'finished' && !archive && (
          <p className="sports-page__note" role="note">{t('guide.notReplayable')} · {t('live.noArchive')}</p>
        )}
        <div className="sports-page__follow" data-nav-section="">
          <h2 className="sports-page__label">{t('sports.followTitle')}</h2>
          <FollowButtons event={event} onNote={onNote} />
        </div>
        <section className="sports-page__about" aria-label={t('sports.about')}>
          <h2 className="sports-page__label">{t('sports.about')}</h2>
          <p className={event.description ? 'sports-page__synopsis' : 'sports-page__note'}>{event.description ?? t('sports.noDescription')}</p>
          {rawDiffers && <p className="sports-page__raw">{t('sports.guideTitle', { title: event.rawTitle })}</p>}
          {crest && <p className="sports-page__raw">{t('sports.crestsCredit')}</p>}
        </section>
      </div>

      <section className="sports-page__section sports-where" data-nav-section="" aria-label={t('sports.whereToWatch')}>
        <SectionHeader title={t('sports.whereToWatch')} overline={t('sports.channels', { count: list.length })} />
        <p className="sports-where__hint">{t('sports.whereToWatchHint')}</p>
        <div className="sports-where__rows" role="list" aria-label={t('sports.whereToWatch')}>
          {list.map((c) => {
            const p = airingOf(c);
            const q = qualityOf(c.name);
            return (
              <div role="listitem" key={c.key} className="sports-where__row" data-channel-key={c.key}>
                <LiveRow channel={c} epg={epg} now={now} variant={tv ? 'tv' : 'card'} favorite={favourites.has(c.key)} recent={false}
                  unavailable={false} locked={false} tag={[q, p && p.start !== event.start ? text.time(p.start) : ''].filter(Boolean).join(' · ') || undefined}
                  guideLoading={guideLoading} primary={false} selection={selection} actions={rowActions} />
              </div>
            );
          })}
        </div>
      </section>

      {more.length > 0 && (
        <section className="sports-page__section vod-rail sports-rail" data-nav-section="" aria-label={t('sports.rail.moreOf', { name: event.competition ?? '' })}>
          <SectionHeader title={t('sports.rail.moreOf', { name: event.competition ?? '' })} />
          <Rail label={t('sports.rail.moreOf', { name: event.competition ?? '' })}>
            {more.map((e) => <EventCard key={e.id} event={e} now={now} channels={eventChannels(e, channels)} followed={followedIds.has(e.id)} restoreKey={`more:${e.id}`} actions={cardActions} />)}
          </Rail>
        </section>
      )}
      {today.length > 0 && (
        <section className="sports-page__section vod-rail sports-rail" data-nav-section="" aria-label={t('sports.rail.alsoToday')}>
          <SectionHeader title={t('sports.rail.alsoToday')} />
          <Rail label={t('sports.rail.alsoToday')}>
            {today.map((e) => <EventCard key={e.id} event={e} now={now} channels={eventChannels(e, channels)} followed={followedIds.has(e.id)} restoreKey={`today:${e.id}`} actions={cardActions} />)}
          </Rail>
        </section>
      )}

      <Sheet open={remind} title={event.title} closeLabel={t('common.close')} onClose={() => setRemind(false)}>
        {remind && first && reminderProgramme && (
          <div className="sports-remind">
            <p className="nx-caption nx-muted">{first.name} · {text.startLabel(reminderProgramme.start, now)}</p>
            <ReminderControl programme={reminderProgramme} channel={first} now={now} autoFocus />
            <Button variant="ghost" onClick={() => setRemind(false)}>{t('common.close')}</Button>
          </div>
        )}
      </Sheet>
    </article>
  );
}
