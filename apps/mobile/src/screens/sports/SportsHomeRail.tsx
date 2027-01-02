import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Rail, SectionHeader } from '@nexus/ui';
import { useT } from '../../i18n';
import { whenIdle } from '../../state/playbackGate';
import { followIndex, useSportsFollows } from '../../state/sportsFollows';
import { useSportsData } from './sportsData';
import { useFootballDataRefresh } from '../../data/footballData';
import { useListingsRefresh } from '../../data/listings';
import { HOUR, eventStatus, importance, isFollowedEvent, isMarkedLive, oneCardPerEvent, type SportsEvent } from './sportsModel';
import { EventCard, useEventChannels, type CardActions } from './SportsParts';
import type { LiveChannel } from '../live/liveModel';
import './sports.css';

/** Home waits this long after its first paint (then for an idle moment) before the guide is read for sports. */
const HOME_DELAY_MS = 2500;
const NO_CHANNELS: ReadonlyMap<string, LiveChannel> = new Map();
/** Live events and those starting within this. */
const SOON = 3 * HOUR;

/**
 * Home's "Desporto agora" rail (Module 6): sports events on now (not replays) or starting in the next three hours, from
 * the list's guide — those the guide marks live first (only they wear the red live badge; the rest say "on air"). The guide is read for sports only once Home has been painted and the app is idle (never
 * on Home's start-up path), and the rail appears only when such events exist, after Home's own rails. Its cards are the
 * Sports hub's; OK opens the event's page in Sports.
 */
export function SportsHomeRail({ ready }: { ready: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!ready || enabled) return;
    let live = true;
    const id = setTimeout(() => { void whenIdle(3000).then(() => { if (live) setEnabled(true); }); }, HOME_DELAY_MS);
    return () => { live = false; clearTimeout(id); };
  }, [ready, enabled]);
  const sports = useSportsData(enabled);
  // Official football data (only with the key): the fixtures at most every 10 min while the rail is wanted.
  useFootballDataRefresh(enabled);
  const follows = useSportsFollows();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const index = useMemo(() => followIndex(follows), [follows]);
  const data = enabled ? sports.data : undefined;
  const channelsOf = useEventChannels(data?.channels ?? NO_CHANNELS);
  const items = useMemo(() => {
    if (!data) return [];
    const isFollowed = (e: SportsEvent) => isFollowedEvent(e, index);
    return oneCardPerEvent(data.events, now)
      .filter((e) => !e.replay && e.stop > now && e.start - now <= SOON)
      .sort((a, b) => {
        // What the guide marks live first, then the rest on now, then what starts soon (by time).
        const rank = (e: SportsEvent) => (isMarkedLive(e, now) ? 0 : eventStatus(e, now) === 'live' ? 1 : 2);
        const ra = rank(a), rb = rank(b);
        if (ra !== rb) return ra - rb;
        return ra < 2 ? importance(b, isFollowed(b)) - importance(a, isFollowed(a)) || a.start - b.start : a.start - b.start;
      })
      .slice(0, 16);
  }, [data, now, index]);
  // The TV listings' channels: each page at most every 3 h, only while the rail is on screen (setting on).
  useListingsRefresh(enabled && items.length > 0);
  const actions = useMemo<CardActions>(() => ({
    open: (e) => navigate(`/sports?event=${encodeURIComponent(e.id)}`),
    options: (e) => navigate(`/sports?event=${encodeURIComponent(e.id)}`),
  }), [navigate]);
  if (!data || !items.length) return null;
  const title = t('sports.homeRail');
  return (
    <section className="vod-rail home-rail sports-home-rail" data-nav-section="" aria-label={title}>
      <SectionHeader title={title} action={<Button variant="ghost" onClick={() => navigate('/sports')}>{t('home.seeAll')}</Button>} />
      <Rail label={title}>
        {items.map((e) => <EventCard key={e.id} event={e} now={now} channels={channelsOf(e)} followed={isFollowedEvent(e, index)} restoreKey={`home-sports:${e.id}`} actions={actions} />)}
      </Rail>
    </section>
  );
}
