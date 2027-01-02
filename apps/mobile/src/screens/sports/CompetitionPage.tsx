import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fdSeasonLabel, fdTableColumns, fdZone, fdZonesOf, formatFdScore, teamNameKey, type FdColumn, type FdMatch, type FdStandings, type FdTable, type FdTeam } from '@nexus/core';
import { Button, Icon, Skeleton, StateView } from '@nexus/ui';
import { useT, type MessageKey } from '../../i18n';
import { remoteLikely } from '../../layout/remoteNavigation';
import { ensureCompetition, useCompetitionData, type FdSnapshot } from '../../data/footballData';
import type { LiveChannel } from '../live/liveModel';
import { matchTeam, type CrestIndex } from './sportsCrestIndex';
import type { FollowIndex, SportsEvent } from './sportsModel';
import { eventsByFixture } from './sportsOfficial';
import { OfficialChipView, SideBadge, useEventText } from './SportsParts';
import { CompetitionLogo, FdAttribution, FormDots, useCrestIndex } from './SportsOfficial';

/**
 * A covered competition's page (`/sports?competition=<code>`; football-data.org, free plan): its logo, name and season
 * in a hero header, then three tabs — Classificação (the table: position, crest, team, games, W / D / L, goal
 * difference, points and, when the API gives it, the form; zones only where the competition's format fixes them, the
 * viewer's followed teams marked), Marcadores (rank, player, team, goals, assists, penalties) and Jogos (on now, coming
 * up, results — each linked to its Sports event when the viewer's guide has a channel for it, else "Sem canal na sua
 * lista"). Cached data shows at once with its age while it is refreshed; with none, a loading state, then an error with
 * Retry. A phone's table keeps position, team, games and points; wider screens add the other columns. TV: tabs, rows
 * and links are all reachable with the D-pad; the focused row is marked.
 */
type Tab = 'table' | 'scorers' | 'games';
const TABS: readonly Tab[] = ['table', 'scorers', 'games'];

/** "há 5 min", "há 2 h" (the data's age). */
function useAge(): (at: number, now: number) => string {
  const t = useT();
  return (at, now) => {
    const min = Math.max(0, Math.floor((now - at) / 60_000));
    if (min < 1) return t('sports.fd.updatedNow');
    const time = min < 60 ? t('sports.fd.minutes', { n: min }) : min < 48 * 60 ? t('sports.fd.hours', { n: Math.floor(min / 60) }) : t('sports.fd.days', { n: Math.floor(min / 1440) });
    return t('sports.fd.updated', { time });
  };
}

/** A team's crest in the table: the bundled one first (the owner's choice), else football-data's. */
function teamCrest(index: CrestIndex | undefined, team: FdTeam): string | undefined {
  if (index) {
    const ctx = team.country ? { country: team.country } : {};
    const e = matchTeam(index, team.name, ctx) ?? (team.shortName ? matchTeam(index, team.shortName, ctx) : undefined);
    if (e) return index.base + e.file;
  }
  return team.crest;
}

