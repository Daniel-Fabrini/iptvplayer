import type { Channel } from './types';
import { canonicalCategory, cleanGroupLabel, detectCountry } from './organize';
import { catchupInfo } from './catchup';

export interface NormalizeOptions {
  sourceId: string;
  /** Country set by the user for the whole source; overrides detection. */
  defaultCountry?: string;
}

/**
 * Turns raw parsed channels into NEXUS channels: stable source-scoped keys (favourites and
 * history survive re-syncs and token changes in URLs), detected country, cleaned group label
 * and canonical category.
 */
export function normalizeChannels(raw: readonly Channel[], { sourceId, defaultCountry }: NormalizeOptions): Channel[] {
  const seen = new Map<string, number>();
  return raw.map((c) => {
    const xt = c.attrs?.['xtream-stream-id'];
    const identity = xt ? `xt:${xt}` : c.epgId ? `id:${c.epgId}` : `name:${c.name.trim().toLowerCase()}`;
    const base = `${sourceId}:${identity}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const rawGroup = c.group || 'Uncategorized';
    const catchup = catchupInfo(c);
    return {
      ...c,
      key: n ? `${base}#${n}` : base,
      sourceId,
      country: defaultCountry || c.country || detectCountry({ name: c.name, group: rawGroup, epgId: c.epgId, attrs: c.attrs }),
      group: cleanGroupLabel(rawGroup),
      category: c.category ?? canonicalCategory(rawGroup, c.name),
      ...(catchup ? { catchup } : {}),
    };
  });
}

/** Summaries for filters: counts per value, sorted by count desc then label. */
export function countBy<T>(items: readonly T[], pick: (t: T) => string | undefined): { value: string; count: number }[] {
  const m = new Map<string, number>();
  for (const it of items) {
    const v = pick(it);
    if (v) m.set(v, (m.get(v) ?? 0) + 1);
  }
  return [...m].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}
