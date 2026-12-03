import type { SportsMatch } from '@nexus/core';
import { idb } from '../storage/idb';

/** IndexedDB `sports` store: fetched days and single matches, each with its fetch time. */
export interface CachedDay { matches: SportsMatch[]; fetchedAt: number }
export interface CachedMatch { match: SportsMatch; fetchedAt: number }

export const dayKey = (zone: string, ymd: string) => `day:${zone}:${ymd}`;
export const matchKey = (id: string) => `match:${id}`;

export interface SportsCache {
  getDay(zone: string, ymd: string): Promise<CachedDay | undefined>;
  putDay(zone: string, ymd: string, v: CachedDay): Promise<void>;
  getMatch(id: string): Promise<CachedMatch | undefined>;
  putMatch(v: CachedMatch): Promise<void>;
}

const swallow = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

/** Cache failures (private mode, quota) never break Matchday: it just fetches again. */
export const idbSportsCache: SportsCache = {
  getDay: (zone, ymd) => swallow(idb.get<CachedDay>('sports', dayKey(zone, ymd))),
  putDay: async (zone, ymd, v) => { await swallow(idb.set('sports', dayKey(zone, ymd), v)); },
  getMatch: (id) => swallow(idb.get<CachedMatch>('sports', matchKey(id))),
  putMatch: async (v) => { await swallow(idb.set('sports', matchKey(v.match.id), v)); },
};
