import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppBar, Badge, Button, Chip, Icon, IconButton, SearchField, Sheet, Skeleton, StateView } from '@nexus/ui';
import {
  REMINDER_OPTIONS, findBroadcasts, statusGroup,
  type Channel, type ReminderMinutes, type SportsMatch, type SportsMatchEvent,
} from '@nexus/core';
import { formatDate, formatTime, useT, type MessageKey } from '../../i18n';
import { useChannels, useEpg } from '../../data/DataContext';
import { useParental } from '../../state/parentalPin';
import { setPlaybackList } from '../../state/liveContext';
import { nativeBridge } from '../../native/bridge';
import { matchdayService, useMatchFeed } from '../service';
import { matchdayStore, useMatchdayData } from '../store';
import { notificationPermission, useNotificationPermission } from '../permissions';
import { errorText, needsSettings, statusText } from '../text';
import { Attribution, FeedStatus, MatchdayBell, SetupEmpty, TeamMark } from './parts';
import './matchday.css';

const DEFAULT_REMINDERS: ReminderMinutes[] = [15];
const EVENT_LABEL: Record<SportsMatchEvent['kind'], MessageKey> = {
  goal: 'md.event.goal', own_goal: 'md.event.ownGoal', penalty_goal: 'md.event.penaltyGoal',
  yellow: 'md.event.yellow', second_yellow: 'md.event.secondYellow', red: 'md.event.red', substitution: 'md.event.substitution',
};
const reminderLabel = (r: ReminderMinutes, t: ReturnType<typeof useT>) => (r === 0 ? t('md.reminder.kickoff') : t('md.reminder.before', { minutes: r }));

/** One match: score, status, events/statistics when the provider sends them, where to watch, follow and reminders. */
export function MatchDetail() {
  const t = useT();
  const navigate = useNavigate();
  const id = decodeURIComponent(useParams().id ?? '');
  const feed = useMatchFeed(id);
  const data = useMatchdayData();
  const follow = data.follows[id];
  const match = feed.data ?? undefined;
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/matchday'));

  return (
    <div className="screen screen--matchday screen--match">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={back} />}
          title={<h1 className="nx-title3">{match ? `${match.home.name || t('md.tbd')} – ${match.away.name || t('md.tbd')}` : follow ? `${follow.home} – ${follow.away}` : t('md.match')}</h1>}
          trailing={<MatchdayBell />} />
      </div>
      <div className="md-content">
        {feed.status === 'unconfigured' ? <SetupEmpty /> : !match && feed.status === 'loading' ? (
          <div role="status" aria-label={t('common.loading')}><Skeleton height={180} /></div>
        ) : !match && feed.status === 'ready' ? (
          <StateView kind="empty" title={t('md.notFound')} message={t('md.notFoundText')}
            action={follow ? <Button variant="secondary" icon="trash" onClick={() => matchdayStore.unfollow(id)}>{t('md.unfollow')}</Button> : undefined} />
        ) : !match ? (
          <StateView kind="error" title={t('md.loadError')} message={errorText(feed.error, t)} onRetry={() => void matchdayService.refreshMatch(id)}
            action={needsSettings(feed.error) ? <Button variant="secondary" onClick={() => navigate('/settings/matchday')}>{t('md.setup.action')}</Button> : undefined} />
        ) : (
          <>
            <Scoreboard match={match} />
            <FeedStatus feed={feed} onRefresh={() => void matchdayService.refreshMatch(id)} />
            {feed.error && <p className="md-note nx-caption" role="alert">{errorText(feed.error, t)}</p>}
            <FollowPanel match={match} />
            <WhereToWatch match={match} />
            {match.events?.length ? <Events match={match} /> : null}
            {match.statistics ? <Statistics match={match} /> : null}
            <Favourites match={match} />
            <Attribution />
          </>
        )}
      </div>
    </div>
  );
}

