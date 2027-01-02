import type { GuideMemory } from './EpgGrid';

/**
 * Hand-off from Live TV to the TV guide (memory only): the list the viewer was browsing in "Em direto" (its channels
 * in order and its label, e.g. "Portugal · News"), so "Guia de TV" opens on exactly that list. Read when the guide
 * opens with `?from=live`; a guide opened from the header shows its own filter.
 */
export interface GuideScope { keys: readonly string[]; label: string }

let pending: GuideScope | null = null;

export function setGuideScope(scope: GuideScope | null): void { pending = scope; }
export function guideScope(): GuideScope | null { return pending; }

/** Where the viewer was in the guide (memory only): Back from the player (or a screen opened from the guide) returns there. */
export const guideMemory: { current: GuideMemory | null } = { current: null };

/** The route that opens the guide on Live's list, focused on `channelKey` at now. */
export function guidePath(channelKey?: string, fromLive = true): string {
  const q = new URLSearchParams();
  if (fromLive) q.set('from', 'live');
  if (channelKey) q.set('channel', channelKey);
  const s = q.toString();
  return s ? `/guide?${s}` : '/guide';
}
