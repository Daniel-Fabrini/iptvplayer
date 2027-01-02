import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Badge, ChannelLogo, Icon, ProgressBar, primaryImageSrc } from '@nexus/ui';
import { FadeImage } from '../home/HomeHero';
import { SPORT_PHOTOS } from '../../assets/sports/photos';
import { CRESTS_BASE } from './sportsCrestIndex';
import { isDecoded } from '../../data/crestIndex';
import { formatDate, formatTime, useLocale, useT, type MessageKey } from '../../i18n';
import { longPress, remoteRowKeys } from '../live/LiveRow';
import type { LiveChannel } from '../live/liveModel';
import { catchupAvailability, catchupUrl, defaultVariant, variantIndex, type Channel, type CrestSport, type Programme, type VariantGroup } from '@nexus/core';
import { usePreferredVariants, variantGroupsFor } from '../../state/channelVariants';
import { useChannels } from '../../data/DataContext';
import { useChannelPrefs } from '../../state/channelPrefs';
import { useOrganize } from '../../state/organize';
import { channelDedication, competitionNamesSport, crestSportOf, dayOffset, eventProgress, eventStatus, isAthleteEvent, isMarkedLive, normWords, officialChip, officialScore, shownStatus, type FollowKind, type OfficialChip, type OfficialMatch, type SportFilter, type SportsEvent } from './sportsModel';
import { nationalFlags } from './sportsCountries';
import './official.css';

/**
 * Pieces shared by the Sports hub, its calendar, an event's page and Home's "Desporto em direto" rail (Module 6):
 * the event's artwork (the guide's image, else our sport photograph, else the Carbon plate), the sides' badges
 * (initials; a free crest from Wikimedia Commons for a team sport's club or competition when one is found; the
 * country's flag for national teams), the status chip
 * (DIRETO in red, "Hoje 20:45", "Terminado", "Repetição") and the landscape event card.
 */

// ---------------------------------------------------------------- text

const CLUB = new Set(['fc', 'sc', 'cf', 'sad', 'afc', 'cfc', 'ac', 'cd', 'ud', 'sl', 'fk', 'sk', 'sv', 'bk', 'ssc', 'as', 'rc', 'cp', 'club', 'clube', 'bc', 'kk']);

/** Badge initials of a team / athlete / competition: club words skipped, first + last word ("Mock FC Aurora" → "MA"), one word → three letters. */
export function badgeInitials(name: string): string {
  const all = normWords(name).split(' ').filter(Boolean);
  const words = all.filter((w) => !CLUB.has(w));
  const use = words.length ? words : all;
  if (!use.length) return '?';
  if (use.length === 1) return [...use[0]!].slice(0, 3).join('').toUpperCase();
  return `${[...use[0]!][0]}${[...use[use.length - 1]!][0]}`.toUpperCase();
}

