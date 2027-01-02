import {
  LISTING_SOURCES, broadcasterChannels, broadcasterKey, findListingGame, listingFixtures, listingSideKeys, mergeListingRows,
  type BroadcasterIndex, type FdTeam, type ListingGame, type ListingRow, type ListingSource, type Programme,
} from '@nexus/core';
import type { LiveChannel } from '../live/liveModel';
import { nationalTeams } from './sportsCountries';
import {
  DAY, HOUR, MINUTE, PAST_WINDOW, competitionCountry, hash36, isInternationalCompetition, sidesMatch, teamKey, type Airing, type SportsEvent,
} from './sportsModel';

/**
 * The TV listings' channels in the Sports hub (core listings.ts: Trivela for Brazil, Onde Dá? for Portugal). Pure: the
 * data layer (sportsData.ts) applies it when the listings or the events change.
 *
 *  - Each listing game's broadcasters become the viewer's channels: the same name and number ("ESPN" ≠ "ESPN 2"), the
 *    listing's country first ("ESPN" from Trivela is the Brazilian ESPN, never "ESPN US"). A broadcaster the viewer has
 *    no channel for (Disney+, a YouTube channel, a generic "Premiere"…) is listed as "also on".
 *  - A guide event that is the game (core findListingGame: football, both teams, kick-off 45 min before to 3 h after the
 *    guide's start, never a replay) gains those channels after its own, one per channel (a channel already carrying it,
 *    in any quality version, is not added twice).
 *  - A game no guide event is, shown on at least one of the viewer's channels, becomes an event of its own (`source:
 *    'listing'`): football, from the kick-off for 115 minutes, with its channels; football-data then gives it its
 *    official state, score and crests. The same game in both listings is one game.
 * The listing's data is removed and applied again whenever it changes: nothing of an old listing stays.
 */

/** How long a game from a listing is taken to last (90 min, half-time, stoppages). */
export const LISTING_GAME_MINUTES = 115;
/** Games this far ahead are not shown (the guide rarely goes further; Onde Dá? lists about a week). */
const AHEAD = 8 * DAY;

export interface ListingContext {
  /** The viewer's visible channels by broadcaster name (core buildBroadcasterIndex). */
  index: BroadcasterIndex<LiveChannel>;
  /** A channel's quality-version group (Live TV's "Hide duplicate channels"): versions of one channel share it. */
  groupOf: (key: string) => string;
  /** The app's own team identity (the bundled crest index). */
  sameTeam?: (name: string, t: FdTeam) => boolean;
  now: number;
}

export interface GameChannels {
  /** Every version of each broadcaster's channel, with the listing that named it. */
  channels: { channel: LiveChannel; source: ListingSource }[];
  /** Broadcasters without a channel in the viewer's list (as the listing writes them). */
  also: { name: string; source: ListingSource }[];
}

/** A game's broadcasters among the viewer's channels (see the file's note). */
export function gameChannels(g: ListingGame, ctx: Pick<ListingContext, 'index'>): GameChannels {
  const channels: GameChannels['channels'] = [];
  const also: GameChannels['also'] = [];
  const seen = new Set<string>();
  const alsoKeys = new Set<string>();
  for (const b of g.broadcasters) {
    const list = broadcasterChannels(ctx.index, b.name, LISTING_SOURCES[b.source].country);
    if (!list.length) {
      const k = broadcasterKey(b.name)?.key ?? b.name.toLowerCase();
      if (!alsoKeys.has(k)) { alsoKeys.add(k); also.push(b); }
      continue;
    }
    for (const c of list) if (!seen.has(c.key)) { seen.add(c.key); channels.push({ channel: c, source: b.source }); }
  }
  return { channels, also };
}

/** The listing's game on one channel, as the hub's airings hold programmes (its time, its title, its competition). */
export function listingProgramme(g: Pick<ListingGame, 'home' | 'away' | 'kickoff' | 'competition'>, c: Pick<LiveChannel, 'epgId'>): Programme {
  return {
    channelId: c.epgId, title: `${g.home} x ${g.away}`, start: g.kickoff, stop: g.kickoff + LISTING_GAME_MINUTES * MINUTE,
    ...(g.competition ? { category: g.competition } : {}),
  };
}

/** The events without anything a listing gave them (the listing-made events gone). The same array when there was nothing. */
export function withoutListings(events: readonly SportsEvent[]): readonly SportsEvent[] {
  let changed = false;
  const out: SportsEvent[] = [];
  for (const e of events) {
    if (e.source === 'listing') { changed = true; continue; }
    if (!e.listing && !e.airings.some((a) => a.listing)) { out.push(e); continue; }
    changed = true;
    const { listing: _l, ...rest } = e;
    out.push({ ...rest, airings: e.airings.filter((a) => !a.listing) });
  }
  return changed ? out : events;
}

