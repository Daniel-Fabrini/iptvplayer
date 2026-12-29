/**
 * App wiring of the keyless football / basketball crest lookup (packages/core/src/sportsCrests.ts), mirroring cast
 * photos (data/castPhotos.ts): the same network path (no cookies, no referrer, 8 s timeout), results — "no crest"
 * included — kept in IndexedDB (meta store) for 30 days, so a name is looked up once a month at most. Lookups are
 * asked for only by crests actually on screen (Crest, IntersectionObserver), gathered for a moment and sent in small
 * batches, two at a time. Nothing is requested at start-up.
 */
import { useEffect, useState } from 'react';
import { crestCacheKey, crestNameKey, limiter, resolveCrests, type CrestCache, type CrestQuery } from '@nexus/core';
import { idb } from '../storage/idb';
import { getJson } from './castPhotos';

const memory = new Map<string, { v?: string; t: number }>();
const cache: CrestCache = {
  // v2: namesakes are judged with or without an image, and the competition's country picks among them — answers cached
  // by v1 (e.g. Botafogo-SP's crest for Botafogo RJ) are not reused.
  get: async (key) => memory.get(key) ?? await idb.get<{ v?: string; t: number }>('meta', `sportsCrest.v2:${key}`).catch(() => undefined),
  set: async (key, value) => { memory.set(key, value); await idb.set('meta', `sportsCrest.v2:${key}`, value).catch(() => undefined); },
};

const BATCH = 8;
const GATHER_MS = 120;
const run = limiter(2);
const known = new Map<string, string | undefined>();
/** Lookups that failed (offline, rate-limited): not cached on disk, but not asked again for a while this session. */
const failedUntil = new Map<string, number>();
const RETRY_AFTER_MS = 15 * 60_000;
const inflight = new Map<string, Promise<string | undefined>>();
let queue: { q: CrestQuery; resolve: (v: string | undefined) => void }[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let lang = 'pt';

function flush() {
  timer = undefined;
  const batch = queue.splice(0, BATCH);
  if (queue.length) timer = setTimeout(flush, GATHER_MS);
  if (!batch.length) return;
  void run(() => resolveCrests(batch.map((x) => x.q), { get: getJson(), cache, lang }))
    .catch(() => new Map<string, string | undefined>())
    .then((res) => {
      for (const { q, resolve } of batch) {
        const key = crestCacheKey(q);
        if (res.has(key)) known.set(key, res.get(key)); else failedUntil.set(key, Date.now() + RETRY_AFTER_MS);
        inflight.delete(key);
        resolve(res.get(key));
      }
    });
}

/** The crest of one team / competition (a thumbnail URL), or undefined. Batched; one request per name at most. */
export function requestCrest(q: CrestQuery, locale = 'pt'): Promise<string | undefined> {
  // Unit tests never reach the network.
  if (import.meta.env.MODE === 'test' || !crestNameKey(q.kind, q.name)) return Promise.resolve(undefined);
  const key = crestCacheKey(q);
  if (known.has(key)) return Promise.resolve(known.get(key));
  if ((failedUntil.get(key) ?? 0) > Date.now()) return Promise.resolve(undefined);
  const pending = inflight.get(key);
  if (pending) return pending;
  lang = locale.slice(0, 2) || 'pt';
  const p = new Promise<string | undefined>((resolve) => {
    queue.push({ q, resolve });
    if (!timer) timer = setTimeout(flush, GATHER_MS);
  });
  inflight.set(key, p);
  return p;
}

/** The crest already known for a query (memory only), so a card re-mounted while scrolling paints it at once. */
export const knownCrest = (q: CrestQuery): string | undefined => known.get(crestCacheKey(q));

/** Looks a crest up once `visible` is true; undefined until (and unless) one is found. */
export function useCrest(q: CrestQuery | undefined, visible: boolean, locale: string): string | undefined {
  const key = q ? crestCacheKey(q) : '';
  const [url, setUrl] = useState<string | undefined>(() => (q ? knownCrest(q) : undefined));
  useEffect(() => {
    setUrl(q ? knownCrest(q) : undefined);
    if (!q || !visible) return;
    let live = true;
    void requestCrest(q, locale).then((v) => { if (live) setUrl(v); });
    return () => { live = false; };
  }, [key, visible, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

/** Tests. */
export function _resetSportsCrests() { memory.clear(); known.clear(); failedUntil.clear(); inflight.clear(); queue = []; if (timer) clearTimeout(timer); timer = undefined; }
