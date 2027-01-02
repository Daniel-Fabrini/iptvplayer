import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { catchupInfo, channelCategory, defaultVariant, variantIndex, type Channel, type EpgIndex, type VariantGroup } from '@nexus/core';
import { useChannels, useEpg } from '../../data/DataContext';
import { useParental } from '../../state/parentalPin';
import { useSources } from '../../sources/useSources';
import { DEMO_SOURCE_ID } from '../../sources/SourceManager';
import { lookupTeamSports, sportOfTeam } from '../../data/teamSports';
import { loadCrestIndex, preloadImages, within } from '../../data/crestIndex';
import { cachedCrest, lookupCrests, warmCrestCache } from '../../data/sportsCrests';
import { eventCrests, knowsTeam, matchTeam, sportsKnowing, teamIdentity, teamSetsFor, type CrestIndex } from './sportsCrestIndex';
import { fdSnapshot, fdTeamIndex, subscribeFd, type FdSnapshot } from '../../data/footballData';
import { withOfficial } from './sportsOfficial';
import { variantGroupsFor } from '../../state/channelVariants';
import { useChannelPrefs } from '../../state/channelPrefs';
import { useOrganize } from '../../state/organize';
import { localeStore } from '../../i18n';
import type { LiveChannel } from '../live/liveModel';
import {
  DAY, EventCollector, HOUR, MAX_PAST_DAYS, PAST_WINDOW, applyTeamSports, carries, channelDedication, channelHints, classifyProgramme, competitionBase, competitionCountry, crestSportOf,
  eventStatus, isSportsChannel, teamSportCandidates, type CollectorOptions, type EventCrests, type SportsEvent,
} from './sportsModel';
import { addToBroadcasterIndex, fdIndexCrests, type BroadcasterIndex, type CrestQuery, type FdTeam, type ListingRow } from '@nexus/core';
import { listingsSnapshot, subscribeListings } from '../../data/listings';
import { withListings } from './sportsListings';

/**
 * The Sports hub's events, built from the channel list and the guide only when Sports (or Home's "Desporto em direto"
 * rail, once Home is idle) asks for them — never at start-up. 20 000 channels and days of guide are walked in slices
 * of a few milliseconds (the TV never freezes), from 6 hours ago (3 days on channels with catch-up) to the end of the
 * guide. Channels whose name / group / category is not sports only have their listings with a sports category or an
 * event-shaped title looked at. One result per guide / channel list / parental state, shared by every screen.
 *
 * Once the whole guide is read, matches whose sport nobody named (`guessedSport`, shown as "other") get the sport their
 * two teams play when Wikidata names the same single team sport for both (data/teamSports.ts: only team names are
 * sent, results kept 30 days, nothing changes offline). The hub, its filters and the photos follow.
 *
 * Crests are resolved here too, so the hub's and Home's cards share them and paint with them from the first frame: the
 * bundled set (the owner's football crests and league logos, data/crestIndex.ts — loaded in parallel with the first
 * pass, at most INDEX_CAP_MS waited for), else a Wikidata answer already known (data/sportsCrests.ts, read from memory).
 * Before the first cards are revealed, their crests are decoded (at most PRELOAD_CAP_MS). Teams still without one are
 * looked up on Wikidata in the background for the events on now and coming up; a crest found then fades in.
 */

export interface SportsData {
  /** Every event, in time order (status comes from the time when shown). */
  events: SportsEvent[];
  /** Channels by key: those carrying an event and the sports channels. */
  channels: ReadonlyMap<string, LiveChannel>;
  /** Channels whose name / group / category says sports (the "Canais de desporto" rail), in list order. */
  sportsChannels: LiveChannel[];
  /** Sports listings that are not events (magazines, news, studio shows). */
  programming: number;
  /** The longest archive (days, ≤ 3) of a channel carrying an event: the calendar's past days. */
  catchupDays: number;
}

