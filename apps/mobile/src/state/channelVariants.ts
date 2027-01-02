import { useMemo } from 'react';
import { distinctVariants, groupVariants, variantLabels, variantView, type Channel, type ShownVariantGroup, type VariantGroup, type VariantView } from '@nexus/core';
import { useChannels } from '../data/DataContext';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { hideDuplicatesOn, useChannelPrefs } from './channelPrefs';
import { useOrganize } from './organize';
import { library } from './library';
import { useT } from '../i18n';
import type { ChannelPrefs } from '@nexus/core';

export { rememberVariant, rememberVariantForSession, receiveVariantChoice, usePreferredVariants } from './variantChoice';
import { usePreferredVariants } from './variantChoice';

/**
 * "Hide duplicate channels" (ON unless the user turned it off for a source): every list shows each channel once —
 * its quality versions (SD / HD / FHD / 4K, ², ³…) and exact copies grouped — and the other versions stay one
 * step away, inside the channel (Live TV options, the players' "Quality"). Nothing is ever removed from the data:
 * the groups are computed once over every channel and each screen views them through `useVariantView`, restricted
 * to what that screen may list (parental rules first, so a hidden or locked version is never offered).
 * Channels of a source where it is off stand alone (no grouping, no versions).
 */

const EMPTY: readonly Channel[] = [];
let cache: { channels: readonly Channel[]; split: readonly string[]; off: string; groups: VariantGroup[] } | null = null;

/** Sources (ids) where the user turned "Hide duplicate channels" off. */
function offSources(channels: readonly Channel[], prefs: ChannelPrefs): Set<string> {
  const ids = new Set<string>();
  for (const c of channels) ids.add(c.sourceId ?? DEMO_SOURCE_ID);
  return new Set([...ids].filter((id) => !hideDuplicatesOn(prefs, id)));
}

/** Variant groups over every channel (shared by all screens; recomputed only when the list or the choices change). */
export function variantGroupsFor(channels: readonly Channel[], splitKeys: readonly string[], prefs: ChannelPrefs): VariantGroup[] {
  const offIds = offSources(channels, prefs);
  const off = [...offIds].sort().join('\u0000');
  if (cache && cache.channels === channels && cache.split === splitKeys && cache.off === off) return cache.groups;
  const split = new Set(splitKeys);
  if (offIds.size) for (const c of channels) if (offIds.has(c.sourceId ?? DEMO_SOURCE_ID)) split.add(c.key);
  const groups = groupVariants(channels, { split });
  cache = { channels, split: splitKeys, off, groups };
  return groups;
}

export function useVariantGroups(): VariantGroup[] {
  const channels = useChannels().data ?? EMPTY;
  const org = useOrganize();
  const prefs = useChannelPrefs();
  return useMemo(() => variantGroupsFor(channels, org.splitVariants, prefs), [channels, org.splitVariants, prefs]);
}

/**
 * One screen's list with each channel once. `list` must already be what the screen may show (parental rules,
 * filters); `current` (the channel being played) is the version shown for its group.
 */
export function useVariantView<T extends Channel>(list: readonly T[], current?: string): VariantView<T> {
  const groups = useVariantGroups();
  // The remembered choice, or this session's version that opened by itself after the chosen one did not start.
  const preferred = usePreferredVariants();
  return useMemo(() => variantView(list, groups, { preferred, current }), [list, groups, preferred, current]);
}

export interface VariantChoice<T extends Channel = Channel> { channel: T; label: string }

/**
 * The versions offered in a picker: one per stream address, best quality first, with short labels ("FHD²",
 * "Alternativa 2"). `current` (the version played or listed) is always kept, even when another copy has its address.
 */
export function variantChoices<T extends Channel>(group: ShownVariantGroup<T> | VariantGroup<T> | undefined, alternative: (n: number) => string, current?: string): VariantChoice<T>[] {
  if (!group) return [];
  const own = current !== undefined ? group.variants.find((v) => v.key === current)?.url.trim() : undefined;
  const list = distinctVariants(own ? group.variants.filter((v) => v.key === current || v.url.trim() !== own) : group.variants);
  if (list.length < 2) return [];
  const labels = variantLabels(list, alternative);
  return list.map((channel, i) => ({ channel, label: labels[i]! }));
}

export function useVariantChoices<T extends Channel>(group: ShownVariantGroup<T> | VariantGroup<T> | undefined, current?: string): VariantChoice<T>[] {
  const t = useT();
  return useMemo(() => variantChoices(group, (n) => t('variants.alternative', { n }), current), [group, t, current]);
}

/** The label of one version within its group ("FHD"), or undefined when the channel has no other version. */
export function variantLabelOf<T extends Channel>(choices: readonly VariantChoice<T>[], key: string): string | undefined {
  return choices.find((c) => c.channel.key === key)?.label;
}

/** Favourite state of a channel shown once: any of its versions marked as favourite. */
export function isFavouriteChannel(group: ShownVariantGroup | undefined, key: string, favourites: ReadonlySet<string>): boolean {
  return favourites.has(key) || !!group?.variants.some((v) => favourites.has(v.key));
}

/** Favourite on / off for a channel shown once: off removes every version that was marked. */
export function toggleFavouriteChannel(group: ShownVariantGroup | undefined, key: string): boolean {
  const favs = new Set(library.get().favoriteChannels);
  const keys = group ? group.variants.map((v) => v.key) : [key];
  const marked = keys.filter((k) => favs.has(k));
  if (marked.length) { for (const k of marked) library.toggleFavoriteChannel(k); return false; }
  library.toggleFavoriteChannel(key);
  return true;
}