/** The table's width, for its columns (a phone never scrolls it sideways). */
function useWidth(ref: React.RefObject<HTMLElement | null>, fallback: number): number {
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const x = el.getBoundingClientRect().width; if (x > 0) setW(x); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function CompetitionPage({ code, events, now, channelsOf, follows, tv, onClose, onOpenEvent }: {
  code: string; events: readonly SportsEvent[]; now: number; channelsOf: (e: SportsEvent) => LiveChannel[]; follows: FollowIndex; tv: boolean;
  onClose: () => void; onOpenEvent: (e: SportsEvent) => void;
}) {
  const t = useT();
  const text = useEventText();
  const age = useAge();
  const fd = useCompetitionData(code);
  const index = useCrestIndex();
  const rootRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<Tab>('table');
  const standings = fd.standings[code];
  const scorers = fd.scorers[code];
  const matches = useMemo(() => (fd.matches?.data ?? []).filter((m) => m.competition.code === code), [fd.matches, code]);
  const name = text.competitionName(code, standings?.data.name ?? scorers?.data.name);
  const emblem = standings?.data.emblem ?? scorers?.data.emblem ?? matches[0]?.competition.emblem;
  const season = fdSeasonLabel(standings?.data.season ?? scorers?.data.season);
  const matchday = standings?.data.season?.currentMatchday ?? scorers?.data.season?.currentMatchday;
  const shownAt = tab === 'scorers' ? scorers?.at : tab === 'games' ? fd.matches?.at : standings?.at;

  // Opening: the top, the first tab focused (remote).
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (main) main.scrollTop = 0;
    if (remoteLikely()) rootRef.current?.querySelector<HTMLElement>('[data-nav-primary]')?.focus({ preventScroll: true });
  }, [code]);

  const tabKeys = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = TABS.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
    if (i < 0 || i >= TABS.length) return;
    e.preventDefault();
    setTab(TABS[i]!);
    rootRef.current?.querySelector<HTMLElement>(`#sports-comp-tab-${TABS[i]}`)?.focus();
  };

  return (
    <article ref={rootRef} className={`sports-comp${tv ? ' is-tv' : ''}`} aria-labelledby="sports-comp-title" data-nav-snap=""
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <header className="sports-comp__hero">
        {!remoteLikely() && <button type="button" className="sports-page__back sports-comp__back" onClick={onClose} aria-label={t('detail.back')}><Icon name="back" size={20} /></button>}
        <CompetitionLogo code={code} name={name} emblem={emblem} index={index} className="sports-comp__logo" />
        <div className="sports-comp__heading">
          <p className="sports-comp__overline">{[t('sports.sport.football'), season ? t('sports.fd.season', { season }) : ''].filter(Boolean).join(' · ')}</p>
          <h1 id="sports-comp-title" className="sports-comp__title">{name}</h1>
          <p className="sports-comp__meta">
            {matchday ? <span>{t('sports.fd.matchday', { n: matchday })}</span> : null}
            {shownAt ? <span className="sports-comp__age">{age(shownAt, now)}</span> : null}
          </p>
        </div>
      </header>

      <div className="sports-comp__tabs" role="tablist" aria-label={name} data-nav-scroll-top="">
        {TABS.map((x, i) => (
          <button key={x} id={`sports-comp-tab-${x}`} type="button" role="tab" aria-selected={tab === x} aria-controls={`sports-comp-panel-${x}`}
            tabIndex={tab === x ? 0 : -1} className={`sports-comp__tab${tab === x ? ' is-active' : ''}`} data-nav-primary={i === 0 ? '' : undefined}
            onClick={() => setTab(x)} onKeyDown={tabKeys}>
            {t(`sports.fd.tab.${x}` as MessageKey)}
          </button>
        ))}
      </div>

      <div id={`sports-comp-panel-${tab}`} role="tabpanel" aria-labelledby={`sports-comp-tab-${tab}`} className="sports-comp__panel">
        {tab === 'table' && <TablePanel code={code} fd={fd} index={index} follows={follows} tv={tv} />}
        {tab === 'scorers' && <ScorersPanel code={code} fd={fd} index={index} follows={follows} />}
        {tab === 'games' && <GamesPanel matches={matches} events={events} now={now} channelsOf={channelsOf} index={index} onOpenEvent={onOpenEvent} />}
      </div>
      <FdAttribution className="sports-comp__credit" />
    </article>
  );
}

/** Loading, or an error with Retry, when there is nothing cached yet. */
function NoData({ fd, resource, onRetry, empty }: { fd: FdSnapshot; resource: string; onRetry: () => void; empty: string }) {
  const t = useT();
  if (fd.loading.includes(resource) || (!fd.errors[resource])) {
    return (
      <div className="sports-comp__loading" role="status" aria-busy="true" aria-label={t('sports.fd.loading')}>
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={38} />)}
      </div>
    );
  }
  const error = fd.errors[resource]!.error;
  return (
    <StateView kind={error === 'not-found' || error === 'forbidden' ? 'empty' : 'error'} icon="sports" title={error === 'not-found' || error === 'forbidden' ? empty : t('sports.fd.loadError')}
      action={<Button icon="refresh" data-nav-primary="" onClick={onRetry}>{t('common.retry')}</Button>} />
  );
}

