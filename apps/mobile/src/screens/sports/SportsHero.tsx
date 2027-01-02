import { Button, ProgressBar } from '@nexus/ui';
import { useT } from '../../i18n';
import { findReminder } from '@nexus/core';
import { useReminders } from '../../state/reminders';
import type { LiveChannel } from '../live/liveModel';
import { eventProgress, eventStatus, isMarkedLive, type SportsEvent } from './sportsModel';
import { ChannelStack, EventArt, EventSides, StatusChip, useEventText } from './SportsParts';

/**
 * The Sports hub's hero (Module 6): the most relevant event on air (else the next featured one). Home's cinematic
 * banner: the guide's image for the event (else our photograph of the sport) full-bleed under the gradients, the sides'
 * badges on the right, and on the left the competition, the title, DIRETO / when, the channels and the synopsis, then
 * Ver agora (on air) or Lembrar-me (still to come), Detalhes and Seguir. Remote: one entry block (Up from the first
 * rail lands on its primary action).
 */
export function SportsHero({ event, now, channels, followed, onWatch, onRemind, onDetails, onFollow, demo }: {
  event: SportsEvent; now: number; channels: readonly LiveChannel[]; followed: boolean; demo?: boolean;
  onWatch: (e: SportsEvent) => void; onRemind: (e: SportsEvent) => void; onDetails: (e: SportsEvent) => void; onFollow: (e: SportsEvent) => void;
}) {
  const t = useT();
  const text = useEventText();
  const reminders = useReminders();
  const s = eventStatus(event, now);
  const first = channels[0];
  const reminder = first ? findReminder(reminders, first.key, event.airings.find((a) => a.channelKey === first.key)?.programme.start ?? event.start) : undefined;
  const intl = event.international ? t('sports.sport.international') : '';
  const kind = text.kind(event);
  const competition = event.competition ?? (event.official ? text.competitionName(event.official.code, event.official.competition) : undefined);
  const overline = [kind, competition && competition !== kind ? competition : '', intl].filter(Boolean);
  return (
    <section className={`home-hero sports-hero is-${s}`} aria-label={event.title} data-nav-scroll-top="" data-nav-entry="">
      <div className="home-hero__art sports-hero__art" aria-hidden="true"><EventArt event={event} /></div>
      <div className="home-hero__scrim sports-hero__scrim" aria-hidden="true" />
      <div className="sports-hero__duel" aria-hidden="true">
        <EventSides event={event} now={now} className="sports-hero__sides" />
        <ChannelStack channels={channels} className="sports-hero__logos" />
      </div>
      <div className="home-hero__body sports-hero__body">
        <p className="home-hero__overline">{demo ? `${t('home.featuredDemo')} · ` : ''}{overline.join(' · ')}</p>
        <h1 className="home-hero__title sports-hero__title">{event.title}</h1>
        <p className="sports-hero__meta">
          <StatusChip event={event} now={now} />
          <span className="sports-hero__time">{event.official && !event.replay ? t('sports.fd.kickoff', { time: text.time(event.official.kickoff) }) : `${text.time(event.start)}–${text.time(event.stop)}`}</span>
          {event.phase && event.participants.length === 2 && <span className="sports-hero__fact">{event.phase}</span>}
          {first && <span className="sports-hero__fact sports-hero__channels">{first.name}{channels.length > 1 ? ` ${t('sports.moreChannels', { count: channels.length - 1 })}` : ''}</span>}
        </p>
        {s === 'live' && !event.replay && <ProgressBar value={eventProgress(event, now)} tone={isMarkedLive(event, now) ? 'live' : 'default'} className="sports-hero__progress" label={t('common.progress')} />}
        {event.description && <p className="home-hero__synopsis">{event.description}</p>}
        <div className="home-hero__actions sports-hero__actions">
          {s === 'live' ? (
            <Button size="lg" icon="play" data-nav-primary="" data-nav-entry-target="" disabled={!first} onClick={() => onWatch(event)}>{t('live.watchNowShort')}</Button>
          ) : s === 'upcoming' ? (
            <Button size="lg" icon="bell" data-nav-primary="" data-nav-entry-target="" aria-pressed={!!reminder} disabled={!first} onClick={() => onRemind(event)}>{reminder ? t('sports.reminderOn') : t('reminders.remindMe')}</Button>
          ) : null}
          <Button size="lg" variant={s === 'finished' ? 'primary' : 'secondary'} icon="info" className="sports-hero__details" data-restore-key="hero:details"
            data-nav-primary={s === 'finished' ? '' : undefined} data-nav-entry-target={s === 'finished' ? '' : undefined} onClick={() => onDetails(event)}>{t('home.details')}</Button>
          <Button size="lg" variant="secondary" icon={followed ? 'check' : 'star'} className="sports-hero__follow" aria-pressed={followed} data-restore-key="hero:follow" onClick={() => onFollow(event)}>
            {followed ? t('sports.followed') : t('sports.follow')}
          </Button>
        </div>
      </div>
    </section>
  );
}
