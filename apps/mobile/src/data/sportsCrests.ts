/**
 * App wiring of the keyless crest lookup on Wikidata / Wikimedia Commons (packages/core/src/sportsCrests.ts): the
 * fallback for teams and competitions that the bundled set (data/crestIndex.ts) does not have. Same network path as
 * cast photos (no cookies, no referrer, 8 s timeout).
 *
 * The answers — "no free crest" included — are kept for 30 days in ONE IndexedDB record, read into memory once (when
 * the sports data is first built, or at an idle moment), so the hub's build reads them synchronously: a crest found
 * before is on the card from its first paint. Lookups for what is not known yet are made by the sports data layer
 * (screens/sports/sportsData.ts) for the events on now and coming up, in small batches, one at a time, after the
 * cards are shown; a crest that arrives then fades in. Nothing is requested at start-up, and never in unit tests.
 */
import { CREST_TTL, crestCacheKey, crestNameKey, limiter, resolveCrests, type CrestCache, type CrestQuery } from '@nexus/core';
import { idb } from '../storage/idb';
import { getJson } from './castPhotos';

/** v3: one record (v2 answers were per key; v1 predates the namesake rules: neither is reused). */
const RECORD = 'sportsCrests.v3';
type Entry = { v?: string; t: number };
let memory = new Map<string, Entry>();
let warming: Promise<void> | undefined;
let dirty: ReturnType<typeof setTimeout> | undefined;

/** Reads the saved answers into memory (once; later calls share it). Never throws. */
export function warmCrestCache(): Promise<void> {
  if (import.meta.env.MODE === 'test') return Promise.resolve();
  warming ??= idb.get<Record<string, Entry>>('meta', RECORD).then((saved) => {
    const now = Date.now();
    for (const [k, v] of Object.entries(saved ?? {})) if (v && typeof v.t === 'number' && now - v.t < CREST_TTL && !memory.has(k)) memory.set(k, v);
  }).catch(() => undefined);
  return warming;
}

function save(): void {
  if (dirty) return;
  dirty = setTimeout(() => {
    dirty = undefined;
    const now = Date.now();
    const out: Record<string, Entry> = {};
    for (const [k, v] of memory) if (now - v.t < CREST_TTL) out[k] = v;
    void idb.set('meta', RECORD, out).catch(() => undefined);
  }, 1500);
}

const cache: CrestCache = {
  get: async (key) => memory.get(key),
  set: async (key, value) => { memory.set(key, value); save(); },
};

/** The answer known for a query: a crest URL, null (looked up: no free crest), or undefined (not looked up yet). */
export function cachedCrest(q: CrestQuery): string | null | undefined {
  const e = memory.get(crestCacheKey(q));
  if (!e || Date.now() - e.t >= CREST_TTL) return undefined;
  return e.v ?? null;
}

const run = limiter(1);
const BATCH = 8;
/** Lookups that failed (offline, rate-limited): not saved, and not asked again for a while this session. */
const failedUntil = new Map<string, number>();
const RETRY_AFTER_MS = 15 * 60_000;

/**
 * Looks up the crests not known yet (batched; one batch at a time). Resolves with every answer it got (URL or
 * undefined); failed ones are left out and retried in a quarter of an hour. Never throws.
 */
export async function lookupCrests(queries: readonly CrestQuery[], locale = 'pt'): Promise<Map<string, string | undefined>> {
  const out = new Map<string, string | undefined>();
  if (import.meta.env.MODE === 'test') return out;
  const now = Date.now();
  const seen = new Set<string>();
  const todo = queries.filter((q) => {
    const key = crestCacheKey(q);
    if (seen.has(key) || !crestNameKey(q.kind, q.name) || cachedCrest(q) !== undefined || (failedUntil.get(key) ?? 0) > now) return false;
    seen.add(key);
    return true;
  });
  const lang = locale.slice(0, 2) || 'pt';
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const res = await run(() => resolveCrests(batch, { get: getJson(), cache, lang })).catch(() => new Map<string, string | undefined>());
    for (const q of batch) {
      const key = crestCacheKey(q);
      if (res.has(key)) out.set(key, res.get(key)); else failedUntil.set(key, Date.now() + RETRY_AFTER_MS);
    }
  }
  return out;
}

/** Tests. */
export function _resetSportsCrests(entries: Record<string, Entry> = {}): void {
  memory = new Map(Object.entries(entries)); warming = undefined; failedUntil.clear();
  if (dirty) clearTimeout(dirty);
  dirty = undefined;
}
