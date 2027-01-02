import type { Programme } from '@nexus/core';
import { Button, Icon, Sheet } from '@nexus/ui';
import { useT, type MessageKey } from '../../i18n';
import { sportsFollows, useSportsFollows, type Follow } from '../../state/sportsFollows';
import { ReminderControl } from '../live/ProgrammeDetails';
import type { LiveChannel } from '../live/liveModel';
import { eventStatus, followTargets, type FollowKind, type FollowTarget, type SportsEvent } from './sportsModel';
import { EventSides, StatusChip, archiveAiring, useEventChannels, useEventText } from './SportsParts';

/**
 * Sheets of the Sports hub (Module 6): an event's options (watch / remind, details, follow its competition and sides)
 * and "Gerir favoritos" (what is followed, with Remove). Follows are kept by sportsFollows (on this device, in backups).
 */

/** Toggle buttons that follow / unfollow an event's competition and each of its sides. */
export function FollowButtons({ event, onNote, autoFocus = false, primary = false, className = '' }: {
  event: SportsEvent; onNote?: (text: string) => void; autoFocus?: boolean;
  /** The page's first control (a finished event without an archive has no other action). */
  primary?: boolean; className?: string;
}) {
  const t = useT();
  const text = useEventText();
  useSportsFollows();
  const targets = followTargets(event);
  if (!targets.length) return <p className="sports-follow__none">{t('sports.followNothing')}</p>;
  const toggle = (x: FollowTarget) => {
    const on = sportsFollows.toggle(x.kind, x.name);
    onNote?.(t(on ? 'sports.followedNote' : 'sports.unfollowedNote', { name: x.name }));
  };
  return (
    <div className={`sports-follow ${className}`} role="group" aria-label={t('sports.followTitle')}>
      {targets.map((x, i) => {
        const on = sportsFollows.isFollowed(x.kind, x.name);
        return (
          <button key={`${x.kind}:${x.key}`} type="button" className={`sports-follow__item${on ? ' is-on' : ''}`} aria-pressed={on}
            aria-label={on ? t('sports.unfollowAction', { name: x.name }) : t('sports.followAction', { name: x.name })}
            data-autofocus={autoFocus && i === 0 ? '' : undefined} data-nav-primary={primary && i === 0 ? '' : undefined} onClick={() => toggle(x)}>
            <Icon name={on ? 'check' : 'star'} size={16} />
            <span className="sports-follow__name">{x.name}</span>
            <span className="sports-follow__kind">{text.kindLabel(x.kind)}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * An event's options (hold OK / Menu / long-press on a card, the hero's "Seguir"): what it is, then Watch now (on air),
 * Remind me (still to come) or Watch (archive) (over, when a channel keeps it in its archive — never what the channel
 * shows now), Details, and the follow toggles. `followOnly`: just the follow toggles.
 */
export function EventSheet({ event, now, channels, followOnly, onClose, onWatch, onArchive, onDetails, onNote, onCompetition }: {
  event: SportsEvent | null; now: number; channels: ReadonlyMap<string, LiveChannel>; followOnly?: boolean;
  onClose: () => void; onWatch: (e: SportsEvent, c?: LiveChannel) => void; onArchive: (c: LiveChannel, p: Programme) => void;
  onDetails: (e: SportsEvent) => void; onNote: (text: string) => void;
  /** A matched football game's competition page (table and scorers: football-data.org). */
  onCompetition?: (code: string) => void;
}) {
  const t = useT();
  const text = useEventText();
  const channelsOf = useEventChannels(channels);
  const list = event ? channelsOf(event) : [];
  const s = event ? eventStatus(event, now) : 'upcoming';
  const first = list[0];
  const airing = event && first ? event.airings.find((a) => a.channelKey === first.key) : undefined;
  const archive = event && s === 'finished' ? archiveAiring(event, list, now) : undefined;
  return (
    <Sheet open={!!event} title={event ? (followOnly ? t('sports.followTitle') : event.title) : ''} closeLabel={t('common.close')} onClose={onClose} className="sports-sheet">
      {event && (
        <div className="sports-sheet__body">
          <div className="sports-sheet__head">
            <EventSides event={event} now={now} className="sports-sheet__sides" />
            <div className="sports-sheet__text">
              <p className="sports-sheet__comp">{text.overline(event)}</p>
              {followOnly && <p className="sports-sheet__title">{event.title}</p>}
              <p className="sports-sheet__when"><StatusChip event={event} now={now} /><span>{text.metaTime(event, now)}</span></p>
              {list.length > 0 && <p className="sports-sheet__channels">{list.map((c) => c.name).join(' · ')}</p>}
            </div>
          </div>
          {!followOnly && (
            <div className="sports-sheet__actions">
              {s === 'live' && first && <Button icon="play" data-autofocus="" onClick={() => onWatch(event, first)}>{t('live.watchNowShort')}</Button>}
              {archive && <Button icon="rewind" data-autofocus="" onClick={() => onArchive(archive.c, archive.p)}>{t('guide.watchArchive')}</Button>}
              <Button variant={s === 'live' || archive ? 'secondary' : 'primary'} icon="info" data-autofocus={s === 'live' || archive ? undefined : ''} onClick={() => onDetails(event)}>{t('home.details')}</Button>
              {event.official && onCompetition && <Button variant="secondary" icon="sort" onClick={() => onCompetition(event.official!.code)}>{t('sports.fd.openCompetition')}</Button>}
            </div>
          )}
          {!followOnly && s === 'finished' && !archive && list.length > 0 && (
            <p className="nx-caption nx-muted sports-sheet__note" role="note">{t('guide.notReplayable')} · {list.length > 1 ? t('sports.whereNoArchive') : t('live.noArchive')}</p>
          )}
          {!followOnly && s === 'upcoming' && first && airing && <ReminderControl programme={airing.programme} channel={first} now={now} />}
          <section className="sports-sheet__follow" aria-label={t('sports.followTitle')}>
            {!followOnly && <h3 className="nx-overline">{t('sports.followTitle')}</h3>}
            <FollowButtons event={event} onNote={onNote} autoFocus={followOnly} />
            <p className="nx-caption nx-muted">{t('sports.followHint')}</p>
          </section>
        </div>
      )}
    </Sheet>
  );
}

const KINDS: readonly FollowKind[] = ['competition', 'team', 'athlete'];

/** "Gerir favoritos": every followed competition, team and athlete with Remove; a hint on how to follow when empty. */
export function ManageFollowsSheet({ open, onClose, onNote }: { open: boolean; onClose: () => void; onNote: (text: string) => void }) {
  const t = useT();
  const { items } = useSportsFollows();
  const remove = (f: Follow) => { sportsFollows.unfollow(f.kind, f.name); onNote(t('sports.unfollowedNote', { name: f.name })); };
  return (
    <Sheet open={open} title={t('sports.manageFollows')} closeLabel={t('common.close')} onClose={onClose} className="sports-sheet">
      {open && (
        <div className="sports-manage">
          {!items.length ? (
            <div className="sports-manage__empty" role="status">
              <span className="sports-manage__icon" aria-hidden="true"><Icon name="star" size={28} /></span>
              <p className="nx-title3">{t('sports.noFollowsTitle')}</p>
              <p className="nx-caption nx-muted">{t('sports.noFollowsText')}</p>
              <Button variant="secondary" data-autofocus="" onClick={onClose}>{t('common.close')}</Button>
            </div>
          ) : KINDS.map((k) => {
            const group = items.filter((f) => f.kind === k);
            if (!group.length) return null;
            return (
              <section key={k} className="sports-manage__group">
                <h3 className="nx-overline">{t(`sports.kinds.${k}` as MessageKey)}</h3>
                <ul className="sports-manage__list">
                  {group.map((f, i) => (
                    <li key={f.key} className="sports-manage__row">
                      <span className="sports-manage__name">{f.name}</span>
                      <Button variant="ghost" size="md" icon="close" data-autofocus={k === KINDS.find((x) => items.some((y) => y.kind === x)) && i === 0 ? '' : undefined}
                        aria-label={t('sports.unfollowAction', { name: f.name })} onClick={() => remove(f)}>{t('common.remove')}</Button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}
