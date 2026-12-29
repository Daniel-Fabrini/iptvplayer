import type { MediaItem } from '@nexus/core';
import { isAdultMediaItem, type ParentalSnapshot } from './parentalPin';

/**
 * The parental filters of the film / series catalogue, memoised. The rules themselves are parentalPin.ts's
 * (`isAdultMediaItem`, `ParentalSnapshot.mediaBlocked`) and are only called from here, never re-implemented: these
 * helpers remember their answers so that switching tabs does not filter tens of thousands of titles again.
 */

const adultCategories = new Map<string, boolean>();
/**
 * parentalPin `isAdultMediaItem`, remembered per set of provider categories, the only thing it reads: tens of
 * thousands of titles share a few dozen category sets, and each set is asked of `isAdultMediaItem` itself once.
 */
export function isAdultMediaCached(m: MediaItem): boolean {
  const k = m.genres.length === 1 ? m.genres[0]! : m.genres.join('\u0001');
  let v = adultCategories.get(k);
  if (v === undefined) { v = isAdultMediaItem(m); if (adultCategories.size >= 10_000) adultCategories.clear(); adultCategories.set(k, v); }
  return v;
}

const profileViews = new WeakMap<readonly MediaItem[], { rules: string; data: MediaItem[] }>();
/**
 * The catalogue without what the active profile may not see (`mediaBlocked`; an adult profile sees it all): one array
 * per catalogue snapshot and profile, so every screen and visit gets the same list, and what is derived from it
 * (titles, rails…) is computed once. `mediaBlocked` reads only the profile (its kind and blocked groups / categories),
 * so the profile as stored is the key: the snapshot rebuilt after an unlock or a channel pass filters nothing again.
 */
export function profileCatalogue(data: MediaItem[], par: Pick<ParentalSnapshot, 'profile' | 'mediaBlocked'>): MediaItem[] {
  if (par.profile.kind === 'adult') return data;
  const rules = JSON.stringify(par.profile);
  const hit = profileViews.get(data);
  if (hit?.rules === rules) return hit.data;
  const out = data.filter((m) => !par.mediaBlocked(m));
  profileViews.set(data, { rules, data: out });
  return out;
}
