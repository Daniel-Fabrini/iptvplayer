import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, SectionHeader, Skeleton, StateView } from '@nexus/ui';
import { countByGroup, groupByStatus, zonedYmd } from '@nexus/core';
import { useT } from '../../i18n';
import { useNow } from '../../layout/common';
import { useTimeZone } from '../timezone';
import { matchdayService, useDayFeed } from '../service';
import { useMatchdayData } from '../store';
import { errorText } from '../text';
import { Attribution, MatchdayBell, MatchRow } from './parts';
import './matchday.css';

const HOME_MATCHES = 4;

/** Home: today's football at a glance (live / upcoming / finished counters and a few matches). */
export function MatchdaySection() {
  const t = useT();
  const navigate = useNavigate();
  const zone = useTimeZone();
  const now = useNow(60_000);
  const ymd = zonedYmd(now, zone);
  const feed = useDayFeed(ymd);
  const { follows } = useMatchdayData();
  const list = useMemo(() => feed.data ?? [], [feed.data]);
  const counts = useMemo(() => countByGroup(list), [list]);
  const shown = useMemo(() => {
    const g = groupByStatus(list);
    // Followed matches first within each group, then live → upcoming → finished.
    const rank = (id: string) => (id in follows ? 0 : 1);
    return [...g.live, ...g.upcoming, ...g.finished].map((m, i) => ({ m, i })).sort((a, b) => rank(a.m.id) - rank(b.m.id) || a.i - b.i).slice(0, HOME_MATCHES).map((x) => x.m);
  }, [list, follows]);

  const counter = (group: 'live' | 'upcoming' | 'finished', label: string) => (
    <button type="button" className={`md-counter md-counter--${group}`} onClick={() => navigate(`/matchday?group=${group}`)}
      aria-label={`${label}: ${counts[group]}`}>
      <strong>{counts[group]}</strong><span>{label}</span>
    </button>
  );

  // Home shows matches or nothing: until a data source is set up, Matchday lives only in Settings.
  if (feed.status === 'unconfigured') return null;

  return (
    <section className="md-home" aria-label={t('md.title')}>
      <div className="md-home__head">
        <SectionHeader overline={t('md.overline')} title={t('md.title')}
          action={<span className="row md-home__actions"><MatchdayBell /><Button variant="ghost" onClick={() => navigate('/matchday')}>{t('md.seeAll')}</Button></span>} />
      </div>
      {feed.status === 'loading' && !feed.data ? (
        <div className="md-home__body" role="status" aria-label={t('common.loading')}><Skeleton height={64} /><Skeleton height={64} /></div>
      ) : feed.status === 'error' && !feed.data ? (
        <StateView kind="error" compact message={errorText(feed.error, t)} onRetry={() => void matchdayService.refreshDay(ymd)} />
      ) : (
        <div className="md-home__body">
          <div className="md-counters" role="group" aria-label={t('md.counters')}>
            {counter('live', t('md.group.live'))}
            {counter('upcoming', t('md.group.upcoming'))}
            {counter('finished', t('md.group.finished'))}
          </div>
          {feed.stale && <p className="md-stale nx-caption">{t('md.stale')}</p>}
          {shown.length === 0 ? <p className="inline-note">{t('md.noneToday')}</p> : (
            <div className="md-list" role="list" aria-label={t('md.today')}>
              {shown.map((m) => <MatchRow key={m.id} match={m} followed={m.id in follows} />)}
            </div>
          )}
          <Attribution />
        </div>
      )}
    </section>
  );
}