export type SportsState =
  | { status: 'idle' | 'loading'; data?: SportsData; progress: number }
  | { status: 'ready'; data: SportsData; progress: 1 };

const isDemoChannel = (c: Channel) => !c.sourceId || c.sourceId === DEMO_SOURCE_ID;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/**
 * Yields to the event loop between slices: a MessageChannel task (no 4 ms clamp, so slicing does not slow the build on
 * a TV box), every fourth yield a timer so the browser also gets frames to paint.
 */
let yields = 0;
const channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : undefined;
const waiting: (() => void)[] = [];
if (channel) channel.port1.onmessage = () => waiting.shift()?.();
const defaultYield = () => new Promise<void>((r) => {
  if (!channel || ++yields % 4 === 0) { setTimeout(r, 0); return; }
  waiting.push(r);
  channel.port2.postMessage(0);
});
const toLive = (c: Channel): LiveChannel => ({ ...c, cat: channelCategory(c) });

/**
 * Builds the hub's data. Pure apart from yielding: `yieldFn` is awaited whenever a slice of work took `sliceMs`, and
 * `isCancelled` stops a build that a newer guide made useless.
 */
export async function buildSportsData(
  all: readonly Channel[], epg: Pick<EpgIndex, 'range' | 'has'>, at: number,
  { keep = () => true, yieldFn = defaultYield, sliceMs = 10, isCancelled = () => false, onProgress, around, collect }: {
    /** Channels the viewer may see (parental rules); the others never reach the hub. */
    keep?: (c: Channel) => boolean; yieldFn?: () => Promise<void>; sliceMs?: number; isCancelled?: () => boolean; onProgress?: (p: number) => void;
    /** What the event collector may know: the channels' quality versions, the teams' identities (bundled crests). */
    collect?: CollectorOptions;
    /** Only the listings this close to `at` (first pass: what is on now and soon, ready in a moment on a big guide). */
    around?: { before: number; after: number };
  } = {},
): Promise<SportsData | undefined> {
  const byGuide = new Map<string, LiveChannel[]>();
  const sportsChannels: LiveChannel[] = [];
  const channels: LiveChannel[] = [];
  const sportsKeys = new Set<string>();
  let sliceStart = now();
  // Pass 1 (sliced too: 20 000 channels): the visible channels, the sports ones, grouped by guide id.
  for (let i = 0; i < all.length; i++) {
    const raw = all[i]!;
    if (keep(raw)) {
      const c = toLive(raw);
      channels.push(c);
      if (isSportsChannel(c)) { sportsChannels.push(c); sportsKeys.add(c.key); }
      if (c.epgId && epg.has(c.epgId)) {
        const list = byGuide.get(c.epgId);
        if (list) list.push(c); else byGuide.set(c.epgId, [c]);
      }
    }
    if ((i & 255) === 255 && now() - sliceStart >= sliceMs) {
      await yieldFn();
      if (isCancelled()) return undefined;
      sliceStart = now();
    }
  }
  const collector = new EventCollector(collect);
  let programming = 0;
  let done = 0;
  const total = byGuide.size || 1;
  const to = around ? at + around.after : at + 15 * DAY;
  for (const [id, group] of byGuide) {
    const sports = group.some((c) => sportsKeys.has(c.key));
    const archive = Math.min(MAX_PAST_DAYS, group.reduce((m, c) => Math.max(m, catchupInfo(c)?.days ?? 0), 0));
    const from = around ? at - around.before : at - Math.max(PAST_WINDOW, archive * DAY);
    // Channels named after one competition / sport ("Brasileirão", "Premiere", "NBA TV") often carry another channel's
    // guide (the same id): the listings are read with the general channels' hints, and such a channel is listed only for
    // an event of its own competition / sport — last, never as the event's main channel.
    const dedication = group.map((c) => channelDedication(c));
    const general = group.filter((_, i) => !dedication[i]);
    const channelText = sports ? channelHints(general.length ? general : group) : '';
    const borrowed = general.length > 0;
    const order = group.map((_, i) => i).sort((a, b) => Number(!!dedication[a]) - Number(!!dedication[b]));
    const allKeys = order.map((i) => group[i]!.key);
    const dedicated = general.length < group.length;
    for (const p of epg.range(id, from, to)) {
      const c = classifyProgramme(p, sports, channelText);
      if (c.kind === 'event') {
        const keys = dedicated ? order.filter((i) => carries(dedication[i], c, borrowed)).map((i) => group[i]!.key) : allKeys;
        if (keys.length) collector.add(keys, p, c);
      } else if (c.kind === 'programming') programming++;
    }
    done++;
    if (now() - sliceStart >= sliceMs) {
      onProgress?.(done / total);
      await yieldFn();
      if (isCancelled()) return undefined;
      sliceStart = now();
    }
  }
  const events = collector.finish();
  const byKey = new Map<string, LiveChannel>();
  for (const c of channels) byKey.set(c.key, c);
  // The competition's country (it picks a club among namesakes for crests): from the competition, else from a channel
  // named after one ("Brasileirão"). Never the channel's own country (a Brazilian channel shows the Premier League).
  for (const e of events) {
    const country = competitionCountry(e.competition) ?? competitionCountry(e.airings.map((a) => byKey.get(a.channelKey)?.name ?? '').join(' · '));
    if (country) e.country = country;
  }
  const used = new Map<string, LiveChannel>();
  let catchupDays = 0;
  for (const e of events) {
    for (const a of e.airings) {
      const c = byKey.get(a.channelKey);
      if (!c) continue;
      used.set(c.key, c);
      catchupDays = Math.max(catchupDays, Math.min(MAX_PAST_DAYS, catchupInfo(c)?.days ?? 0));
    }
  }
  for (const c of sportsChannels) used.set(c.key, c);
  return { events, channels: used, sportsChannels, programming, catchupDays };
}

