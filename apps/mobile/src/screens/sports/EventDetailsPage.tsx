import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigationType } from 'react-router-dom';
import { LISTING_SOURCES, findReminder, type EpgIndex, type Programme } from '@nexus/core';
import { Badge, Button, ChannelLogo, Icon, ProgressBar, Rail, SectionHeader, Sheet } from '@nexus/ui';
import { useT } from '../../i18n';
import { remoteLikely, reveal } from '../../layout/remoteNavigation';
import { library, useLibrary } from '../../state/library';
import { useReminders } from '../../state/reminders';
import { LiveRow, longPress, remoteRowKeys, type RowActions } from '../live/LiveRow';
import { ReminderControl } from '../live/ProgrammeDetails';
import { Selection, type LiveChannel } from '../live/liveModel';
import { competitionKey, crestSportOf, eventProgress, eventStatus, eventOccurrences, isMarkedLive, officialChip, officialScore, oneCardPerEvent, qualityOf, startOfDay, type SportsEvent } from './sportsModel';
import { EventArt, EventCard, SideBadge, StatusChip, airingOf as airingOfEvent, archiveAiring, archiveState, isBundledCrest, isFootballDataCrest, useEventChannels, sideLook, useEventText, type CardActions } from './SportsParts';
import { FdAttribution, OfficialPanel } from './SportsOfficial';
import { FollowButtons } from './SportsSheets';
import { ListingsCredit } from './SportsListingsCredit';
import { runtime } from '../vodModel';
import '../live/live.css';

/**
 * The "Onde ver" row that started playback (memory only): Back from the player lands on that row, as Back does on the
 * Live, Guide and Series rows, instead of the page's first action.
 */
let whereReturn: { eventId: string; channelKey: string; scrollTop: number } | null = null;

/**
 * "Onde ver" for an event that is not on air: the channel's OWN airing of it — never what the channel shows now. Its
 * time and its title in that channel's guide, and what OK does there: a finished event plays from that channel's
 * archive when the provider keeps one (the TV guide's catch-up path); without an archive the row says so and is not a
 * button (no misleading "watch now"); an event still to come sets a reminder on that channel. Hold OK / Menu: the
 * channel's options, as in Live.
 */
function AiringRow({ channel: c, programme: p, finished, now, tv, tag, reminderOn, onPlay, onRemind, onOptions }: {
  channel: LiveChannel; programme: Programme; finished: boolean; now: number; tv: boolean; tag?: string; reminderOn: boolean;
  onPlay: (c: LiveChannel, p: Programme) => void; onRemind: (c: LiveChannel) => void; onOptions: (c: LiveChannel) => void;
}) {
  const t = useT();
  const text = useEventText();
  const archive = finished ? archiveState(c, p, now) : undefined;
  const state = !finished ? (reminderOn ? t('sports.reminderOn') : t('reminders.remindMe'))
    : archive!.kind === 'archive' ? t('sports.airing.archive')
      : archive!.kind === 'expired' ? t('sports.airing.archiveExpired', { days: archive!.days }) : t('sports.airing.noArchive');
  const when = `${text.dayName(p.start, now)} ${text.time(p.start)}–${text.time(p.stop)}`;
  const label = `${c.name}${tag ? ` (${tag})` : ''}, ${p.title}, ${when}, ${state}`;
  const action = !finished ? () => onRemind(c) : archive!.kind === 'archive' ? () => onPlay(c, p) : undefined;
  const handlers = useMemo(() => (action ? { ...longPress(() => onOptions(c)), ...remoteRowKeys(() => onOptions(c)) } : {}), [action, onOptions, c]);
  const body = (
    <>
      <ChannelLogo name={c.name} src={c.logo} size={tv ? 52 : 50} />
      <span className="live-row__text">
        <span className="live-row__head">
          <span className="live-row__name">{c.name}</span>
          {tag && <span className="live-row__tag">{tag}</span>}
        </span>
        <span className="live-row__now"><span className="live-row__title">{p.title}</span><span className="live-row__time">{when}</span></span>
        <span className={`live-row__next sports-airing__state is-${finished ? archive!.kind : reminderOn ? 'reminder' : 'remind'}`}>
          <Icon name={!finished ? 'bell' : archive!.kind === 'archive' ? 'rewind' : 'info'} size={13} />{state}
        </span>
      </span>
    </>
  );
  return (
    <div className={`live-row live-row--${tv ? 'tv' : 'card'} nx-channel sports-airing${action ? '' : ' is-unavailable is-static'}`} {...handlers}>
      {action
        ? <button type="button" className="nx-channel__main live-row__main" aria-label={label} onClick={action}>{body}</button>
        : <div className="nx-channel__main live-row__main" role="group" aria-label={label}>{body}</div>}
    </div>
  );
}

