/**
 * App wiring of the keyless team → sport lookup (packages/core/src/sportsCrests.ts, resolveTeamSports), used by the
 * Sports hub for matches whose sport nobody named in the guide (screens/sports/sportsData.ts). Same network path as
 * crests and cast photos (no cookies, no referrer, 8 s timeout) and the same privacy: only team names read from the
 * guide are sent. Results — "no single sport" included — are kept in IndexedDB (meta store) for 30 days, so a name is
 * looked up once a month at most; failures (offline, rate-limited) are not kept and leave everything as it was.
 * One batch at a time, a few names per batch; never in unit tests.
 */
import { limiter, resolveTeamSports, teamNameKey, type CrestCache, type CrestSport } from '@nexus/core';
import { idb } from '../storage/idb';
import { getJson } from './castPhotos';

const memory = new Map<string, { v?: string; t: number }>();
const cache: CrestCache = {
  get: async (key) => memory.get(key) ?? await idb.get<{ v?: string; t: number }>('meta', `teamSport.v2:${key}`).catch(() => undefined),
  set: async (key, value) => { memory.set(key, value); await idb.set('meta', `teamSport.v2:${key}`, value).catch(() => undefined); },
};
const run = limiter(1);
/** Names per network batch (each name: one or two searches, then one entity call for the batch). */
const BATCH = 10;

/**
 * The sport of each team name that Wikidata names one sport for (by team key, core teamNameKey). Never throws; an
 * empty map offline or in tests.
 */
export async function lookupTeamSports(names: readonly string[], locale = 'pt'): Promise<Map<string, CrestSport>> {
  const out = new Map<string, CrestSport>();
  if (import.meta.env.MODE === 'test' || !names.length) return out;
  const lang = locale.slice(0, 2) || 'pt';
  for (let i = 0; i < names.length; i += BATCH) {
    const part = names.slice(i, i + BATCH);
    const res = await run(() => resolveTeamSports(part, { get: getJson(), cache, lang })).catch(() => new Map<string, CrestSport>());
    res.forEach((v, k) => out.set(k, v));
  }
  return out;
}

/** A lookup result as the model's `applyTeamSports` reads it (by the guide's own spelling of the team). */
export const sportOfTeam = (found: ReadonlyMap<string, CrestSport>) => (team: string): CrestSport | undefined => found.get(teamNameKey(team));

/** Tests. */
export function _resetTeamSports() { memory.clear(); }
