import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppBar, Button, Chip, ChipRow, IconButton, SearchField, Skeleton, StateView, Switch } from '@nexus/ui';
import { addDaysYmd, filterMatches, groupByStatus, isYmd, zonedMidnight, zonedYmd, type MatchFilter, type SportsMatch } from '@nexus/core';
import { formatDate, useT } from '../../i18n';
import { useNow } from '../../layout/common';
import { useTimeZone } from '../timezone';
import { matchdayService, useDayFeed } from '../service';
import { useMatchdayData } from '../store';
import { errorText, needsSettings } from '../text';
import { Attribution, FeedStatus, MatchdayBell, MatchRow, SetupEmpty } from './parts';
import './matchday.css';

type Group = NonNullable<MatchFilter['group']>;
const GROUPS: readonly Group[] = ['all', 'live', 'upcoming', 'finished', 'followed'];
const GROUP_LABEL = { all: 'md.group.all', live: 'md.group.live', upcoming: 'md.group.upcoming', finished: 'md.group.finished', followed: 'md.group.followed', other: 'md.group.other' } as const;

const uniq = <T,>(list: readonly T[], key: (x: T) => string | undefined, label: (x: T) => string) => {
  const m = new Map<string, string>();
  for (const x of list) { const k = key(x); if (k && !m.has(k)) m.set(k, label(x)); }
  return [...m].sort((a, b) => a[1].localeCompare(b[1]));
};

