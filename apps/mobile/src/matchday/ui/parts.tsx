import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Icon, IconButton, Sheet } from '@nexus/ui';
import { FOOTBALL_DATA_ATTRIBUTION, statusGroup, type SportsMatch, type SportsTeam } from '@nexus/core';
import { formatDateTime, formatTime, useT } from '../../i18n';
import { useMatchdaySettings } from '../settings';
import { inbox, useInbox } from '../inbox';
import { useMatchdayData } from '../store';
import { noticeText, statusText } from '../text';
import type { Feed } from '../service';
import { nativeBridge } from '../../native/bridge';

/** Up to three letters for a team monogram (TLA, else initials of the short name). */
export function monogramOf(team: SportsTeam): string {
  if (team.tla) return team.tla.slice(0, 3).toUpperCase();
  const words = (team.short || team.name).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (!words.length) return '?';
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => [...w][0]).join('').toUpperCase();
}

/** Team monogram by default; the provider's crest only when the viewer turned crests on. */
export function TeamMark({ team, size = 40 }: { team: SportsTeam; size?: number }) {
  const { crests } = useMatchdaySettings();
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.3) };
  if (crests && team.crest && /^https:\/\//.test(team.crest) && !broken) {
    return <img className="md-mark md-mark--crest" src={team.crest} alt="" style={style} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  }
  return <span className="md-mark" style={style} aria-hidden="true">{monogramOf(team)}</span>;
}

export function MatchRow({ match, followed }: { match: SportsMatch; followed: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const group = statusGroup(match.status);
  const status = statusText(match, t);
  const score = match.score && group !== 'upcoming' ? `${match.score.home} – ${match.score.away}` : undefined;
  const home = match.home.name || t('md.tbd');
  const away = match.away.name || t('md.tbd');
  const label = [home, score ?? formatTime(match.start), away, status, match.competition.name, followed ? t('md.following') : ''].filter(Boolean).join(', ');
  return (
    <div className="md-list__item" role="listitem">
      <button type="button" className={`md-row md-row--${group}`} aria-label={label} onClick={() => navigate(`/matchday/${encodeURIComponent(match.id)}`)}>
        <span className="md-row__comp nx-caption">{match.competition.name}{followed && <Icon name="star" size={13} filled />}</span>
        <span className="md-row__team md-row__team--home"><span className="md-row__name">{home}</span><TeamMark team={match.home} size={34} /></span>
        <span className="md-row__mid">
          <strong className="md-row__score">{score ?? formatTime(match.start)}</strong>
          {status && <span className={`md-row__status${group === 'live' ? ' is-live' : ''}`}>{status}</span>}
        </span>
        <span className="md-row__team md-row__team--away"><TeamMark team={match.away} size={34} /><span className="md-row__name">{away}</span></span>
      </button>
    </div>
  );
}

/** Required attribution plus the "delayed scores" label (unless the viewer's plan has live scores). */
export function Attribution() {
  const t = useT();
  const { livePlan } = useMatchdaySettings();
  return (
    <p className="md-attribution nx-caption">
      {!livePlan && <span className="md-delayed">{t('md.delayed')}</span>}
      <span>{FOOTBALL_DATA_ATTRIBUTION}</span>
    </p>
  );
}

/** No data source: explains what Matchday needs and links to its settings. Never demo data. */
export function SetupEmpty({ compact }: { compact?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className={`md-setup${compact ? ' md-setup--compact' : ''}`}>
      <Icon name="calendar" size={compact ? 24 : 32} />
      <div className="md-setup__text">
        <strong>{t('md.setup.title')}</strong>
        <p className="nx-muted">{t('md.setup.text')}</p>
      </div>
      <Button variant={compact ? 'secondary' : 'primary'} onClick={() => navigate('/settings/matchday')}>{t('md.setup.action')}</Button>
    </div>
  );
}

/** "Updated 21:04", stale warning and a refresh button. */
export function FeedStatus({ feed, onRefresh }: { feed: Feed<unknown>; onRefresh: () => void }) {
  const t = useT();
  return (
    <div className="md-feed-status nx-caption" role="status">
      {feed.fetchedAt !== undefined && <span>{t('md.updatedAt', { time: formatDateTime(feed.fetchedAt) })}</span>}
      {feed.stale && <span className="md-stale">{t('md.stale')}</span>}
      <Button variant="ghost" className="md-btn--sm" icon="refresh" loading={feed.refreshing} onClick={onRefresh}>{t('md.refresh')}</Button>
    </div>
  );
}

/** Bell with the unread count; opens the notifications sheet. */
export function MatchdayBell() {
  const t = useT();
  const items = useInbox();
  const unread = items.filter((x) => !x.read).length;
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="md-bell">
        <IconButton icon="bell" label={unread ? t('md.inbox.openUnread', { count: unread }) : t('md.inbox.open')} onClick={() => setOpen(true)} />
        {unread > 0 && <span className="md-bell__count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </span>
      <NotificationsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const items = useInbox();
  const { follows } = useMatchdayData();
  return (
    <Sheet open={open} title={t('md.inbox.title')} onClose={onClose} closeLabel={t('common.close')}>
      {!nativeBridge() && <p className="md-note nx-caption">{t('md.browserReminders')}</p>}
      {items.length === 0 ? <p className="nx-muted">{t('md.inbox.empty')}</p> : (
        <>
          <div className="row wrap md-inbox__actions">
            <Button variant="secondary" className="md-btn--sm" icon="check" disabled={!items.some((x) => !x.read)} onClick={() => inbox.markAllRead()}>{t('md.inbox.markAll')}</Button>
            <Button variant="ghost" className="md-btn--sm" icon="trash" onClick={() => inbox.clear()}>{t('md.inbox.clear')}</Button>
          </div>
          <ul className="md-inbox" aria-label={t('md.inbox.title')}>
            {items.map((x) => {
              const f = follows[x.matchId];
              return (
                <li key={x.key}>
                  <button type="button" className={`md-inbox__item${x.read ? '' : ' is-unread'}`}
                    onClick={() => { inbox.markRead(x.key); onClose(); navigate(`/matchday/${encodeURIComponent(x.matchId)}`); }}>
                    <strong>{f ? `${f.home} – ${f.away}` : t('md.inbox.match')}</strong>
                    <span>{noticeText(x.type, formatTime(x.start), t)}</span>
                    <span className="nx-caption nx-muted">{formatDateTime(x.at)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Sheet>
  );
}