// ---------------------------------------------------------------- shared cache

const NO_GROUPS: readonly VariantGroup[] = [];
interface Entry {
  channels: readonly Channel[]; epg: unknown; sig: string; groups: readonly VariantGroup[]; state: SportsState; token: number;
  /** Channels the viewer may see (parental rules): the TV listings' channels are looked for among them. */
  keep: (c: Channel) => boolean;
}
let entry: Entry | null = null;
let token = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const IDLE: SportsState = { status: 'idle', progress: 0 };
/** The first pass: listings from 5 hours ago (a match on air started at most that long ago) to 4 hours ahead. */
const NEAR = { before: 5 * 60 * 60 * 1000, after: 4 * 60 * 60 * 1000 };
/** The longest the first cards wait for the crest index (a file of the app: normally a few ms) and for their crests' images. */
const INDEX_CAP_MS = 1200;
const PRELOAD_CAP_MS = 400;
/** The crest index once read (the background lookups and the teams' sports re-resolve crests with it). */
let crestIndex: CrestIndex | undefined;

/**
 * The Wikidata queries of an event's sides / competition without a bundled crest (team sports only). A football side
 * the bundled set knows but could not pick among namesakes is not asked: it keeps its initials.
 */
function wikidataQueries(e: SportsEvent, index = crestIndex): { at: 'a' | 'b' | 'comp'; q: CrestQuery }[] {
  const sport = crestSportOf(e);
  if (!sport) return [];
  const out: { at: 'a' | 'b' | 'comp'; q: CrestQuery }[] = [];
  const country = e.country ? { country: e.country } : {};
  const sets = index ? teamSetsFor(index, e) : [];
  const ask = (i: 0 | 1) => !e.crests?.sides?.[i] && !sets.some((set) => knowsTeam(set, e.participants[i]!));
  if (e.participants.length === 2) {
    if (ask(0)) out.push({ at: 'a', q: { sport, kind: 'team', name: e.participants[0]!, ...country } });
    if (ask(1)) out.push({ at: 'b', q: { sport, kind: 'team', name: e.participants[1]!, ...country } });
  } else if (e.competition && !e.crests?.comp) out.push({ at: 'comp', q: { sport, kind: 'competition', name: competitionBase(e.competition) } });
  return out;
}