const uniq = <T,>(l: readonly T[]): T[] => [...new Set(l)];

/**
 * The events with the listings' channels and the listing-made events (see the file's note), in time order, and the
 * channels they now use (for the hub's channel map). The same array when the listings change nothing.
 */
export function withListings(events: readonly SportsEvent[], rows: readonly ListingRow[], ctx: ListingContext): { events: readonly SportsEvent[]; channels: LiveChannel[] } {
  const base = withoutListings(events);
  if (!rows.length) return { events: base, channels: [] };
  const from = ctx.now - PAST_WINDOW - LISTING_GAME_MINUTES * MINUTE, to = ctx.now + AHEAD;
  const games = mergeListingRows(rows.filter((r) => r.kickoff >= from && r.kickoff <= to), ctx.sameTeam);
  if (!games.length) return { events: base, channels: [] };
  const mapped = games.map((g) => gameChannels(g, ctx));
  // Only the listings of the viewer's market say where else a game is shown: a listing none of whose broadcasters is in
  // the list (Brazilian channels for a Portuguese list) adds no "also on" names.
  const market = new Set(mapped.flatMap((m) => m.channels.map((c) => c.source)));
  const fixtures = listingFixtures(games);
  const claimed = new Set<number>();
  const used = new Map<string, LiveChannel>();
  let changed = base !== events;

  const out = base.map((e) => {
    const i = findListingGame(e, fixtures, ctx.sameTeam);
    if (i === undefined) return e;
    claimed.add(i);
    const g = games[i]!, m = mapped[i]!;
    const groups = new Set(e.airings.map((a) => ctx.groupOf(a.channelKey)));
    const add: Airing[] = [];
    for (const { channel, source } of m.channels) {
      if (groups.has(ctx.groupOf(channel.key)) || e.airings.some((a) => a.channelKey === channel.key)) continue;
      add.push({ channelKey: channel.key, programme: listingProgramme(g, channel), listing: source });
      used.set(channel.key, channel);
    }
    const also = m.also.filter((b) => market.has(b.source));
    if (!add.length && !also.length) return e;
    changed = true;
    const sources = uniq([...add.map((a) => a.listing!), ...also.map((b) => b.source)]);
    const next: SportsEvent = { ...e, airings: [...e.airings, ...add], listing: { sources, also: also.map((b) => b.name) } };
    // The listing says it is football: a match whose sport nobody named takes it.
    if (next.guessedSport) { delete next.guessedSport; next.sport = 'football'; next.discipline = 'football'; }
    return next;
  });

  // Games no guide event is, on one of the viewer's channels: events of their own — unless the guide has the same two
  // teams close by anyway (its clock is off, two spellings tie): no double.
  const guideSides = out.filter((e) => e.participants.length === 2 && !e.replay).map((e) => ({ e, keys: e.participants.map(teamKey) }));
  games.forEach((g, i) => {
    const m = mapped[i]!;
    if (claimed.has(i) || !m.channels.length) return;
    const keys = listingSideKeys(g);
    if (guideSides.some(({ e, keys: k }) => Math.abs(e.start - g.kickoff) <= 3 * HOUR && sidesMatch(k, keys))) return;
    const also = m.also.filter((b) => market.has(b.source));
    const airings: Airing[] = m.channels.map(({ channel, source }) => { used.set(channel.key, channel); return { channelKey: channel.key, programme: listingProgramme(g, channel), listing: source }; });
    const country = competitionCountry(g.competition);
    out.push({
      id: `l${hash36(keys.join('|'))}${Math.round(g.kickoff / MINUTE).toString(36)}`,
      key: `football|${keys.join('|')}`,
      sport: 'football', discipline: 'football',
      international: isInternationalCompetition(g.competition) || nationalTeams([g.home, g.away]),
      title: `${g.home} vs ${g.away}`, participants: [g.home, g.away], separator: 'vs',
      ...(g.competition ? { competition: g.competition } : {}),
      start: g.kickoff, stop: g.kickoff + LISTING_GAME_MINUTES * MINUTE,
      // The women's marker stays in the guide-like title: such a game never takes a men's official fixture.
      rawTitle: `${g.home} x ${g.away}${g.women ? ' (F)' : ''}`,
      liveFlag: false, airings, source: 'listing',
      listing: { sources: uniq([...m.channels.map((c) => c.source), ...also.map((b) => b.source)]), also: also.map((b) => b.name) },
      ...(country ? { country } : {}),
    });
    changed = true;
  });
  if (!changed) return { events, channels: [] };
  return { events: out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title)), channels: [...used.values()] };
}