/**
 * An event's page (`/sports?event=<id>`, Module 6), a full page like the Movies / Series details: the artwork (the
 * guide's image, else our sport photograph) under the gradients; the competition, the sides with their badges (a free
 * crest for a team sport's club when Commons has one, a national team's flag), day, time, duration, DIRETO / when, replay or live flags, the
 * guide's description and its own title in small print when the hub reads it differently; then the actions (Ver agora on
 * air, Lembrar-me for what is still to come, Ver (arquivo) when the engine can replay it, exactly as the TV guide does;
 * a finished event never offers what its channels show now), the follow toggles, "Onde ver" (every channel carrying
 * it: Live's rows while it is on air, otherwise each channel's own airing — archive or reminder) and the rails "Mais de
 * <competição>" / "Também hoje". Nothing here is a score, a standing or a result: the guide has none.
 */
export function EventDetailsPage({ event, events, now, channels, epg, guideLoading, followedIds, tv, onClose, onOpen, onOptions, onWatch, onArchive, onChannelOptions, onGuide, onNote, onCompetition }: {
  event: SportsEvent; events: readonly SportsEvent[]; now: number; channels: ReadonlyMap<string, LiveChannel>; epg?: EpgIndex; guideLoading: boolean;
  followedIds: ReadonlySet<string>;
  /** TV / wide landscape layout (Live's TV rows in "Onde ver"). */
  tv: boolean;
  onClose: () => void; onOpen: (e: SportsEvent) => void; onOptions: (e: SportsEvent) => void;
  onWatch: (e: SportsEvent, c: LiveChannel) => void; onArchive: (c: LiveChannel, p: Programme) => void;
  onChannelOptions: (c: LiveChannel) => void; onGuide: (c: LiveChannel) => void; onNote: (text: string) => void;
  /** A covered competition's page (football-data.org: table and scorers); absent without the feature. */
  onCompetition?: (code: string) => void;
}) {
  const t = useT();
  const text = useEventText();
  const lib = useLibrary();
  const reminders = useReminders();
  const rootRef = useRef<HTMLElement>(null);
  /** The channel whose airing the reminder sheet is for. */
  const [remindOn, setRemindOn] = useState<LiveChannel | null>(null);
  const channelsOf = useEventChannels(channels);
  const list = useMemo(() => channelsOf(event), [event, channelsOf]);
  const s = eventStatus(event, now);
  const first = list[0];
  const airingOf = (c: LiveChannel) => airingOfEvent(event, c);
  const firstAiring = first ? airingOf(first) : undefined;
  const reminder = first && firstAiring ? findReminder(reminders, first.key, firstAiring.start) : undefined;
  // Replay: the first channel whose provider archive covers the event and for which the engine can build the address.
  const archive = s !== 'upcoming' ? archiveAiring(event, list, now) : undefined;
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
  // The event's other airings (the same event at other times: a replay, another channel's repeat): listed under its
  // channels, never as other events in the rails below.
  const occurrences = useMemo(() => eventOccurrences(events).get(event) ?? [event], [events, event]);
  const others = useMemo(() => occurrences.filter((e) => e !== event), [occurrences, event]);
  const cardsOf = useMemo(() => oneCardPerEvent(events.filter((e) => !occurrences.includes(e)), now), [events, occurrences, now]);
  const more = useMemo(() => (compKey ? cardsOf.filter((e) => e.stop > now && e.competition && competitionKey(e.competition) === compKey).slice(0, 16) : []), [cardsOf, compKey, now]);
  const today = useMemo(() => {
    const day = startOfDay(event.start);
    const skip = new Set(more.map((e) => e.id));
    return cardsOf.filter((e) => !skip.has(e.id) && e.stop > now && startOfDay(e.start) === day).slice(0, 16);
  }, [cardsOf, event.start, more, now]);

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
    // Focus is moved for a remote only (a touch screen, Android app included, keeps it where the finger left it).
    if (!remoteLikely()) return;
    if (row && main) { row.focus({ preventScroll: true }); reveal(main, row); return; }
    rootRef.current?.querySelector<HTMLElement>('[data-nav-primary]')?.focus({ preventScroll: true });
  }, [event.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const duration = Math.round((event.stop - event.start) / 60_000);
  // A matched game counts down to its official kick-off (the airing may start with the build-up).
  const until = Math.max(0, Math.ceil(((event.official && !event.replay ? event.official.kickoff : event.start) - now) / 60_000));
  const kind = text.kind(event);
  const competition = event.competition ?? (event.official ? text.competitionName(event.official.code, event.official.competition) : undefined);
  const overline = [kind, competition && competition !== kind ? competition : '', event.international ? t('sports.sport.international') : ''].filter(Boolean);
  const score = officialScore(event, now);
  const chip = officialChip(event, now);
  const look = sideLook(event);
  // The crests drawn on this page (team sports only), for their credit lines.
  const crests = look.badges || (event.participants.length !== 2 && crestSportOf(event)) ? [...(event.crests?.sides ?? []), event.crests?.comp].filter((u): u is string => !!u) : [];
  const rawDiffers = event.rawTitle.trim() !== event.title.trim();
  const remindProgramme = remindOn ? airingOf(remindOn) : undefined;
  const playArchive = (c: LiveChannel, p: Programme) => {
    whereReturn = { eventId: event.id, channelKey: c.key, scrollTop: document.getElementById('main')?.scrollTop ?? 0 };
    onArchive(c, p);
  };

  return (
    <article ref={rootRef} className={`sports-page is-${s}`} aria-labelledby="sports-page-title" data-nav-snap=""
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <div className="sports-page__art" aria-hidden="true"><EventArt event={event} /></div>
      <div className="sports-page__scrim" aria-hidden="true" />
      <div className="sports-page__top" data-nav-snap="">
        {!remoteLikely() && <button type="button" className="sports-page__back" onClick={onClose} aria-label={t('detail.back')}><Icon name="back" size={20} /></button>}
        <p className="sports-page__overline">{overline.join(' · ')}</p>
        {event.participants.length === 2 ? (
          <h1 id="sports-page-title" className={`sports-page__title sports-page__title--duel${look.badges ? '' : ' is-plain'}`}>
            <span className="sports-page__side">{look.badges && <SideBadge name={event.participants[0]!} src={event.crests?.sides?.[0]} flag={look.flags?.[0]} className="sports-page__badge" />}<span className="sports-page__name">{event.participants[0]}</span></span>
            <span className="sports-page__second">
              {score
                ? <span className="sports-page__score" aria-label={t('sports.fd.score', { score })}>{score}</span>
                : <span className="sports-page__vs">{event.separator === '@' ? '@' : 'vs'}</span>}
              <span className="sports-page__side">{look.badges && <SideBadge name={event.participants[1]!} src={event.crests?.sides?.[1]} flag={look.flags?.[1]} className="sports-page__badge" />}<span className="sports-page__name">{event.participants[1]}</span></span>
            </span>
          </h1>
        ) : (
          <h1 id="sports-page-title" className="sports-page__title">
            <span className="sports-page__side">{crestSportOf(event) && <SideBadge name={event.competition ?? event.title} src={event.crests?.comp} className="sports-page__badge" />}<span className="sports-page__name">{event.title}</span></span>
          </h1>
        )}
        <p className="sports-page__meta">
          {s === 'upcoming' && !event.replay && !chip ? (until < 24 * 60 && <span className="sports-chip">{until < 60 ? t('guide.startsIn', { count: Math.max(1, until) }) : t('guide.startsInTime', { time: runtime(until * 60, t) })}</span>)
            : <StatusChip event={event} now={now} />}
          <span className="sports-page__fact">{t('live.timeRange', { day: text.dayName(event.start, now), start: text.time(event.start), end: text.time(event.stop) })}</span>
          <span className="sports-page__fact">{t('live.durationMin', { count: duration })}</span>
          {event.phase && event.participants.length === 2 && <span className="sports-page__fact">{event.phase}</span>}
          {event.liveFlag && !event.replay && s !== 'finished' && <Badge tone="neutral">{t('sports.liveBroadcast')}</Badge>}
        </p>
        {s === 'live' && !event.replay && <ProgressBar value={eventProgress(event, now)} tone={isMarkedLive(event, now) ? 'live' : 'default'} className="sports-page__progress" label={t('common.progress')} />}
        {event.official && !event.replay && <OfficialPanel event={event} now={now} onCompetition={onCompetition} />}
        <div className="sports-page__actions" data-nav-scroll-top="">
          {s === 'live' && first && <Button size="lg" icon="play" data-nav-primary="" onClick={() => onWatch(event, first)}>{t('live.watchNowShort')}</Button>}
          {s === 'live' && archive && <Button size="lg" variant="secondary" icon="rewind" onClick={() => onArchive(archive.c, archive.p!)}>{t('live.watchArchive')}</Button>}
          {s === 'upcoming' && first && (
            <Button size="lg" icon="bell" data-nav-primary="" aria-pressed={!!reminder} onClick={() => setRemindOn(first)}>{reminder ? t('sports.reminderOn') : t('reminders.remindMe')}</Button>
          )}
          {s === 'finished' && archive && <Button size="lg" icon="rewind" data-nav-primary="" onClick={() => playArchive(archive.c, archive.p)}>{t('guide.watchArchive')}</Button>}
          {s === 'upcoming' && first && <Button size="lg" variant="secondary" icon="play" onClick={() => onWatch(event, first)}>{t('guide.watchChannelNow')}</Button>}
        </div>
        {s === 'finished' && !archive && (
          <p className="sports-page__note" role="note">{t('guide.notReplayable')} · {list.length > 1 ? t('sports.whereNoArchive') : t('live.noArchive')}</p>
        )}
        <div className="sports-page__follow" data-nav-section="">
          <h2 className="sports-page__label">{t('sports.followTitle')}</h2>
          <FollowButtons event={event} onNote={onNote} primary={s === 'finished' && !archive} />
        </div>
        <section className="sports-page__about" aria-label={t('sports.about')}>
          <h2 className="sports-page__label">{t('sports.about')}</h2>
          {(event.description || event.source !== 'listing') && <p className={event.description ? 'sports-page__synopsis' : 'sports-page__note'}>{event.description ?? t('sports.noDescription')}</p>}
          {rawDiffers && event.source !== 'listing' && <p className="sports-page__raw">{t('sports.guideTitle', { title: event.rawTitle })}</p>}
          {event.source === 'listing' && event.listing && (
            <p className="sports-page__raw">{t('sports.listings.notInGuide', { sources: event.listing.sources.map((x) => LISTING_SOURCES[x].name).join(' · ') })}</p>
          )}
          {crests.some((u) => !isBundledCrest(u) && !isFootballDataCrest(u)) && <p className="sports-page__raw">{t('sports.crestsCredit')}</p>}
          {crests.some((u) => isBundledCrest(u) || isFootballDataCrest(u)) && <p className="sports-page__raw">{t('sports.crestsMarks')}</p>}
          {(!event.official || event.replay) && crests.some(isFootballDataCrest) && <FdAttribution className="sports-page__raw" />}
        </section>
      </div>

      <section className="sports-page__section sports-where" data-nav-section="" aria-label={t('sports.whereToWatch')}>
        <SectionHeader title={t('sports.whereToWatch')} overline={t('sports.channels', { count: list.length })} />
        <p className="sports-where__hint">{s === 'live' ? t('sports.whereToWatchHint') : s === 'finished' ? t('sports.whereHint.finished') : t('sports.whereHint.upcoming')}</p>
        <div className="sports-where__rows" role="list" aria-label={t('sports.whereToWatch')}>
          {list.map((c) => {
            const p = airingOf(c);
            const q = qualityOf(c.name);
            // A channel the TV listing named (not its own guide) says so: "Trivela".
            const from = event.airings.find((a) => a.channelKey === c.key)?.listing;
            const source = from ? LISTING_SOURCES[from].name : '';
            return (
              <div role="listitem" key={c.key} className={`sports-where__row${from ? ' is-listing' : ''}`} data-channel-key={c.key}>
                {s === 'live' || !p ? (
                  <LiveRow channel={c} epg={epg} now={now} variant={tv ? 'tv' : 'card'} favorite={favourites.has(c.key)} recent={false}
                    unavailable={false} locked={false} tag={[q, p && p.start !== event.start ? text.time(p.start) : '', source].filter(Boolean).join(' · ') || undefined}
                    guideLoading={guideLoading} primary={false} selection={selection} actions={rowActions} />
                ) : (
                  <AiringRow channel={c} programme={p} finished={s === 'finished'} now={now} tv={tv} tag={[q, source].filter(Boolean).join(' · ') || undefined}
                    reminderOn={!!findReminder(reminders, c.key, p.start)} onPlay={playArchive} onRemind={setRemindOn} onOptions={onChannelOptions} />
                )}
              </div>
            );
          })}
        </div>
        {!!event.listing?.also.length && (
          <p className="sports-where__also"><span className="sports-where__also-label">{t('sports.listings.alsoOn')}</span> {event.listing.also.join(', ')}</p>
        )}
        {event.listing && <ListingsCredit sources={event.listing.sources} className="sports-where__credit" />}
      </section>

      {others.length > 0 && (
        <section className="sports-page__section sports-where" data-nav-section="" aria-label={t('sports.otherAirings')}>
          <SectionHeader title={t('sports.otherAirings')} overline={t('sports.airingsCount', { count: others.length })} />
          <div className="sports-where__rows" role="list" aria-label={t('sports.otherAirings')}>
            {others.flatMap((o) => channelsOf(o).map((c) => {
              const p = airingOfEvent(o, c);
              const os = eventStatus(o, now);
              return (
                <div role="listitem" key={`${o.id}:${c.key}`} className="sports-where__row" data-channel-key={c.key}>
                  {os === 'live' || !p ? (
                    <LiveRow channel={c} epg={epg} now={now} variant={tv ? 'tv' : 'card'} favorite={favourites.has(c.key)} recent={false}
                      unavailable={false} locked={false} tag={[qualityOf(c.name), p ? text.time(p.start) : ''].filter(Boolean).join(' · ') || undefined}
                      guideLoading={guideLoading} primary={false} selection={selection} actions={rowActions} />
                  ) : (
                    <AiringRow channel={c} programme={p} finished={os === 'finished'} now={now} tv={tv} tag={[qualityOf(c.name), o.replay ? text.replayLabel(o) : ''].filter(Boolean).join(' · ') || undefined}
                      reminderOn={!!findReminder(reminders, c.key, p.start)} onPlay={playArchive} onRemind={setRemindOn} onOptions={onChannelOptions} />
                  )}
                </div>
              );
            }))}
          </div>
        </section>
      )}

      {more.length > 0 && (
        <section className="sports-page__section vod-rail sports-rail" data-nav-section="" aria-label={t('sports.rail.moreOf', { name: event.competition ?? '' })}>
          <SectionHeader title={t('sports.rail.moreOf', { name: event.competition ?? '' })}
            action={event.official && onCompetition ? <Button variant="ghost" onClick={() => onCompetition(event.official!.code)}>{t('sports.fd.openCompetition')}</Button> : undefined} />
          <Rail label={t('sports.rail.moreOf', { name: event.competition ?? '' })}>
            {more.map((e) => <EventCard key={e.id} event={e} now={now} channels={channelsOf(e)} followed={followedIds.has(e.id)} restoreKey={`more:${e.id}`} actions={cardActions} />)}
          </Rail>
        </section>
      )}
      {today.length > 0 && (
        <section className="sports-page__section vod-rail sports-rail" data-nav-section="" aria-label={t('sports.rail.alsoToday')}>
          <SectionHeader title={t('sports.rail.alsoToday')} />
          <Rail label={t('sports.rail.alsoToday')}>
            {today.map((e) => <EventCard key={e.id} event={e} now={now} channels={channelsOf(e)} followed={followedIds.has(e.id)} restoreKey={`today:${e.id}`} actions={cardActions} />)}
          </Rail>
        </section>
      )}

      <Sheet open={!!remindOn} title={event.title} closeLabel={t('common.close')} onClose={() => setRemindOn(null)}>
        {remindOn && remindProgramme && (
          <div className="sports-remind">
            <p className="nx-caption nx-muted">{remindOn.name} · {text.startLabel(remindProgramme.start, now)}</p>
            <ReminderControl programme={remindProgramme} channel={remindOn} now={now} autoFocus />
            <Button variant="ghost" onClick={() => setRemindOn(null)}>{t('common.close')}</Button>
          </div>
        )}
      </Sheet>
    </article>
  );
}