/**
 * The football-data crests of a football event's sides, for sides without a bundled crest: its matched fixture's teams
 * (the same teams surely), else the covered leagues' crest index under its context rules — never for a side the bundled
 * set knows but could not pick among namesakes (it keeps its initials).
 */
function footballDataCrests(e: SportsEvent, index: CrestIndex | undefined): [string | undefined, string | undefined] {
  if (e.discipline !== 'football' || e.participants.length !== 2) return [undefined, undefined];
  const official = e.official?.teams;
  const fd = fdTeamIndex();
  const ctx = e.country ? { country: e.country } : {};
  const known = (name: string) => !!index && knowsTeam(index, name);
  const fromIndex = fd && (!official?.[0]?.crest || !official[1]?.crest)
    ? fdIndexCrests(fd, { participants: e.participants, discipline: e.discipline, country: e.country, competition: e.competition ?? e.official?.competition },
      (name) => (index ? matchTeam(index, name, ctx)?.country : undefined))
    : undefined;
  return [0, 1].map((i) => official?.[i]?.crest ?? (known(e.participants[i]!) ? undefined : fromIndex?.[i])) as [string | undefined, string | undefined];
}

/**
 * An event's crests: the bundled set first (the owner's choice), then football-data's (see footballDataCrests), then
 * Wikidata answers already known. Undefined when it has none.
 */
function crestsOf(e: SportsEvent, index: CrestIndex | undefined): EventCrests | undefined {
  // A competition named only by football-data still gives the bundled set its context (country, division).
  const bundled = index ? eventCrests(index, e.competition || !e.official ? e : { ...e, competition: e.official.competition }) : undefined;
  const sides: [string | undefined, string | undefined] = [bundled?.sides?.[0], bundled?.sides?.[1]];
  if (!sides[0] || !sides[1]) {
    const fd = footballDataCrests(e, index);
    sides[0] ??= fd[0];
    sides[1] ??= fd[1];
  }
  let comp = bundled?.comp;
  const known: EventCrests | undefined = sides[0] || sides[1] || comp ? { ...(sides[0] || sides[1] ? { sides: [sides[0], sides[1]] } : {}), ...(comp ? { comp } : {}) } : undefined;
  for (const { at, q } of wikidataQueries({ ...e, crests: known }, index)) {
    const url = cachedCrest(q);
    if (!url) continue;
    if (at === 'a') sides[0] = url; else if (at === 'b') sides[1] = url; else comp = url;
  }
  return sides[0] || sides[1] || comp ? { ...(sides[0] || sides[1] ? { sides } : {}), ...(comp ? { comp } : {}) } : undefined;
}

/** Resolves every event's crests in place (events fresh from a build, not shown yet). */
function resolveCrests(events: SportsEvent[], index: CrestIndex | undefined): void {
  for (const e of events) { const c = crestsOf(e, index); if (c) e.crests = c; else delete e.crests; }
}

/** The app's own identity of an official team (the bundled crest index): "Inter de Milão" = "FC Internazionale Milano". */
function sameTeam(name: string, t: FdTeam): boolean {
  if (!crestIndex) return false;
  const ctx = t.country ? { country: t.country } : {};
  const a = matchTeam(crestIndex, name, ctx);
  if (!a) return false;
  return a === (matchTeam(crestIndex, t.name, ctx) ?? (t.shortName ? matchTeam(crestIndex, t.shortName, ctx) : undefined));
}

/** The football data the events were last enriched with (only a change of fixtures or teams re-enriches them). */
let appliedFd: Pick<FdSnapshot, 'matches' | 'teams' | 'available'> | undefined;

