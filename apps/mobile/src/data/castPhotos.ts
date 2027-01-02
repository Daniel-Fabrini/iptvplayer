/**
 * App wiring of the keyless cast photo lookup (packages/core/src/castPhotos.ts): results, including
 * "no photo", are kept in IndexedDB (meta store) so a title's photos are fetched once a month at most.
 */
import { limiter, normName, resolveCastPhotos, type CastPerson, type JsonFetch, type PhotoCache } from '@nexus/core';
import { idb } from '../storage/idb';
import { isIncognito, onIncognitoEnd } from '../state/incognito';

const memory = new Map<string, { v?: string; t: number }>();
/**
 * Lookups made while incognito (state/incognito.ts) stay in memory only (they would tell which titles were
 * opened) and are forgotten when incognito ends.
 */
const incognitoKeys = new Set<string>();
onIncognitoEnd(() => { incognitoKeys.forEach((k) => memory.delete(k)); incognitoKeys.clear(); });
const cache: PhotoCache = {
  get: async (key) => memory.get(key) ?? await idb.get<{ v?: string; t: number }>('meta', `castPhoto.v1:${key}`).catch(() => undefined),
  set: async (key, value) => {
    memory.set(key, value);
    if (isIncognito()) { incognitoKeys.add(key); return; }
    await idb.set('meta', `castPhoto.v1:${key}`, value).catch(() => undefined);
  },
};

/**
 * A person's photo already known on this device (a details page found it earlier), without any network
 * request: used by the search's people results. Undefined when none was found (the card shows initials).
 */
export async function cachedPersonPhoto(name: string): Promise<string | undefined> {
  if (import.meta.env.MODE === 'test') return undefined;
  const hit = await cache.get(`wd:${normName(name)}`).catch(() => undefined);
  return hit?.v || undefined;
}

/** Keyless JSON GET (8 s timeout, no cookies, no referrer): cast photos and sports crests. */
export const getJson = (outer?: AbortSignal): JsonFetch => async (url, init) => {
  if (outer?.aborted) throw new Error('aborted');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  const stop = () => ctrl.abort();
  outer?.addEventListener('abort', stop);
  try {
    const r = await fetch(url, { headers: init?.headers, signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json() as unknown;
  } finally { clearTimeout(timer); outer?.removeEventListener('abort', stop); }
};

const limit = limiter(2);
const preloaded = new Set<string>();

/**
 * Starts the photo download as soon as its URL is known (decoding async), so the <img> paints from the
 * HTTP cache. The first few (visible) ones get fetchpriority=high.
 */
function preload(url: string, high: boolean) {
  if (preloaded.has(url) || typeof Image === 'undefined') return;
  preloaded.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  if (high) img.setAttribute('fetchpriority', 'high');
  img.src = url;
}

/**
 * Photos for a title's people. `onUpdate` is called progressively (cache hits first, then the network
 * batch), so the row can paint each photo as soon as it is known. TVmaze (series) is 2 calls; then the
 * fast path is ONE Wikipedia titles query (en + locale in parallel) + ONE wbgetentities; only names it
 * cannot confirm go to the Wikidata searches (6 at a time) + ONE wbgetentities, streaming in later.
 */
export function loadCastPhotos(people: CastPerson[], title: string, year: number | undefined, series: boolean, lang: string, signal?: AbortSignal, onUpdate?: (p: CastPerson[]) => void): Promise<CastPerson[]> {
  // Unit tests never reach the network (their own tests mock this module or the core resolver).
  if (import.meta.env.MODE === 'test') return Promise.resolve(people);
  const t0 = performance.now();
  const update = (p: CastPerson[]) => {
    if (signal?.aborted) return;
    p.forEach((x, i) => { if (x.image) preload(x.image, i < 6); });
    onUpdate?.(p);
  };
  return resolveCastPhotos(people, { title, year, series, lang, get: getJson(signal), cache, limit, searchLimit: 6, onUpdate: update })
    .then((r) => {
      if (import.meta.env.DEV) console.debug(`[castPhotos] ${title}: ${r.filter((x) => x.image).length}/${r.length} photos in ${Math.round(performance.now() - t0)} ms`);
      return r;
    })
    .catch(() => people);
}

/** Tests. */
export function _resetCastPhotoMemory() { memory.clear(); }
/** Tests: the cache the lookups go through (memory + IndexedDB). */
export const _castPhotoCache = cache;