/** All matches of a day with filters. Group and date live in the URL (?group=live&date=2026-12-03). */
export function MatchdayScreen() {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const zone = useTimeZone();
  const now = useNow(60_000);
  const today = zonedYmd(now, zone);
  const date = isYmd(params.get('date')) ? params.get('date')! : today;
  const groupParam = params.get('group') as Group | null;
  const group: Group = groupParam && GROUPS.includes(groupParam) ? groupParam : 'all';
  const [competitionId, setCompetition] = useState('');
  const [country, setCountry] = useState('');
  const [teamId, setTeam] = useState('');
  const [query, setQuery] = useState('');
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const feed = useDayFeed(date);
  const data = useMatchdayData();

  const setParam = (k: string, v: string | undefined) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const list = useMemo(() => feed.data ?? [], [feed.data]);
  const competitions = useMemo(() => uniq(list, (m) => m.competition.id, (m) => m.competition.name), [list]);
  const countries = useMemo(() => uniq(list, (m) => m.competition.country, (m) => m.competition.country!), [list]);
  const teams = useMemo(() => uniq(list.flatMap((m) => [m.home, m.away]), (x) => x.id || undefined, (x) => x.name), [list]);
  const fav = useMemo(() => ({ teams: new Set(Object.keys(data.teams)), competitions: new Set(Object.keys(data.competitions)), followed: new Set(Object.keys(data.follows)) }), [data]);
  const shown = useMemo<SportsMatch[]>(() => {
    const filtered = filterMatches(list, { group, competitionId: competitionId || undefined, country: country || undefined, teamId: teamId || undefined, query, favouritesOnly }, fav);
    const g = groupByStatus(filtered);
    return [...g.live, ...g.upcoming, ...g.finished, ...g.other];
  }, [list, group, competitionId, country, teamId, query, favouritesOnly, fav]);

  const dayLabel = (ymd: string) => (ymd === today ? t('md.today') : ymd === addDaysYmd(today, -1) ? t('md.yesterday') : ymd === addDaysYmd(today, 1) ? t('md.tomorrow')
    : formatDate(zonedMidnight(ymd, zone) + 12 * 3_600_000, undefined, { weekday: 'short', day: 'numeric', month: 'short' }));
  const filtersActive = !!(competitionId || country || teamId || query || favouritesOnly || group !== 'all');
  const clearFilters = () => { setCompetition(''); setCountry(''); setTeam(''); setQuery(''); setFavouritesOnly(false); setParam('group', undefined); };

  return (
    <div className="screen screen--matchday">
      <div className="sticky-top">
        <AppBar
          leading={<IconButton icon="back" label={t('common.back')} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/home'))} />}
          title={<h1 className="nx-title2">{t('md.title')}</h1>}
          trailing={<span className="row"><MatchdayBell /><IconButton icon="settings" label={t('md.settings.title')} onClick={() => navigate('/settings/matchday')} /></span>} />
        {feed.status !== 'unconfigured' && (
          <div className="md-filters">
            <div className="md-dates" role="group" aria-label={t('md.date')}>
              <IconButton icon="rewind" size="sm" label={t('md.prevDay')} onClick={() => setParam('date', addDaysYmd(date, -1))} />
              {[-1, 0, 1].map((d) => { const y = addDaysYmd(today, d); return <Chip key={d} selected={date === y} onClick={() => setParam('date', d === 0 ? undefined : y)}>{dayLabel(y)}</Chip>; })}
              <IconButton icon="forward" size="sm" label={t('md.nextDay')} onClick={() => setParam('date', addDaysYmd(date, 1))} />
              <label className="md-date-input">
                <input type="date" value={date} aria-label={t('md.pickDate')} onChange={(e) => { if (isYmd(e.target.value)) setParam('date', e.target.value === today ? undefined : e.target.value); }} />
              </label>
            </div>
            <ChipRow label={t('md.filter')}>
              {GROUPS.map((g) => <Chip key={g} selected={group === g} onClick={() => setParam('group', g === 'all' ? undefined : g)}>{t(GROUP_LABEL[g])}</Chip>)}
            </ChipRow>
            <SearchField value={query} placeholder={t('md.search')} aria-label={t('md.search')} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
            <div className="md-selects">
              <Select label={t('md.competition')} value={competitionId} onChange={setCompetition} options={competitions} all={t('md.allCompetitions')} />
              <Select label={t('md.country')} value={country} onChange={setCountry} options={countries} all={t('md.allCountries')} />
              <Select label={t('md.team')} value={teamId} onChange={setTeam} options={teams} all={t('md.allTeams')} />
              <label className="md-switch-row"><span>{t('md.favouritesOnly')}</span><Switch label={t('md.favouritesOnly')} checked={favouritesOnly} onChange={setFavouritesOnly} /></label>
            </div>
          </div>
        )}
      </div>

      <div className="md-content">
        {feed.status === 'unconfigured' ? <SetupEmpty /> : feed.status === 'loading' && !feed.data ? (
          <div className="md-list" role="status" aria-label={t('common.loading')}>{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={72} />)}</div>
        ) : feed.status === 'error' && !feed.data ? (
          <StateView kind="error" title={t('md.loadError')} message={errorText(feed.error, t)} onRetry={() => void matchdayService.refreshDay(date)}
            action={needsSettings(feed.error) ? <Button variant="secondary" onClick={() => navigate('/settings/matchday')}>{t('md.setup.action')}</Button> : undefined} />
        ) : (
          <>
            <FeedStatus feed={feed} onRefresh={() => void matchdayService.refreshDay(date)} />
            {feed.error && <p className="md-note nx-caption" role="alert">{errorText(feed.error, t)}</p>}
            {shown.length === 0 ? (
              <div className="md-empty">
                <p className="nx-muted">{list.length === 0 ? t('md.noneOnDay', { day: dayLabel(date) }) : t('md.noneFiltered')}</p>
                {filtersActive && list.length > 0 && <Button variant="secondary" onClick={clearFilters}>{t('md.clearFilters')}</Button>}
              </div>
            ) : (
              <div className="md-list" role="list" aria-label={t('md.matchesOn', { day: dayLabel(date) })}>
                {shown.map((m) => <MatchRow key={m.id} match={m} followed={m.id in data.follows} />)}
              </div>
            )}
            <Attribution />
          </>
        )}
      </div>
    </div>
  );
}

function Select({ label, value, onChange, options, all }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; all: string }) {
  return (
    <label className="md-select">
      <span className="nx-caption nx-muted">{label}</span>
      <select className="nx-field__input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{all}</option>
        {options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}
