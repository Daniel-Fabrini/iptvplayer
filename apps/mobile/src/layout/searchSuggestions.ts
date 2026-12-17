import type { Channel, MediaItem } from '@nexus/core';

export type SuggestionKind = 'channel' | 'movie' | 'series';
export type Suggestion =
  | { kind: 'channel'; id: string; title: string; image?: string; channel: Channel }
  | { kind: 'movie' | 'series'; id: string; title: string; image?: string; media: MediaItem };

/** Accent- and case-insensitive form used for matching ("Notícias" ~ "noticias"). */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLocaleLowerCase();

/** 0: title starts with the query, 1: a word starts with it, 2: it appears inside; -1: no match. */
export function matchRank(title: string, q: string): number {
  const t = fold(title);
  const i = t.indexOf(q);
  if (i < 0) return -1;
  if (i === 0) return 0;
  return /[\p{L}\p{N}]/u.test(t[i - 1]!) ? 2 : 1;
}

/**
 * The few best matches across channels, films and series for live suggestions under the search field
 * (shown above the on-screen keyboard). Best rank first, then shorter titles; kinds are interleaved on
 * equal rank so one long channel list cannot push every film out. Stops scanning once enough perfect
 * matches are found, so it stays fast on TV boxes with tens of thousands of channels.
 */
export function suggest(query: string, { channels = [], media = [], kinds, limit = 6 }: {
  channels?: readonly Channel[]; media?: readonly MediaItem[]; kinds?: readonly SuggestionKind[]; limit?: number;
}): Suggestion[] {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const want = (k: SuggestionKind) => !kinds || kinds.includes(k);
  const pools: { rank: number; s: Suggestion }[][] = [];
  const collect = <T,>(items: readonly T[], title: (x: T) => string, make: (x: T) => Suggestion) => {
    const out: { rank: number; s: Suggestion }[] = [];
    let perfect = 0;
    for (const x of items) {
      const r = matchRank(title(x), q);
      if (r < 0) continue;
      out.push({ rank: r, s: make(x) });
      if (r === 0 && ++perfect >= limit) break;
    }
    out.sort((a, b) => a.rank - b.rank || a.s.title.length - b.s.title.length);
    pools.push(out.slice(0, limit));
  };
  if (want('channel')) collect(channels, (c) => c.name, (c) => ({ kind: 'channel', id: c.key, title: c.name, image: c.logo, channel: c }));
  if (want('movie')) collect(media.filter((m) => m.kind === 'movie'), (m) => m.title, (m) => ({ kind: 'movie', id: m.id, title: m.title, image: m.poster, media: m }));
  if (want('series')) collect(media.filter((m) => m.kind === 'series'), (m) => m.title, (m) => ({ kind: 'series', id: m.id, title: m.title, image: m.poster, media: m }));
  // Round-robin within each rank: the best of every kind first.
  const result: Suggestion[] = [];
  for (let rank = 0; rank <= 2 && result.length < limit; rank++) {
    const queues = pools.map((p) => p.filter((x) => x.rank === rank));
    for (let i = 0; result.length < limit && queues.some((qq) => i < qq.length); i++) {
      for (const qq of queues) if (i < qq.length && result.length < limit) result.push(qq[i]!.s);
    }
  }
  return result;
}