function Scoreboard({ match }: { match: SportsMatch }) {
  const t = useT();
  const group = statusGroup(match.status);
  const status = statusText(match, t);
  return (
    <section className={`md-board md-board--${group}`} aria-label={t('md.scoreboard')}>
      <p className="md-board__comp nx-overline">{[match.competition.name, match.stage && match.stage !== 'REGULAR_SEASON' ? match.stage.replace(/_/g, ' ').toLowerCase() : '', match.matchday ? t('md.round', { n: match.matchday }) : ''].filter(Boolean).join(' · ')}</p>
      <div className="md-board__row">
        <div className="md-board__team"><TeamMark team={match.home} size={64} /><strong>{match.home.name || t('md.tbd')}</strong></div>
        <div className="md-board__mid">
          {match.score && group !== 'upcoming'
            ? <span className="md-board__score" aria-label={t('md.scoreLabel', { home: match.score.home, away: match.score.away })}>{match.score.home} – {match.score.away}</span>
            : <span className="md-board__score md-board__score--time">{formatTime(match.start)}</span>}
          {status && (group === 'live' ? <Badge tone="live">{status}</Badge> : <span className="md-board__status">{status}</span>)}
          {match.penalties && <span className="nx-caption">{t('md.penaltiesScore', { home: match.penalties.home, away: match.penalties.away })}</span>}
          {match.halfTime && group !== 'upcoming' && <span className="nx-caption nx-muted">{t('md.halfTimeScore', { home: match.halfTime.home, away: match.halfTime.away })}</span>}
        </div>
        <div className="md-board__team"><TeamMark team={match.away} size={64} /><strong>{match.away.name || t('md.tbd')}</strong></div>
      </div>
      <p className="md-board__meta nx-caption nx-muted">
        {formatDate(match.start, undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · {formatTime(match.start)}{match.venue ? ` · ${match.venue}` : ''}
      </p>
    </section>
  );
}

function FollowPanel({ match }: { match: SportsMatch }) {
  const t = useT();
  const { follows } = useMatchdayData();
  const permission = useNotificationPermission();
  const follow = follows[match.id];
  const upcoming = statusGroup(match.status) === 'upcoming';
  const native = !!nativeBridge();
  useEffect(() => { notificationPermission.refresh(); }, []);

  const askPermission = (reminders: readonly ReminderMinutes[]) => {
    if (reminders.length && permission === 'default') void notificationPermission.request();
  };
  const toggleFollow = () => {
    if (follow) { matchdayStore.unfollow(match.id); return; }
    const reminders = upcoming ? DEFAULT_REMINDERS : [];
    matchdayStore.follow(match, reminders);
    askPermission(reminders);
  };
  const toggleReminder = (r: ReminderMinutes) => {
    const cur = follow?.reminders ?? [];
    const next = cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r];
    if (follow) matchdayStore.setReminders(match.id, next); else matchdayStore.follow(match, next);
    if (!cur.includes(r)) askPermission(next);
  };

  return (
    <section className="md-panel" aria-labelledby="md-follow">
      <div className="md-panel__head">
        <h2 id="md-follow" className="nx-overline">{t('md.followTitle')}</h2>
        <Button variant={follow ? 'secondary' : 'primary'} icon={follow ? 'check' : 'star'} aria-pressed={!!follow} onClick={toggleFollow}>
          {follow ? t('md.following') : t('md.follow')}
        </Button>
      </div>
      {upcoming ? (
        <>
          <p className="nx-caption nx-muted">{t('md.reminders')}</p>
          <div className="md-chips" role="group" aria-label={t('md.reminders')}>
            {REMINDER_OPTIONS.map((r) => <Chip key={r} selected={!!follow?.reminders.includes(r)} onClick={() => toggleReminder(r)}>{reminderLabel(r, t)}</Chip>)}
            <Chip selected={!!follow && follow.reminders.length === 0} onClick={() => (follow ? matchdayStore.setReminders(match.id, []) : matchdayStore.follow(match, []))}>{t('md.reminder.none')}</Chip>
          </div>
          {follow && follow.reminders.length > 0 && permission === 'denied' && <p className="md-note nx-caption" role="alert">{t('md.permissionDenied')}</p>}
          {!native && <p className="md-note nx-caption">{t('md.browserReminders')}</p>}
        </>
      ) : <p className="nx-caption nx-muted">{t('md.notUpcoming')}</p>}
    </section>
  );
}

function WhereToWatch({ match }: { match: SportsMatch }) {
  const t = useT();
  const navigate = useNavigate();
  const channels = useChannels();
  const epg = useEpg();
  const par = useParental();
  const { links } = useMatchdayData();
  const [picking, setPicking] = useState(false);
  const visible = useMemo(() => (channels.data ?? []).filter((c) => !par.restricted(c)), [channels.data, par]);
  const guide = useMemo(() => findBroadcasts(match, visible, epg.data), [match, visible, epg.data]);
  const manual = useMemo(() => {
    const byKey = new Map(visible.map((c) => [c.key, c]));
    return (links[match.id] ?? []).map((k) => ({ key: k, channel: byKey.get(k) }));
  }, [links, match.id, visible]);
  const play = (c: Channel) => { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(c.key)}`); };

  return (
    <section className="md-panel" aria-labelledby="md-watch">
      <div className="md-panel__head">
        <h2 id="md-watch" className="nx-overline">{t('md.whereToWatch')}</h2>
        <Button variant="ghost" icon="plus" onClick={() => setPicking(true)}>{t('md.linkChannel')}</Button>
      </div>
      {guide.length === 0 && manual.length === 0 && <p className="nx-caption nx-muted">{t('md.noBroadcasts')}</p>}
      <ul className="md-channels">
        {guide.map((b) => (
          <li key={`g:${b.channel.key}`}>
            <button type="button" className="md-channel" onClick={() => play(b.channel)}>
              <Icon name="live" size={20} />
              <span className="md-channel__text"><strong>{b.channel.name}</strong><span className="nx-caption nx-muted">{t('md.fromGuide', { title: b.programme.title, time: formatTime(b.programme.start) })}</span></span>
              <Icon name="play" size={18} />
            </button>
          </li>
        ))}
        {manual.map(({ key, channel }) => (
          <li key={`m:${key}`} className="md-channel-row">
            <button type="button" className="md-channel" disabled={!channel} onClick={() => channel && play(channel)}>
              <Icon name="link" size={20} />
              <span className="md-channel__text"><strong>{channel?.name ?? t('md.channelMissing')}</strong><span className="nx-caption nx-muted">{t('md.linkedByYou')}</span></span>
              {channel && <Icon name="play" size={18} />}
            </button>
            <IconButton icon="close" size="sm" label={t('md.unlink', { name: channel?.name ?? key })} onClick={() => matchdayStore.removeLink(match.id, key)} />
          </li>
        ))}
      </ul>
      <ChannelPicker open={picking} onClose={() => setPicking(false)} channels={visible} linked={links[match.id] ?? []}
        onPick={(c) => { matchdayStore.addLink(match.id, c.key); setPicking(false); }} />
    </section>
  );
}

function ChannelPicker({ open, onClose, channels, linked, onPick }: { open: boolean; onClose: () => void; channels: readonly Channel[]; linked: readonly string[]; onPick: (c: Channel) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const s = q.trim().toLocaleLowerCase();
    return channels.filter((c) => !linked.includes(c.key) && (!s || c.name.toLocaleLowerCase().includes(s) || String(c.number ?? '') === s)).slice(0, 60);
  }, [channels, linked, q]);
  return (
    <Sheet open={open} title={t('md.linkChannel')} onClose={onClose} closeLabel={t('common.close')}>
      <SearchField value={q} placeholder={t('md.searchChannels')} aria-label={t('md.searchChannels')} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} />
      {shown.length === 0 ? <p className="nx-muted">{channels.length ? t('md.noChannelsFound') : t('md.noChannels')}</p> : (
        <ul className="md-channels">
          {shown.map((c) => (
            <li key={c.key}><button type="button" className="md-channel" onClick={() => onPick(c)}><Icon name="plus" size={18} /><span className="md-channel__text"><strong>{c.name}</strong>{c.group && <span className="nx-caption nx-muted">{c.group}</span>}</span></button></li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function Events({ match }: { match: SportsMatch }) {
  const t = useT();
  return (
    <section className="md-panel" aria-labelledby="md-events">
      <h2 id="md-events" className="nx-overline">{t('md.events')}</h2>
      <ol className="md-events">
        {match.events!.map((e, i) => (
          <li key={i} className={`md-event md-event--${e.side}`}>
            <span className="md-event__min">{e.minute}{e.injuryTime ? `+${e.injuryTime}` : ''}'</span>
            <span>{t(EVENT_LABEL[e.kind])}{e.player ? ` · ${e.player}` : ''}{e.detail ? ` (${e.detail})` : ''}</span>
            <span className="nx-caption nx-muted">{e.side === 'home' ? match.home.short || match.home.name : match.away.short || match.away.name}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Statistics({ match }: { match: SportsMatch }) {
  const t = useT();
  const s = match.statistics!;
  const keys = Object.keys(s.home).filter((k) => k in s.away);
  if (!keys.length) return null;
  return (
    <section className="md-panel" aria-labelledby="md-stats">
      <h2 id="md-stats" className="nx-overline">{t('md.statistics')}</h2>
      <table className="md-stats">
        <thead><tr><th scope="col">{match.home.short || match.home.name}</th><th scope="col"><span className="md-hidden-label">{t('md.statistic')}</span></th><th scope="col">{match.away.short || match.away.name}</th></tr></thead>
        <tbody>{keys.map((k) => <tr key={k}><td>{s.home[k]}</td><th scope="row">{k.replace(/_/g, ' ')}</th><td>{s.away[k]}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

function Favourites({ match }: { match: SportsMatch }) {
  const t = useT();
  const { teams, competitions } = useMatchdayData();
 const star = (key: string, on: boolean, label: string, onClick: () => void) => (
    <Button key={key} variant="secondary" icon={on ? 'check' : 'star'} aria-pressed={on} onClick={onClick}>{label}</Button>
  );
  return (
    <section className="md-panel" aria-labelledby="md-favs">
      <h2 id="md-favs" className="nx-overline">{t('md.favourites')}</h2>
      <div className="row wrap">
        {[match.home, match.away].filter((x) => x.id && x.name).map((team) => star(`t:${team.id}`, team.id in teams, t('md.favouriteTeam', { name: team.name }), () => matchdayStore.toggleTeam({ id: team.id, name: team.name })))}
        {match.competition.name && star('c', match.competition.id in competitions, t('md.favouriteCompetition', { name: match.competition.name }), () => matchdayStore.toggleCompetition({ id: match.competition.id, name: match.competition.name }))}
      </div>
    </section>
  );
}