/**
 * The events with their official fixtures (football-data.org, when this build has the key) and, where that changed
 * something, their crests again. Returns the same array when nothing changed.
 */
function officialize(events: SportsEvent[], s: FdSnapshot = fdSnapshot()): SportsEvent[] {
  appliedFd = { matches: s.matches, teams: s.teams, available: s.available };
  const matches = s.available ? s.matches?.data ?? [] : [];
  const { events: out, changed } = withOfficial(events, matches, s.matches?.at ?? 0, sameTeam);
  if (!changed.length) return events;
  const fresh = new Set(changed);
  return out.map((e) => (fresh.has(e) ? { ...e, crests: crestsOf(e, crestIndex) } : e));
}

/** New fixtures or teams: the shared events are enriched again (their cards update; nothing is rebuilt). */
function onFootballData(): void {
  const s = fdSnapshot();
  if (appliedFd && appliedFd.matches === s.matches && appliedFd.teams === s.teams && appliedFd.available === s.available) return;
  const current = entry?.state.data;
  if (!entry || !current) { appliedFd = undefined; return; }
  const teamsChanged = appliedFd?.teams !== s.teams;
  let events = officialize(current.events, s);
  // New crests of the covered leagues' teams: every football event may have some now.
  if (teamsChanged) {
    let changed = false;
    const next = events.map((e) => {
      if (e.discipline !== 'football') return e;
      const c = crestsOf(e, crestIndex);
      if (JSON.stringify(c) === JSON.stringify(e.crests)) return e;
      changed = true;
      return { ...e, crests: c };
    });
    if (changed) events = next;
  }
  if (events === current.events) return;
  entry = { ...entry, state: { ...entry.state, data: { ...current, events } } } as Entry;
  emit();
}
subscribeFd(onFootballData);

/**
 * The crests of the cards the viewer sees first, to decode before they are revealed: what is on now, then the events
 * nearest to now (just finished or about to start), replays last. A card with two sides shows their crests; one
 * without, its competition's.
 */
function firstCrests(events: readonly SportsEvent[], now: number, limit = 24): string[] {
  const order = (e: SportsEvent) => (e.replay ? 2 : eventStatus(e, now) === 'live' ? 0 : 1);
  const near = (e: SportsEvent) => Math.min(Math.abs(e.start - now), Math.abs(e.stop - now));
  const shown = [...events].sort((a, b) => order(a) - order(b) || near(a) - near(b)).slice(0, limit);
  return shown.flatMap((e) => (e.participants.length === 2 ? e.crests?.sides ?? [] : [e.crests?.comp])).filter((u): u is string => !!u);
}

/**
 * What the collector may know: a channel's quality-version group and the default version among some (the same groups as
 * Live TV's "Hide duplicate channels"), a team's identity in a sport from the bundled crests (once the index is read).
 */
export function collectorOptions(groups: readonly VariantGroup[]): CollectorOptions {
  const index = variantIndex(groups);
  return {
    channelGroup: (key) => index.get(key)?.id ?? key,
    defaultVersion: (keys) => {
      const g = index.get(keys[0] ?? '');
      const present = g ? g.variants.filter((v) => keys.includes(v.key)) : [];
      return present.length ? defaultVariant(present).key : undefined;
    },
    sideId: (name, discipline) => (crestIndex ? teamIdentity(crestIndex, name, discipline) : undefined),
  };
}

// ---------------------------------------------------------------- TV listings (Trivela, Onde Dá?)

/** The listing rows the shared events were last given (only a change of rows applies them again). */
let appliedRows: readonly ListingRow[] | undefined;
/** The viewer's channels by broadcaster name, for one build (entry token): built in slices the first time listings need it. */
let broadcasters: { token: number; index?: BroadcasterIndex<LiveChannel>; pending?: Promise<void> } | undefined;
let groupsOf: { groups: readonly VariantGroup[]; of: (key: string) => string } | undefined;
const groupOfFor = (groups: readonly VariantGroup[]) => {
  if (groupsOf?.groups !== groups) { const index = variantIndex(groups); groupsOf = { groups, of: (key) => index.get(key)?.id ?? key }; }
  return groupsOf.of;
};