/** The hub's labels for an event, in the UI language. */
export function useEventText() {
  const t = useT();
  const locale = useLocale();
  return useMemo(() => {
    const time = (ms: number) => formatTime(ms, locale);
    const dayName = (ms: number, now: number) => {
      const d = dayOffset(now, ms);
      if (d === 0) return t('guide.today');
      if (d === 1) return t('guide.tomorrow');
      if (d === -1) return t('guide.yesterday');
      let wd = formatDate(ms, locale, { weekday: 'short' });
      if (locale.startsWith('pt') && !wd.endsWith('.')) wd = `${wd.slice(0, 3)}.`;
      return `${wd.charAt(0).toLocaleUpperCase(locale)}${wd.slice(1)} ${formatDate(ms, locale, { day: 'numeric' })}`;
    };
    /** "Hoje 20:45", "Amanhã 18:00", "Qua. 30 21:00". */
    const startLabel = (ms: number, now: number) => {
      const d = dayOffset(now, ms);
      if (d === 0) return t('sports.status.today', { time: time(ms) });
      if (d === 1) return t('sports.status.tomorrow', { time: time(ms) });
      return t('sports.status.day', { day: dayName(ms, now), time: time(ms) });
    };
    const replayLabel = (e: SportsEvent) => (e.replay === 'highlights' ? t('sports.status.highlights') : e.replay === 'delayed' ? t('sports.status.delayed') : t('sports.status.replay'));
    /** The event's sport, in words ("Fórmula 1", "MMA" — UFC, Bellator, PFL… —, "Voleibol", "Hóquei em patins"…). */
    const kind = (e: Pick<SportsEvent, 'sport' | 'discipline'>) => (e.sport === 'formula1' ? t('sports.formula1')
      : e.sport === 'ufc' ? t('sports.discipline.mma') : t(`sports.discipline.${e.discipline}` as MessageKey));
    /**
     * The competition line: the guide's competition (unless the title already starts with it), else the sport. A sport
     * other than football goes in front of a competition whose name does not say it ("Andebol · Taça de Portugal",
     * "Futsal · Liga Placard", "Ténis · Roland Garros"), so every card says which sport it is.
     */
    const overline = (e: SportsEvent) => {
      if (!e.competition && e.official) return competitionNameOf(e.official);
      if (!e.competition || e.title.startsWith(e.competition)) return kind(e);
      return e.sport !== 'football' && e.discipline !== 'other' && !competitionNamesSport(e) ? `${kind(e)} · ${e.competition}` : e.competition;
    };
    const competitionNameOf = (o: Pick<OfficialMatch, 'code' | 'competition'>) => {
      const key = `sports.fd.comp.${o.code}` as MessageKey;
      return t(key) === key ? o.competition : t(key);
    };
    /** When, in words, for a card's meta line / an accessible name. */
    const when = (e: SportsEvent, now: number) => {
      const chip = officialChip(e, now);
      if (chip) {
        const score = officialScore(e, now);
        return [officialLabel(chip), score ? t('sports.fd.score', { score }) : '', `${dayName(e.official!.kickoff, now)} ${time(e.official!.kickoff)}`].filter(Boolean).join(' · ');
      }
      if (e.official && !e.replay && eventStatus(e, now) !== 'finished') return t('sports.fd.kickoff', { time: startLabel(e.official.kickoff, now) });
      const s = eventStatus(e, now);
      const shown = shownStatus(e, now);
      if (s === 'live') return `${shown === 'replay' ? replayLabel(e) : shown === 'live' ? t('home.live') : t('sports.status.onAir')} · ${time(e.start)}–${time(e.stop)}`;
      if (s === 'finished') return `${t('sports.status.finished')} · ${dayName(e.start, now)} ${time(e.start)}`;
      return e.replay ? `${replayLabel(e)} · ${startLabel(e.start, now)}` : startLabel(e.start, now);
    };
    /** The time part of a card's meta line (the chip already says live / finished / replay). */
    const metaTime = (e: SportsEvent, now: number) => {
      const s = eventStatus(e, now);
      // A matched game: its official kick-off ("Início 20:45" on now / over, "Hoje 20:45" to come), not the airing's times.
      if (e.official && !e.replay) {
        const k = e.official.kickoff;
        if (officialChip(e, now) === 'finished' || s === 'finished') return `${dayName(k, now)} ${time(k)}`;
        return k <= now || s === 'live' ? t('sports.fd.kickoff', { time: time(k) }) : startLabel(k, now);
      }
      if (s === 'live') return `${time(e.start)}–${time(e.stop)}`;
      if (s === 'finished') return `${dayName(e.start, now)} ${time(e.start)}–${time(e.stop)}`;
      return startLabel(e.start, now);
    };
    const sportLabel = (s: SportFilter) => (s === 'all' ? t('sports.filter.all') : t(`sports.sport.${s}` as MessageKey));
    const kindLabel = (k: FollowKind) => t(`sports.kind.${k}` as MessageKey);
    /** A covered competition's name as the viewer says it ("Brasileirão", "Liga dos Campeões"), else the API's. */
    const competitionName = (code: string, fallback = code) => {
      const key = `sports.fd.comp.${code}` as MessageKey;
      const name = t(key);
      return name === key ? fallback : name;
    };
    /** An official state in words: Direto / Intervalo / Terminado / Adiado / Cancelado / Suspenso. */
    const officialLabel = (c: OfficialChip) => (c === 'live' ? t('home.live') : c === 'finished' ? t('sports.status.finished') : t(`sports.fd.${c}` as MessageKey));
    /** "Jornada 17", "Oitavos de final", "Fase de grupos · Grupo A". */
    const stageLabel = (o: Pick<OfficialMatch, 'stage' | 'matchday' | 'group'>) => {
      const group = o.group && /^GROUP_[A-Z0-9]{1,2}$/.test(o.group) ? t('sports.fd.group', { g: o.group.slice(6) }) : '';
      if (!o.stage || o.stage === 'REGULAR_SEASON') return [o.matchday ? t('sports.fd.matchday', { n: o.matchday }) : '', group].filter(Boolean).join(' · ');
      const key = `sports.fd.stage.${o.stage}` as MessageKey;
      const stage = t(key) === key ? o.stage.charAt(0) + o.stage.slice(1).toLowerCase().replace(/_/g, ' ') : t(key);
      return [stage, group, o.stage === 'LEAGUE_STAGE' && o.matchday ? t('sports.fd.matchday', { n: o.matchday }) : ''].filter(Boolean).join(' · ');
    };
    return { time, dayName, startLabel, replayLabel, kind, overline, when, metaTime, sportLabel, kindLabel, competitionName, officialLabel, stageLabel };
  }, [t, locale]);
}

