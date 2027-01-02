import { useEffect, useState } from 'react';
import { FD_ATTRIBUTION, FD_COMPETITION_CODES, fdStandingOf, formatFdScore } from '@nexus/core';
import { Button, Icon, Rail } from '@nexus/ui';
import { formatDate, useLocale, useT, type MessageKey } from '../../i18n';
import { loadCrestIndex } from '../../data/crestIndex';
import { ensureCompetition, useFootballData } from '../../data/footballData';
import { competitionLogo, type CrestIndex } from './sportsCrestIndex';
import { officialChip, type SportsEvent } from './sportsModel';
import { OfficialChipView, SideBadge, useEventText } from './SportsParts';

/**
 * The Sports hub's official football data (football-data.org, see data/footballData.ts): the attribution its terms
 * require, a matched game's panel on its event page (state, competition, stage, official kick-off, both teams' places
 * in the table) and the covered competitions' row. Only shown in a build with the key, and only with data.
 */

/** The bundled crest index (loaded once for the session), for the competitions' own logos. */
export function useCrestIndex(): CrestIndex | undefined {
  const [index, setIndex] = useState<CrestIndex | undefined>();
  useEffect(() => { let live = true; void loadCrestIndex().then((i) => { if (live) setIndex(i); }); return () => { live = false; }; }, []);
  return index;
}

/** "Resultados e horários oficiais (com atraso) · Football data provided by the Football-Data.org API" (verbatim). */
export function FdAttribution({ className = '' }: { className?: string }) {
  const t = useT();
  return (
    <p className={`sports-fd-credit ${className}`}>
      <span>{t('sports.fd.source')}</span><span aria-hidden="true"> · </span><span lang="en">{FD_ATTRIBUTION}</span>
    </p>
  );
}

/** A competition's round logo (the bundled one first, else the API's emblem; its initials when neither loads). */
export function CompetitionLogo({ code, name, emblem, index, className = '' }: { code: string; name: string; emblem?: string; index?: CrestIndex; className?: string }) {
  return <SideBadge name={name} src={competitionLogo(index, code, emblem)} className={`sports-comp-logo ${className}`} />;
}

/** The last results as dots (V / E / D), oldest first; nothing when the API gives none. */
export function FormDots({ form }: { form?: readonly ('W' | 'D' | 'L')[] }) {
  const t = useT();
  if (!form?.length) return null;
  return (
    <span className="sports-form" aria-label={`${t('sports.fd.colName.form')}: ${form.map((f) => t(`sports.fd.form.${f}` as MessageKey)).join(' ')}`}>
      {form.map((f, i) => <span key={i} className={`sports-form__dot is-${f}`} aria-hidden="true">{t(`sports.fd.form.${f}` as MessageKey)}</span>)}
    </span>
  );
}

/** The official kick-off in the viewer's own time zone ("sáb., 2 jan., 11:30 WET"). */
export function useKickoffText(): (ms: number) => string {
  const locale = useLocale();
  return (ms: number) => formatDate(ms, locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
}

/**
 * A matched game's official panel on its event page: the competition (logo, local name, stage / matchday) with the way
 * to its table and scorers, the state and the official kick-off, a shoot-out's result, each team's place in the table
 * ("3.º · 33 pts", with its form when the API gives it) and the attribution.
 */
export function OfficialPanel({ event, now, onCompetition }: { event: SportsEvent; now: number; onCompetition?: (code: string) => void }) {
  const t = useT();
  const text = useEventText();
  const kickoff = useKickoffText();
  const fd = useFootballData();
  const index = useCrestIndex();
  const o = event.official!;
  useEffect(() => { ensureCompetition(o.code, 'standings'); }, [o.code]);
  const chip = officialChip(event, now);
  const standings = fd.standings[o.code]?.data;
  const places = o.teams.map((team) => ({ team, row: fdStandingOf(standings, team.id) }));
  const name = text.competitionName(o.code, o.competition);
  const stage = text.stageLabel(o);
  return (
    <section className="sports-official" aria-label={name}>
      <div className="sports-official__head">
        <CompetitionLogo code={o.code} name={name} emblem={o.emblem} index={index} />
        <span className="sports-official__comp">
          <span className="sports-official__name">{name}</span>
          {stage && <span className="sports-official__stage">{stage}</span>}
        </span>
        {onCompetition && <Button variant="secondary" icon="sort" className="sports-official__link" onClick={() => onCompetition(o.code)}>{t('sports.fd.openCompetition')}</Button>}
      </div>
      <p className="sports-official__when">
        {chip && <OfficialChipView chip={chip} />}
        <span>{t('sports.fd.officialKickoff', { when: kickoff(o.kickoff) })}</span>
        {chip && o.penalties && <span className="sports-official__pens">{t('sports.fd.penalties', { score: formatFdScore({ home: o.penalties[0], away: o.penalties[1] }) })}</span>}
      </p>
      {places.some((p) => p.row) && (
        <div className="sports-official__table" aria-label={t('sports.fd.standingsTitle')}>
          {places.map(({ team, row }, i) => (
            <div key={team.id} className="sports-official__team">
              <span className="sports-official__side">{event.participants[i]}</span>
              {row ? <span className="sports-official__place">{t('sports.fd.position', { pos: row.position, points: row.points })}</span> : <span className="sports-official__place is-none">—</span>}
              <FormDots form={row?.form} />
            </div>
          ))}
        </div>
      )}
      <FdAttribution />
    </section>
  );
}

/** "Competições": the free plan's competitions as logo tiles (the bundled logo first); OK opens one's page. */
export function CompetitionsRail({ onOpen }: { onOpen: (code: string) => void }) {
  const t = useT();
  const text = useEventText();
  const index = useCrestIndex();
  const fd = useFootballData();
  const emblemOf = (code: string) => fd.standings[code]?.data.emblem ?? fd.scorers[code]?.data.emblem ?? fd.matches?.data.find((m) => m.competition.code === code)?.competition.emblem
    ?? `https://crests.football-data.org/${code}.png`;
  const title = t('sports.fd.competitions');
  return (
    <section className="vod-rail sports-rail sports-comps" data-nav-section="" data-rail="competitions" aria-label={title}>
      <div className="sports-comps__head">
        <h2 className="sports-comps__title"><Icon name="sort" size={18} />{title}</h2>
      </div>
      <Rail label={title}>
        {FD_COMPETITION_CODES.map((code) => {
          const name = text.competitionName(code);
          return (
            <div role="listitem" key={code} className="sports-comps__item" data-restore-key={`competitions:${code}`}>
              <button type="button" className="sports-comp-tile" onClick={() => onOpen(code)} aria-label={`${name}, ${t('sports.fd.openCompetition')}`}>
                <CompetitionLogo code={code} name={name} emblem={emblemOf(code)} index={index} />
                <span className="sports-comp-tile__name">{name}</span>
              </button>
            </div>
          );
        })}
      </Rail>
    </section>
  );
}