/** Builds the broadcaster index of the current build's visible channels (sliced: 20 000 channels never freeze the TV). */
function ensureBroadcasters(mine: number): void {
  if (!entry || entry.token !== mine || (broadcasters?.token === mine && (broadcasters.index || broadcasters.pending))) return;
  const { channels: all, keep } = entry;
  const byKey: BroadcasterIndex<LiveChannel>['byKey'] = new Map();
  const slot: { token: number; index?: BroadcasterIndex<LiveChannel>; pending?: Promise<void> } = { token: mine };
  broadcasters = slot;
  slot.pending = (async () => {
    let sliceStart = now();
    for (let i = 0; i < all.length; i++) {
      const c = all[i]!;
      if (keep(c)) addToBroadcasterIndex(byKey, toLive(c));
      if ((i & 255) === 255 && now() - sliceStart >= 8) {
        await defaultYield();
        if (entry?.token !== mine) return;
        sliceStart = now();
      }
    }
    slot.index = { byKey };
    slot.pending = undefined;
    if (entry?.token === mine) onListings(true);
  })().catch(() => { slot.pending = undefined; });
}

/**
 * The data with the TV listings' channels and listing-made events (sportsListings.ts), when the setting is on and the
 * broadcaster index is ready (else it is started and the listings follow). New events get their crests here; the caller
 * adds the official fixtures. The same object when nothing changed.
 */
function applyListings(data: SportsData, mine: number): SportsData {
  const rows = listingsSnapshot().rows;
  const index = broadcasters?.token === mine ? broadcasters.index : undefined;
  if (rows.length && !index) { ensureBroadcasters(mine); return data; }
  appliedRows = rows;
  if (!entry || entry.token !== mine) return data;
  const { events, channels } = withListings(data.events, index ? rows : [], { index: index ?? { byKey: new Map() }, groupOf: groupOfFor(entry.groups), sameTeam, now: Date.now() });
  if (events === data.events) return data;
  let map = data.channels;
  const missing = channels.filter((c) => !map.has(c.key));
  if (missing.length) { const m = new Map(map); for (const c of missing) m.set(c.key, c); map = m; }
  return { ...data, channels: map, events: events.map((e) => (e.source === 'listing' && !e.crests ? { ...e, crests: crestsOf(e, crestIndex) } : e)) };
}

/** New listing rows (or the index just built, `force`): the shared events are given them again (nothing is rebuilt). */
function onListings(force = false): void {
  const rows = listingsSnapshot().rows;
  if (!force && rows === appliedRows) return;
  const current = entry?.state.data;
  if (!entry || !current) { appliedRows = undefined; return; }
  const listed = applyListings(current, entry.token);
  if (listed === current) return;
  const next = { ...listed, events: officialize(listed.events) };
  entry = { ...entry, state: { ...entry.state, data: next } } as Entry;
  emit();
  fetchCrests(entry.token);
}
subscribeListings(() => onListings());

