import { useSyncExternalStore } from 'react';
import { isIncognito } from '../state/incognito';

/**
 * Cast and director of the titles whose provider details were fetched in this app session (a movie's cast only
 * arrives with get_vod_info, when its details page opens), so the search can find those people too. Memory only
 * (never stored), at most MAX titles, and nothing is noted while incognito (it would tell which titles were opened).
 */
const MAX = 3000;
let credits = new Map<string, { cast?: string; director?: string }>();
const listeners = new Set<() => void>();

export function rememberCredits(itemId: string, cast: string | undefined, director: string | undefined): void {
  if (isIncognito() || (!cast?.trim() && !director?.trim())) return;
  const prev = credits.get(itemId);
  if (prev && prev.cast === cast && prev.director === director) return;
  const next = new Map(credits);
  next.delete(itemId);
  next.set(itemId, { cast, director });
  while (next.size > MAX) next.delete(next.keys().next().value!);
  credits = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const get = () => credits;
export function useKnownCredits(): ReadonlyMap<string, { cast?: string; director?: string }> { return useSyncExternalStore(subscribe, get, get); }

/** Tests. */
export function _resetCredits(): void { credits = new Map(); listeners.forEach((l) => l()); }