// ---------------------------------------------------------------- visibility

/** True once the element has come near the viewport (and stays true): crests are looked up only for what is shown. */
export function useSeen<E extends Element>(margin = '160px'): [RefObject<E | null>, boolean] {
  const ref = useRef<E | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [seen, margin]);
  return [ref, seen];
}

// ---------------------------------------------------------------- artwork, badges, chips

/**
 * An event's artwork: the guide's own image for it when there is one; otherwise our photograph of the sport (bundled,
 * credited in Settings → Sobre); under both the Carbon plate. Images fade in; a failed one simply leaves the layer below.
 */
export function EventArt({ event, className = '' }: { event: Pick<SportsEvent, 'discipline' | 'icon'>; className?: string }) {
  return (
    <span className={`sports-art sports-art--${event.discipline} ${className}`} aria-hidden="true">
      <FadeImage src={SPORT_PHOTOS[event.discipline]} className="sports-art__photo" />
      {event.icon && <FadeImage key={event.icon} src={event.icon} className="sports-art__icon" />}
    </span>
  );
}

/** A crest of the bundled set (a file of the app: no proxy, no referrer games) rather than one from Wikimedia Commons. */
export const isBundledCrest = (url: string): boolean => url.startsWith(CRESTS_BASE);
/** A bundled round logo (the NBA set: already a disc), drawn larger on the plate than a crest. */
const isRoundLogo = (url: string): boolean => url.startsWith(`${CRESTS_BASE}basketball/`);

/**
 * A team's or competition's round badge: its crest when one is known (`src`: the bundled set, or Wikimedia Commons —
 * resolved with the hub's data, so the first paint already has it, never initials first); otherwise its initials on
 * the Champagne-on-Carbon plate; for a national team, its country's flag (`flag`: the device's emoji). A crest that
 * arrives later (a Wikidata answer) fades in; one that fails to load leaves the initials.
 */
