import { fold } from './searchSuggestions';

/** A list prepared for search once: the folded (accent- and case-insensitive) key of every item. */
export interface SearchIndex<T> { items: readonly T[]; keys: readonly string[] }

export function buildIndex<T>(items: readonly T[], title: (x: T) => string): SearchIndex<T> {
  return { items, keys: items.map((x) => fold(title(x) ?? '')) };
}

/**
 * Up to `limit` matches for `query`, best first: titles starting with it, then a word starting with it,
 * then anywhere. One pass over the precomputed keys (no per-keypress normalisation of the list), and it
 * stops early once `limit` titles start with the query, so tens of thousands of items stay instant.
 */
export function searchIndex<T>(index: SearchIndex<T>, query: string, limit: number): { items: T[]; total: number } {
  const q = fold(query.trim());
  if (!q) return { items: [], total: 0 };
  const buckets: T[][] = [[], [], []];
  let total = 0;
  const { keys, items } = index;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!;
    const at = k.indexOf(q);
    if (at < 0) continue;
    total++;
    const rank = at === 0 ? 0 : /[\p{L}\p{N}]/u.test(k[at - 1]!) ? 2 : 1;
    if (buckets[rank]!.length < limit) buckets[rank]!.push(items[i]!);
  }
  return { items: [...buckets[0]!, ...buckets[1]!, ...buckets[2]!].slice(0, limit), total };
}
