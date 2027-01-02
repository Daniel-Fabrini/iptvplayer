import { catchupAvailability, catchupUrl, type Programme } from '@nexus/core';
import { Badge, Button, ChannelLogo, ProgressBar } from '@nexus/ui';
import { formatTime, formatWeekday, useLocale, useT } from '../../i18n';
import { ReminderControl } from '../live/ProgrammeDetails';
import { episodeLine, programmeProgress, type LiveChannel } from '../live/liveModel';
import { runtime } from '../vodModel';
import { cellTime, minutesUntil } from './guideModel';

/**
 * A programme's details in the TV guide (Module 5): channel, state (on now / ended / when it starts), day, time,
 * duration, episode, genre and synopsis exactly as the guide lists them, then what can be done with it:
 * - on air: Watch now; Watch from the start (archive) when the provider declares catch-up for the channel;
 * - still to come: Remind me (the reminders store: lead time, change, cancel) and Watch the channel now;
 * - ended: Watch (archive) only when catch-up covers it and an archive address can be built for it (the reason
 *   otherwise), and Watch the channel now;
 * and Close. Never navigates by itself.
 */
export function GuideDetails({ channel: c, programme: p, now, onWatch, onArchive, onClose }: {
  channel: LiveChannel;
  programme: Programme;
  now: number;
  onWatch: () => void;
  onArchive: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const when = cellTime(p, now);
  const avail = catchupAvailability(c, p, now);
  // The engine must be able to build the archive address too (the channel URL and the provider's convention).
  const replay = avail.status === 'available' && !!catchupUrl(c, p, now);
  const episode = episodeLine(p);
  const fmt = (ms: number) => formatTime(ms, locale);
  const until = minutesUntil(p, now);
  const state = when === 'past' ? t('live.ended')
    : when === 'future' && until < 60 ? t('guide.startsIn', { count: Math.max(1, until) })
      : when === 'future' && until < 24 * 60 ? t('guide.startsInTime', { time: runtime(until * 60, t) }) : null;
  return (
    <div className={`guide-details is-${when}`}>
      <div className="guide-details__head">
        <ChannelLogo name={c.name} src={c.logo} size={52} />
        <div className="guide-details__head-text">
          <p className="guide-details__channel">{c.number !== undefined && <span className="guide-details__number">{c.number}</span>}<span>{c.name}</span></p>
          {(when === 'live' || state) && <p className="guide-details__state">{when === 'live' ? <Badge tone="live">{t('home.live')}</Badge> : state}</p>}
          <p className="guide-details__when">
            <span>{t('live.timeRange', { day: formatWeekday(p.start, locale), start: fmt(p.start), end: fmt(p.stop) })}</span>
            <span>{t('live.durationMin', { count: Math.round((p.stop - p.start) / 60_000) })}</span>
          </p>
        </div>
      </div>
      {when === 'live' && <ProgressBar value={programmeProgress(p, now)} tone="live" className="guide-details__progress" label={t('common.progress')} />}
      {(episode || p.category) && (
        <p className="guide-details__tags">
          {episode && <span className="guide-details__episode">{episode}</span>}
          {p.category && <span className="guide-details__genre">{p.category}</span>}
        </p>
      )}
      {p.description && <p className="guide-details__synopsis">{p.description}</p>}
      {when === 'past' && !replay && (
        <div className="guide-unavailable" role="note">
          <strong>{t('guide.notReplayable')}</strong>
          <p className="nx-caption nx-muted">{avail.status === 'outside-window' ? t('live.archiveExpired', { days: avail.days }) : t('live.noArchive')}</p>
        </div>
      )}
      {when === 'future' && <ReminderControl programme={p} channel={c} now={now} autoFocus />}
      <div className="guide-details__actions">
        {when === 'live' && <Button icon="play" data-autofocus="" onClick={onWatch}>{t('live.watchNowShort')}</Button>}
        {when === 'live' && replay && <Button variant="secondary" icon="rewind" onClick={onArchive}>{t('live.watchArchive')}</Button>}
        {when === 'past' && replay && <Button icon="rewind" data-autofocus="" onClick={onArchive}>{t('guide.watchArchive')}</Button>}
        {when !== 'live' && (
          <Button variant={when === 'past' && !replay ? 'primary' : 'secondary'} icon="play" data-autofocus={when === 'past' && !replay ? '' : undefined} onClick={onWatch}>
            {t('guide.watchChannelNow')}
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </div>
  );
}
