/**
 * App wiring of the keyless cast photo lookup (packages/core/src/castPhotos.ts): results, including
 * "no photo", are kept in IndexedDB (meta store) so a title's photos are fetched once a month at most.
 */
import { limiter, resolveCastPhotos, type CastPerson, type JsonFetch, type PhotoCache } from '@nexus/core';
import { idb } from '../storage/idb';

const memory = new Map<string, { v?: string; t: number }>();
const cache: PhotoCache = {
  get: async (key) => memory.get(key) ?? await idb.get<{ v?: string; t: number }>('meta', `castPhoto.v1:${key}`).catch(() => undefined),
  set: async (key, value) => { memory.set(key, value); await idb.set('meta', `castPhoto.v1:${key}`, value).catch(() => undefined); },
};

const getJson = (outer?: AbortSignal): JsonFetch => async (url, init) => {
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

export function loadCastPhotos(people: CastPerson[], title: string, year: number | undefined, series: boolean, lang: string, signal?: AbortSignal): Promise<CastPerson[]> {
  // Unit tests never reach the network (their own tests mock this module or the core resolver).
  if (import.meta.env.MODE === 'test') return Promise.resolve(people);
  return resolveCastPhotos(people, { title, year, series, lang, get: getJson(signal), cache, limit }).catch(() => people);
}

/** Tests. */
export function _resetCastPhotoMemory() { memory.clear(); }