function ensure(rawChannels: readonly Channel[], epgData: EpgIndex, sig: string, keep: (c: Channel) => boolean, groups: readonly VariantGroup[]): void {
  if (entry && entry.channels === rawChannels && entry.epg === epgData && entry.sig === sig && entry.groups === groups) return;
  const mine = ++token;
  // A refreshed guide / list keeps showing the last events meanwhile; a parental change never does (a channel locked
  // a moment ago must not stay on a card while the hub is rebuilt).
  const previous = entry?.sig === sig ? entry.state.data : undefined;
  entry = { channels: rawChannels, epg: epgData, sig, groups, keep, token: mine, state: { status: 'loading', data: previous, progress: 0 } };
  const collect = collectorOptions(groups);
  emit();
  const at = Date.now();
  // The crest index and the Wikidata answers already known are read in parallel with the first pass.
  const indexP = loadCrestIndex().then((index) => { crestIndex = index ?? crestIndex; return crestIndex; });
  const known = warmCrestCache();
  // First, with nothing to show yet, only what is on now and in the next hours (Home's "live" rail, the hub's top): on
  // a big list this is ready in a moment, while the full guide (days ahead, catch-up days back) is still being read.
  // Its cards appear with their crests: resolved here, the first ones decoded (both waits capped).
  const quick = previous ? Promise.resolve(undefined)
    : Promise.all([
      buildSportsData(rawChannels, epgData, at, { keep, collect, isCancelled: () => token !== mine, around: NEAR }).catch(() => undefined), // the full pass still runs
      within(indexP, INDEX_CAP_MS, undefined), within(known, INDEX_CAP_MS, undefined),
    ]).then(async ([partial, index]) => {
      if (!partial) return undefined;
      resolveCrests(partial.events, index);
      partial = applyListings(partial, mine);
      partial.events = officialize(partial.events);
      await preloadImages(firstCrests(partial.events, Date.now()), PRELOAD_CAP_MS);
      return partial;
    });
  void quick.then((partial) => {
    if (partial && entry?.token === mine && entry.state.status === 'loading' && !entry.state.data) {
      entry = { ...entry, state: { ...entry.state, data: partial } };
      emit();
      fetchCrests(mine);
    }
    return token === mine ? buildSportsData(rawChannels, epgData, at, {
      keep,
      collect,
      isCancelled: () => token !== mine,
      onProgress: (progress) => { if (entry?.token === mine && entry.state.status === 'loading') { entry = { ...entry, state: { ...entry.state, progress } }; emit(); } },
    }) : undefined;
  }).then(async (built) => {
    let data = built;
    if (!data || entry?.token !== mine) return;
    resolveCrests(data.events, await within(indexP, INDEX_CAP_MS, crestIndex));
    if (entry?.token !== mine) return;
    data = applyListings(data, mine);
    data.events = officialize(data.events);
    entry = { ...entry, state: { status: 'ready', data, progress: 1 } };
    emit();
    enrich(mine, data);
    fetchCrests(mine);
  }, () => {
    if (entry?.token !== mine) return;
    entry = { ...entry, state: { status: 'ready', data: previous ?? { events: [], channels: new Map(), sportsChannels: [], programming: 0, catchupDays: 0 }, progress: 1 } };
    emit();
  });
}

/** The teams' sports (Wikidata) for the matches whose sport nobody named; applied to the shared data when found. */
function enrich(mine: number, data: SportsData): void {
  // A club the bundled sets know in several sports ("Pinheiros": basketball and volleyball) says nothing about which
  // one a match is: not asked, and it gives no sport (the match keeps the general look unless its listing says).
  const multi = (name: string) => !!crestIndex && sportsKnowing(crestIndex, name).size > 1;
  const names = teamSportCandidates(data.events, Date.now()).filter((n) => !multi(n));
  if (!names.length) return;
  void lookupTeamSports(names, localeStore.get()).then((found) => {
    if (!found.size || entry?.token !== mine || entry.state.status !== 'ready') return;
    const current = entry.state.data;
    const known = sportOfTeam(found);
    const events = applyTeamSports(current.events, (team) => (multi(team) ? undefined : known(team)));
    if (events === current.events) return;
    // A match that now has its sport may have crests (football: the bundled set).
    const next = officialize(events.map((e) => (e.guessedSport || current.events.includes(e) ? e : { ...e, crests: crestsOf(e, crestIndex) })));
    entry = { ...entry, state: { ...entry.state, data: { ...current, events: next } } };
    emit();
    fetchCrests(mine);
  }, () => undefined);
}

