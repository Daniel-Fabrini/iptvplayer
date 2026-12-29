import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { canonicalCategory, catchupInfo, type CanonicalCategory, type Channel, type EpgIndex } from '@nexus/core';
import { useChannels, useEpg } from '../../data/DataContext';
import { useParental } from '../../state/parentalPin';
import { useSources } from '../../sources/useSources';
import { DEMO_SOURCE_ID } from '../../sources/SourceManager';
import { lookupTeamSports, sportOfTeam } from '../../data/teamSports';
import { localeStore } from '../../i18n';
import type { LiveChannel } from '../live/liveModel';
import { DAY, EventCollector, MAX_PAST_DAYS, PAST_WINDOW, applyTeamSports, channelHints, classifyProgramme, competitionCountry, isSportsChannel, teamSportCandidates, type SportsEvent } from './sportsModel';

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
const toLive = (c: Channel): LiveChannel => ({ ...c, cat: (c.category as CanonicalCategory | undefined) ?? canonicalCategory(c.group, c.name) });

/**
 * Builds the hub's data. Pure apart from yielding: `yieldFn` is awaited whenever a slice of work took `sliceMs`, and
 * `isCancelled` stops a build that a newer guide made useless.
 */
export async function buildSportsData(
  all: readonly Channel[], epg: Pick<EpgIndex, 'range' | 'has'>, at: number,
  { keep = () => true, yieldFn = defaultYield, sliceMs = 10, isCancelled = () => false, onProgress, around }: {
    /** Channels the viewer may see (parental rules); the others never reach the hub. */
    keep?: (c: Channel) => boolean; yieldFn?: () => Promise<void>; sliceMs?: number; isCancelled?: () => boolean; onProgress?: (p: number) => void;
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
  const collector = new EventCollector();
  let programming = 0;
  let done = 0;
  const total = byGuide.size || 1;
  const to = around ? at + around.after : at + 15 * DAY;
  for (const [id, group] of byGuide) {
    const sports = group.some((c) => sportsKeys.has(c.key));
    const archive = Math.min(MAX_PAST_DAYS, group.reduce((m, c) => Math.max(m, catchupInfo(c)?.days ?? 0), 0));
    const from = around ? at - around.before : at - Math.max(PAST_WINDOW, archive * DAY);
    const channelText = sports ? channelHints(group) : '';
    const keys = group.map((c) => c.key);
    for (const p of epg.range(id, from, to)) {
      const c = classifyProgramme(p, sports, channelText);
      if (c.kind === 'event') collector.add(keys, p, c);
      else if (c.kind === 'programming') programming++;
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

interface Entry { channels: unknown; epg: unknown; sig: string; state: SportsState; token: number }
let entry: Entry | null = null;
let token = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const IDLE: SportsState = { status: 'idle', progress: 0 };
/** The first pass: listings from 5 hours ago (a match on air started at most that long ago) to 4 hours ahead. */
const NEAR = { before: 5 * 60 * 60 * 1000, after: 4 * 60 * 60 * 1000 };

function ensure(rawChannels: readonly Channel[], epgData: EpgIndex, sig: string, keep: (c: Channel) => boolean): void {
  if (entry && entry.channels === rawChannels && entry.epg === epgData && entry.sig === sig) return;
  const mine = ++token;
  // A refreshed guide / list keeps showing the last events meanwhile; a parental change never does (a channel locked
  // a moment ago must not stay on a card while the hub is rebuilt).
  const previous = entry?.sig === sig ? entry.state.data : undefined;
  entry = { channels: rawChannels, epg: epgData, sig, token: mine, state: { status: 'loading', data: previous, progress: 0 } };
  emit();
  const at = Date.now();
  // First, with nothing to show yet, only what is on now and in the next hours (Home's "live" rail, the hub's top): on
  // a big list this is ready in a moment, while the full guide (days ahead, catch-up days back) is still being read.
  const quick = previous ? Promise.resolve(undefined)
    : buildSportsData(rawChannels, epgData, at, { keep, isCancelled: () => token !== mine, around: NEAR }).catch(() => undefined); // the full pass still runs
  void quick.then((partial) => {
    if (partial && entry?.token === mine && entry.state.status === 'loading' && !entry.state.data) { entry = { ...entry, state: { ...entry.state, data: partial } }; emit(); }
    return token === mine ? buildSportsData(rawChannels, epgData, at, {
      keep,
      isCancelled: () => token !== mine,
      onProgress: (progress) => { if (entry?.token === mine && entry.state.status === 'loading') { entry = { ...entry, state: { ...entry.state, progress } }; emit(); } },
    }) : undefined;
  }).then((data) => {
    if (!data || entry?.token !== mine) return;
    entry = { ...entry, state: { status: 'ready', data, progress: 1 } };
    emit();
    enrich(mine, data);
  }, () => {
    if (entry?.token !== mine) return;
    entry = { ...entry, state: { status: 'ready', data: previous ?? { events: [], channels: new Map(), sportsChannels: [], programming: 0, catchupDays: 0 }, progress: 1 } };
    emit();
  });
}

/** The teams' sports (Wikidata) for the matches whose sport nobody named; applied to the shared data when found. */
function enrich(mine: number, data: SportsData): void {
  const names = teamSportCandidates(data.events, Date.now());
  if (!names.length) return;
  void lookupTeamSports(names, localeStore.get()).then((found) => {
    if (!found.size || entry?.token !== mine || entry.state.status !== 'ready') return;
    const current = entry.state.data;
    const events = applyTeamSports(current.events, sportOfTeam(found));
    if (events === current.events) return;
    entry = { ...entry, state: { ...entry.state, data: { ...current, events: [...events] } } };
    emit();
  }, () => undefined);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const snapshot = () => entry?.state ?? IDLE;

/** Tests. */
export function _resetSportsData(): void { entry = null; token++; emit(); }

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
  useEffect(() => {
    if (!enabled || !channels.data || !epgData) return;
    ensure(channels.data, epgData, sig, keep);
  }, [enabled, channels.data, epgData, sig, keep]);
  // A different guide / list than the one cached (another source, a refresh) is "loading" until rebuilt.
  const current = !!entry && entry.channels === channels.data && entry.epg === epgData && entry.sig === sig;
  const shown: SportsState = current ? state : { status: enabled && channels.data && epgData ? 'loading' : 'idle', data: entry?.sig === sig ? state.data : undefined, progress: 0 };
  return { ...shown, channelsStatus: channels.status, epgStatus: epg.status, epgError: epg.status === 'error' ? epg.error : undefined, retryEpg: epg.retry, hasChannels: !!channels.data?.length };
}