const followedTeam = (f: FollowIndex, team: FdTeam) => f.teams.has(teamNameKey(team.name)) || (!!team.shortName && f.teams.has(teamNameKey(team.shortName)));

function TablePanel({ code, fd, index, follows, tv }: { code: string; fd: FdSnapshot; index?: CrestIndex; follows: FollowIndex; tv: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const width = useWidth(ref, tv ? 960 : typeof window !== 'undefined' ? window.innerWidth : 400);
  const data: FdStandings | undefined = fd.standings[code]?.data;
  if (!data) return <div ref={ref}><NoData fd={fd} resource={`standings:${code}`} empty={t('sports.fd.noTable')} onRetry={() => ensureCompetition(code, 'standings', true)} /></div>;
  if (!data.tables.length) return <div ref={ref}><StateView kind="empty" icon="sports" title={t('sports.fd.noTable')} /></div>;
  const hasForm = data.tables.some((x) => x.rows.some((r) => r.form?.length));
  const cols = fdTableColumns(tv ? Math.max(width, 900) : width, hasForm);
  const several = data.tables.length > 1;
  return (
    <div ref={ref} className="sports-table-wrap">
      {data.tables.map((table, i) => (
        <StandingsTable key={`${table.stage}:${table.group ?? i}`} code={code} table={table} cols={cols} index={index} follows={follows} title={several ? tableTitle(table, t) : undefined} />
      ))}
    </div>
  );
}

function tableTitle(table: FdTable, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  if (table.group) return t('sports.fd.group', { g: table.group.replace(/^GROUP_/, '') });
  const key = `sports.fd.stage.${table.stage}` as MessageKey;
  return t(key) === key ? table.stage : t(key);
}

const NUMERIC: Record<Exclude<FdColumn, 'form'>, (r: FdTable['rows'][number]) => string> = {
  played: (r) => `${r.played}`, won: (r) => `${r.won}`, draw: (r) => `${r.draw}`, lost: (r) => `${r.lost}`,
  goalDifference: (r) => (r.goalDifference > 0 ? `+${r.goalDifference}` : `${r.goalDifference}`), points: (r) => `${r.points}`,
};

function StandingsTable({ code, table, cols, index, follows, title }: { code: string; table: FdTable; cols: FdColumn[]; index?: CrestIndex; follows: FollowIndex; title?: string }) {
  const t = useT();
  const zones = fdZonesOf(code, table);
  return (
    <section className="sports-table-block" aria-label={title}>
      {title && <h2 className="sports-table-block__title">{title}</h2>}
      <table className="sports-table">
        <thead>
          <tr>
            <th scope="col" className="is-pos">{t('sports.fd.col.pos')}</th>
            <th scope="col" className="is-team">{t('sports.fd.col.team')}</th>
            {cols.map((c) => <th key={c} scope="col" className={`is-num is-${c}`}><abbr title={t(`sports.fd.colName.${c}` as MessageKey)}>{t(`sports.fd.col.${c}` as MessageKey)}</abbr></th>)}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r) => {
            const zone = fdZone(code, table, r.position);
            const followed = followedTeam(follows, r.team);
            const team = r.team.shortName ?? r.team.name;
            return (
              <tr key={r.team.id} tabIndex={0} className={[zone && `is-zone is-${zone}`, followed && 'is-followed'].filter(Boolean).join(' ') || undefined}
                aria-label={`${t('sports.fd.rowLabel', { pos: r.position, team, points: r.points, played: r.played })}${zone ? `, ${t(`sports.fd.zone.${zone}` as MessageKey)}` : ''}${followed ? `, ${t('sports.followed')}` : ''}`}>
                <td className="is-pos"><span className="sports-table__pos">{r.position}</span></td>
                <td className="is-team">
                  <span className="sports-table__team">
                    <SideBadge name={team} src={teamCrest(index, r.team)} className="sports-table__crest" />
                    <span className="sports-table__name">{team}</span>
                    {followed && <Icon name="star" size={13} filled className="sports-table__fav" />}
                  </span>
                </td>
                {cols.map((c) => (c === 'form'
                  ? <td key={c} className="is-form"><FormDots form={r.form} /></td>
                  : <td key={c} className={`is-num is-${c}`}>{NUMERIC[c](r)}</td>))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {zones.length > 0 && (
        <ul className="sports-table__legend" aria-label={t('sports.fd.legend')}>
          {zones.map((z) => <li key={z} className={`is-${z}`}><span className="sports-table__swatch" aria-hidden="true" />{t(`sports.fd.zone.${z}` as MessageKey)}</li>)}
        </ul>
      )}
    </section>
  );
}

function ScorersPanel({ code, fd, index, follows }: { code: string; fd: FdSnapshot; index?: CrestIndex; follows: FollowIndex }) {
  const t = useT();
  const data = fd.scorers[code]?.data;
  if (!data) return <NoData fd={fd} resource={`scorers:${code}`} empty={t('sports.fd.noScorers')} onRetry={() => ensureCompetition(code, 'scorers', true)} />;
  if (!data.scorers.length) return <StateView kind="empty" icon="sports" title={t('sports.fd.noScorers')} />;
  const anyAssists = data.scorers.some((s) => s.assists !== undefined);
  const anyPens = data.scorers.some((s) => s.penalties !== undefined);
  return (
    <ol className="sports-scorers" aria-label={t('sports.fd.tab.scorers')} style={{ ['--cols' as string]: 1 + Number(anyAssists) + Number(anyPens) }}>
      <li className="sports-scorers__head" aria-hidden="true">
        <span className="is-rank">{t('sports.fd.col.pos')}</span><span className="is-player">{t('sports.fd.col.player')}</span>
        {anyAssists && <span className="is-num is-assists"><abbr title={t('sports.fd.colName.assists')}>{t('sports.fd.col.assists')}</abbr></span>}
        {anyPens && <span className="is-num is-pens"><abbr title={t('sports.fd.colName.penalties')}>{t('sports.fd.col.penalties')}</abbr></span>}
        <span className="is-num is-goals">{t('sports.fd.col.goals')}</span>
      </li>
      {data.scorers.map((s, i) => {
        const team = s.team.shortName ?? s.team.name;
        const followed = followedTeam(follows, s.team);
        const same = i > 0 && data.scorers[i - 1]!.rank === s.rank;
        return (
          <li key={`${s.player}:${s.team.id}`} tabIndex={0} className={`sports-scorer${i < 3 ? ' is-podium' : ''}${followed ? ' is-followed' : ''}`}
            aria-label={`${t('sports.fd.scorerLine', { rank: s.rank, player: s.player, team, goals: s.goals })}${s.assists ? `, ${t('sports.fd.colName.assists')} ${s.assists}` : ''}${s.penalties ? `, ${t('sports.fd.colName.penalties')} ${s.penalties}` : ''}`}>
            <span className={`is-rank${same ? ' is-same' : ''}`} aria-hidden="true">{same ? '' : s.rank}</span>
            <span className="is-player" aria-hidden="true">
              <SideBadge name={team} src={teamCrest(index, s.team)} className="sports-scorer__crest" />
              <span className="sports-scorer__text"><span className="sports-scorer__name">{s.player}</span><span className="sports-scorer__team">{team}</span></span>
            </span>
            {anyAssists && <span className="is-num is-assists" aria-hidden="true">{s.assists ?? '–'}</span>}
            {anyPens && <span className="is-num is-pens" aria-hidden="true">{s.penalties ?? '–'}</span>}
            <span className="is-num is-goals" aria-hidden="true">{s.goals}</span>
          </li>
        );
      })}
    </ol>
  );
}

function GamesPanel({ matches, events, now, channelsOf, index, onOpenEvent }: {
  matches: readonly FdMatch[]; events: readonly SportsEvent[]; now: number; channelsOf: (e: SportsEvent) => LiveChannel[]; index?: CrestIndex; onOpenEvent: (e: SportsEvent) => void;
}) {
  const t = useT();
  const byFixture = useMemo(() => eventsByFixture(events), [events]);
  const live = matches.filter((m) => m.state === 'live' || m.state === 'halftime');
  const upcoming = matches.filter((m) => m.state === 'scheduled' || ((m.state === 'postponed' || m.state === 'suspended' || m.state === 'cancelled') && m.kickoff > now));
  const results = matches.filter((m) => m.state === 'finished').reverse();
  if (!matches.length) return <StateView kind="empty" icon="sports" title={t('sports.fd.noGames')} />;
  const group = (id: string, title: string, list: readonly FdMatch[]) => list.length > 0 && (
    <section key={id} className="sports-games__group" aria-label={title}>
      <h2 className="sports-games__title">{title}</h2>
      <div className="sports-games__rows" role="list">
        {list.map((m) => <GameRow key={m.id} match={m} event={byFixture.get(m.id)} now={now} channelsOf={channelsOf} index={index} onOpenEvent={onOpenEvent} />)}
      </div>
    </section>
  );
  return <div className="sports-games">{group('live', t('sports.fd.live'), live)}{group('upcoming', t('sports.fd.upcoming'), upcoming)}{group('results', t('sports.fd.results'), results)}</div>;
}

function GameRow({ match: m, event, now, channelsOf, index, onOpenEvent }: {
  match: FdMatch; event?: SportsEvent; now: number; channelsOf: (e: SportsEvent) => LiveChannel[]; index?: CrestIndex; onOpenEvent: (e: SportsEvent) => void;
}) {
  const t = useT();
  const text = useEventText();
  const channel = event ? channelsOf(event)[0] : undefined;
  const home = m.home.shortName ?? m.home.name, away = m.away.shortName ?? m.away.name;
  const chip = m.state === 'scheduled' ? undefined : m.state;
  // The result once played; before, "vs" (the kick-off is already in the row's first column).
  const mid = m.score && chip !== 'postponed' && chip !== 'cancelled' ? formatFdScore(m.score) : 'vs';
  const where = channel ? t('sports.fd.onChannel', { channel: channel.name }) : t('sports.fd.noChannel');
  const label = [`${home} – ${away}`, chip ? text.officialLabel(chip) : '', m.score ? t('sports.fd.score', { score: formatFdScore(m.score) }) : '', `${text.dayName(m.kickoff, now)} ${text.time(m.kickoff)}`, text.stageLabel(m), where].filter(Boolean).join(', ');
  const body = (
    <>
      <span className="sports-game__when" aria-hidden="true">
        <span className="sports-game__day">{text.dayName(m.kickoff, now)}</span>
        {chip ? <OfficialChipView chip={chip} /> : <span className="sports-game__time">{text.time(m.kickoff)}</span>}
      </span>
      <span className="sports-game__match" aria-hidden="true">
        <span className="sports-game__side is-home"><span className="sports-game__name">{home}</span><SideBadge name={home} src={teamCrest(index, m.home)} className="sports-game__crest" /></span>
        <span className={`sports-game__mid${m.score ? ' is-score' : ''}`}>{mid}</span>
        <span className="sports-game__side is-away"><SideBadge name={away} src={teamCrest(index, m.away)} className="sports-game__crest" /><span className="sports-game__name">{away}</span></span>
      </span>
      <span className={`sports-game__where${channel ? ' has-channel' : ''}`} aria-hidden="true">
        {channel ? <Icon name="play" size={13} /> : <Icon name="info" size={13} />}{where}
      </span>
    </>
  );
  return (
    <div role="listitem" className={`sports-game${event ? ' is-linked' : ''}`} data-restore-key={`fixture:${m.id}`}>
      {event
        ? <button type="button" className="sports-game__main" aria-label={label} onClick={() => onOpenEvent(event)}>{body}</button>
        : <div className="sports-game__main" tabIndex={0} role="group" aria-label={label}>{body}</div>}
    </div>
  );
}