export function SideBadge({ name, src, flag, className = '' }: { name: string; src?: string; flag?: string; className?: string }) {
  const [loaded, setLoaded] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  if (flag) {
    return (
      <span className={`sports-badge has-flag ${className}`} aria-hidden="true">
        <span className="sports-badge__flag">{flag}</span>
      </span>
    );
  }
  const crest = src && failed !== src ? src : undefined;
  const bundled = !!crest && isBundledCrest(crest);
  // A mostly white logo's own plate colour (its poster tile's), carried in the URL.
  const plate = crest?.match(/#plate=([0-9a-f]{6})$/)?.[1];
  // Decoded before the cards were revealed: painted at once. Otherwise it fades in once loaded (no layout jump: the
  // plate keeps its size).
  const ready = !!crest && (loaded === crest || isDecoded(crest));
  return (
    <span className={`sports-badge${crest ? ' has-crest' : ''}${crest?.endsWith('#dark') ? ' is-dark-plate' : ''}${plate ? ' has-plate' : ''} ${className}`} aria-hidden="true"
      style={plate ? { background: `#${plate}` } : undefined}>
      {!crest && <span className="sports-badge__mono">{badgeInitials(name)}</span>}
      {crest && (
        <img key={crest} src={bundled ? crest : primaryImageSrc(crest)} alt="" decoding="async" referrerPolicy="no-referrer"
          className={[ready && 'is-loaded', isRoundLogo(crest) && 'is-round'].filter(Boolean).join(' ') || undefined} onLoad={() => setLoaded(crest)} onError={() => setFailed(crest)} />
      )}
    </span>
  );
}

/**
 * How an event's sides are drawn. Badges (crest, initials or a national team's flag) only for a team sport — football,
 * futsal, basketball, volleyball, handball, hockey, American football, baseball, rugby; fights, tennis, motorsport,
 * other individual sports and events whose sport is not known show only their photo (the names stay in the text; an
 * athlete's country flag would be a guess).
 */
export function sideLook(event: Pick<SportsEvent, 'sport' | 'discipline' | 'participants'>): { badges: boolean; kind: 'team' | 'athlete'; sport?: CrestSport; flags?: [string, string] } {
  const sport = crestSportOf(event);
  return { badges: !!sport, kind: isAthleteEvent(event) ? 'athlete' : 'team', sport, flags: sport ? nationalFlags(event.participants) : undefined };
}

/** The sides of a team sport's event as badges ("vs" between two), or its competition's badge without sides; nothing otherwise. */
export function EventSides({ event, now, className = '' }: { event: SportsEvent; /** Shows a matched game's score instead of "vs". */ now?: number; className?: string }) {
  const look = sideLook(event);
  if (event.participants.length === 2) {
    if (!look.badges) return null;
    const score = now === undefined ? undefined : officialScore(event, now);
    return (
      <span className={`sports-sides${score ? ' has-score' : ''} ${className}`} aria-hidden="true">
        <SideBadge name={event.participants[0]!} src={event.crests?.sides?.[0]} flag={look.flags?.[0]} />
        {score ? <span className="sports-sides__score">{score}</span> : <span className="sports-sides__vs">{event.separator === '@' ? '@' : 'vs'}</span>}
        <SideBadge name={event.participants[1]!} src={event.crests?.sides?.[1]} flag={look.flags?.[1]} />
      </span>
    );
  }
  const sport = crestSportOf({ ...event, participants: [] });
  if (!sport) return null;
  const name = event.competition ?? event.title;
  return (
    <span className={`sports-sides sports-sides--single ${className}`} aria-hidden="true">
      <SideBadge name={name} src={event.crests?.comp} />
    </span>
  );
}

/**
 * DIRETO / AO VIVO (red, as in Live) only when the guide marks the airing live; "Em emissão" / "No ar" (neutral) when it
 * is on now without that mark; "Repetição" / "Reprise" for a replay; "Hoje 20:45"; "Terminado".
 */
export function StatusChip({ event, now }: { event: SportsEvent; now: number }) {
  const t = useT();
  const text = useEventText();
  const chip = officialChip(event, now);
  if (chip) return <OfficialChipView chip={chip} />;
  const s = shownStatus(event, now);
  if (s === 'replay') return <span className="sports-chip is-replay">{text.replayLabel(event)}</span>;
  if (s === 'live') return <Badge tone="live">{t('home.live')}</Badge>;
  if (s === 'onair') return <span className="sports-chip is-onair">{t('sports.status.onAir')}</span>;
  if (s === 'finished') return <span className="sports-chip is-finished">{t('sports.status.finished')}</span>;
  return <span className="sports-chip">{text.startLabel(event.start, now)}</span>;
}

/** An official state's chip (football-data.org): Direto in red as in Live, Intervalo in amber, the others neutral. */
export function OfficialChipView({ chip }: { chip: OfficialChip }) {
  const text = useEventText();
  if (chip === 'live') return <Badge tone="live">{text.officialLabel(chip)}</Badge>;
  return <span className={`sports-chip is-official is-${chip}`}>{text.officialLabel(chip)}</span>;
}

/** A crest served by football-data.org (a matched game's teams, or the covered leagues' crest index). */
export const isFootballDataCrest = (url: string): boolean => url.startsWith('https://crests.football-data.org/');

/** The first channel's logo and "+2" for the others. */
export function ChannelStack({ channels, className = '' }: { channels: readonly LiveChannel[]; className?: string }) {
  const first = channels[0];
  if (!first) return null;
  return (
    <span className={`sports-logos ${className}`} aria-hidden="true">
      <ChannelLogo name={first.name} src={first.logo} size={34} />
      {channels.length > 1 && <span className="sports-logos__more">+{channels.length - 1}</span>}
    </span>
  );
}

/** The channels of an event that the viewer may see (parental rules applied upstream), first airing first. */
export function eventChannels(e: Pick<SportsEvent, 'airings'>, byKey: ReadonlyMap<string, LiveChannel>): LiveChannel[] {
  const out: LiveChannel[] = [];
  for (const a of e.airings) { const c = byKey.get(a.channelKey); if (c && !out.includes(c)) out.push(c); }
  return out;
}

/**
 * Each channel once, as Live TV lists it ("Hide duplicate channels"): of a channel's quality versions that carry the
 * event, the one the viewer gets — the remembered choice, else the default (FHD², FHD, HD², HD…); the others stay in the
 * player's "Quality". A channel named after one competition ("Brasileirão") comes last: never the event's main one.
 */
export function collapseChannels(list: readonly LiveChannel[], index: ReadonlyMap<string, VariantGroup>, preferred: Readonly<Record<string, string>>): LiveChannel[] {
  const byGroup = new Map<string, LiveChannel[]>();
  for (const c of list) {
    const id = index.get(c.key)?.id ?? c.key;
    const l = byGroup.get(id);
    if (l) l.push(c); else byGroup.set(id, [c]);
  }
  const out = [...byGroup].map(([id, members]) => (members.length === 1 ? members[0]! : members.find((c) => c.key === preferred[id]) ?? defaultVariant(members)));
  const named = (c: LiveChannel) => channelDedication(c)?.kind === 'competition';
  return [...out.filter((c) => !named(c)), ...out.filter(named)];
}

/**
 * An event's channels as the hub lists them (versions collapsed; see collapseChannels). The version groups (Live TV's,
 * shared and cached) are read at the first card drawn, not on mount: Home's sports rail costs nothing until it shows.
 */
export function useEventChannels(byKey: ReadonlyMap<string, LiveChannel>): (e: Pick<SportsEvent, 'airings'>) => LiveChannel[] {
  const all = useChannels().data ?? NO_CHANNELS;
  const split = useOrganize().splitVariants;
  const prefs = useChannelPrefs();
  const preferred = usePreferredVariants();
  return useMemo(() => {
    let index: ReadonlyMap<string, VariantGroup> | undefined;
    return (e: Pick<SportsEvent, 'airings'>) => {
      index ??= variantIndex(variantGroupsFor(all, split, prefs));
      return collapseChannels(eventChannels(e, byKey), index, preferred);
    };
  }, [byKey, all, split, prefs, preferred]);
}
const NO_CHANNELS: readonly Channel[] = [];

/** A channel's own airing of an event (its time and title in that channel's guide). */
export const airingOf = (e: Pick<SportsEvent, 'airings'>, c: Pick<LiveChannel, 'key'>): Programme | undefined => e.airings.find((a) => a.channelKey === c.key)?.programme;

/**
 * What a channel can do with its airing of an event that has started: play it from the provider's archive (catch-up,
 * the same check and address as the TV guide's "Ver (arquivo)"), or not — no archive on that channel, or the airing
 * is older than the archive. Nothing is simulated: only the source's own catch-up.
 */
export type ArchiveState = { kind: 'archive' } | { kind: 'expired'; days: number } | { kind: 'none' };
export function archiveState(c: LiveChannel, p: Programme, now: number): ArchiveState {
  const a = catchupAvailability(c, p, now);
  if (a.status === 'available') return catchupUrl(c, p, now) ? { kind: 'archive' } : { kind: 'none' };
  return a.status === 'outside-window' ? { kind: 'expired', days: a.days } : { kind: 'none' };
}

/** The first channel (in airing order) whose archive can play its airing of the event, with that airing. */
export function archiveAiring(e: SportsEvent, channels: readonly LiveChannel[], now: number): { c: LiveChannel; p: Programme } | undefined {
  for (const c of channels) {
    const p = airingOf(e, c);
    if (p && p.start < now && archiveState(c, p, now).kind === 'archive') return { c, p };
  }
  return undefined;
}

// ---------------------------------------------------------------- card

export interface CardActions {
  open(e: SportsEvent): void;
  /** Hold OK / Menu / long-press: the event's options (watch / remind, details, follow). */
  options(e: SportsEvent): void;
}

/**
 * A landscape event card: the artwork with the status chip, the sides' badges, the channel's logo ("+2") and, live, the
 * red progress; under it the competition, the title and when / where. OK opens the event's page; holding OK (or Menu,
 * or a long-press) opens its options.
 */
export const EventCard = memo(function EventCard({ event, now, channels, followed, restoreKey, actions }: {
  event: SportsEvent; now: number; channels: readonly LiveChannel[]; followed: boolean; restoreKey: string; actions: CardActions;
}) {
  const t = useT();
  const text = useEventText();
  const s = eventStatus(event, now);
  const open = useCallback(() => actions.options(event), [actions, event]);
  const handlers = useMemo(() => ({ ...longPress(open), ...remoteRowKeys(open, 'sports-card') }), [open]);
  const where = channels[0]?.name;
  const label = t('sports.cardLabel', { title: event.title, competition: text.overline(event), when: text.when(event, now), channels: channels.map((c) => c.name).join(', ') || t('sports.channels', { count: 0 }) });
  return (
    <div role="listitem" className="sports-card-item" data-restore-key={restoreKey} {...handlers}>
      <button type="button" className={`sports-card is-${s}${event.replay ? ' is-replay' : ''}`} onClick={() => actions.open(event)} aria-label={followed ? `${label}, ${t('sports.followed')}` : label}>
        <span className="sports-card__media">
          <EventArt event={event} />
          <span className="sports-card__shade" aria-hidden="true" />
          <span className="sports-card__top"><StatusChip event={event} now={now} />{followed && <Icon name="star" size={14} filled className="sports-card__fav" />}</span>
          <EventSides event={event} now={now} className="sports-card__sides" />
          <ChannelStack channels={channels} className="sports-card__logos" />
          {s === 'live' && !event.replay && <ProgressBar value={eventProgress(event, now)} tone={isMarkedLive(event, now) ? 'live' : 'default'} className="sports-card__progress" label={t('common.progress')} />}
        </span>
        <span className="sports-card__comp">{text.overline(event)}</span>
        <span className="sports-card__title">{event.title}</span>
        <span className="sports-card__meta">{[text.metaTime(event, now), where].filter(Boolean).join(' · ')}</span>
      </button>
    </div>
  );
});