/**
 * Wikidata crests for the events on now and in the next two days that have none yet (at most 40 names per pass, in the
 * background, after the cards are shown); the events that get one are re-published (their crest fades in).
 */
function fetchCrests(mine: number): void {
  const data = entry?.token === mine ? entry.state.data : undefined;
  if (!data) return;
  const now = Date.now();
  const near = data.events.filter((e) => e.stop > now - HOUR && e.start - now <= 2 * DAY).sort((a, b) => a.start - b.start);
  const queries = near.flatMap((e) => wikidataQueries(e).map((x) => x.q).filter((q) => cachedCrest(q) === undefined)).slice(0, 40);
  if (!queries.length) return;
  void lookupCrests(queries, localeStore.get()).then((found) => {
    if (![...found.values()].some(Boolean) || entry?.token !== mine || !entry.state.data) return;
    const current = entry.state.data;
    let changed = false;
    const events = current.events.map((e) => {
      const c = crestsOf(e, crestIndex);
      if (JSON.stringify(c) === JSON.stringify(e.crests)) return e;
      changed = true;
      return { ...e, crests: c };
    });
    if (!changed) return;
    entry = { ...entry, state: { ...entry.state, data: { ...current, events } } } as Entry;
    emit();
  }, () => undefined);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => entry?.state ?? IDLE;

/** Tests. */
export function _resetSportsData(): void { entry = null; token++; crestIndex = undefined; appliedFd = undefined; appliedRows = undefined; broadcasters = undefined; groupsOf = undefined; emit(); }

/**
 * The hub's data for the current channel list, guide and parental state. `enabled` false (Home before it is idle)
 * starts nothing. Adult and PIN-locked channels never reach the hub (Live's parental rules); the fictional demo source
 * is left out once the viewer has a source of their own.
 */
export function useSportsData(enabled = true): SportsState & { channelsStatus: string; epgStatus: string; epgError?: Error; retryEpg: () => void; hasChannels: boolean } {
  const channels = useChannels();
  const epg = useEpg();
  const par = useParental();
  const { sources } = useSources();
  const ownSource = !!sources?.some((s) => s.enabled && s.id !== DEMO_SOURCE_ID) || !!channels.data?.some((c) => !isDemoChannel(c));
  const sig = `${ownSource}|${par.profile.id}|${par.adultUnlocked}|${par.locked.size}|${par.locksUnreadable}`;
  const keep = useMemo(() => (c: Channel) => (!ownSource || !isDemoChannel(c)) && !par.restricted(c), [ownSource, par]);
  const state = useSyncExternalStore(subscribe, snapshot, snapshot);
  const epgData = epg.data;
  // The channels' quality versions (Live TV's groups, shared and cached): versions whose guides keep different clocks
  // give one airing. Read only once the hub is wanted (Home's rail waits; nothing is computed on its start-up path).
  const split = useOrganize().splitVariants;
  const prefs = useChannelPrefs();
  const groups = useMemo(() => (enabled && channels.data ? variantGroupsFor(channels.data, split, prefs) : NO_GROUPS), [enabled, channels.data, split, prefs]);
  useEffect(() => {
    if (!enabled || !channels.data || !epgData) return;
    ensure(channels.data, epgData, sig, keep, groups);
  }, [enabled, channels.data, epgData, sig, keep, groups]);
  // A different guide / list than the one cached (another source, a refresh) is "loading" until rebuilt.
  const current = !!entry && entry.channels === channels.data && entry.epg === epgData && entry.sig === sig && entry.groups === groups;
  const shown: SportsState = current ? state : { status: enabled && channels.data && epgData ? 'loading' : 'idle', data: entry?.sig === sig ? state.data : undefined, progress: 0 };
  return { ...shown, channelsStatus: channels.status, epgStatus: epg.status, epgError: epg.status === 'error' ? epg.error : undefined, retryEpg: epg.retry, hasChannels: !!channels.data?.length };
}
