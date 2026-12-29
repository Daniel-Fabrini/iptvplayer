import { CATEGORY_ORDER, canonicalCategory, normName, parseNames, type CanonicalCategory, type Channel, type EpgIndex, type MediaItem } from '@nexus/core';
import { fold } from '../../layout/searchSuggestions';
import { buildIndex, searchIndex, type SearchIndex } from '../../layout/tvSearchIndex';
import type { SearchCategory } from './searchSession';

/**
 * Search screen model (Module 7). The matching is the app's existing search (layout/tvSearchIndex.ts: folded
 * accent- and case-insensitive keys built once, one scan per keystroke, titles starting with the query first,
 * then a word, then anywhere), over the data the catalogues already use: the channel list, the films and series
 * of the active profile, the guide (programmes on air now and in the next hours) and the people the provider
 * names in its credits. Nothing here is invented: a kind with no data has no results.
 */

// ---------------------------------------------------------------- on-screen keyboard (TV)

export const KB_COLS = 6;
export const MAX_QUERY = 60;
export interface KbKey { id: string; col: number; span: number }
const CHARS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');

/** A–Z and 0–9 in rows of six, then Space · Delete · Clear (two columns each). */
export const KB_ROWS: readonly (readonly KbKey[])[] = [
  ...Array.from({ length: Math.ceil(CHARS.length / KB_COLS) }, (_, r) => CHARS.slice(r * KB_COLS, (r + 1) * KB_COLS).map((id, col) => ({ id, col, span: 1 }))),
  [{ id: 'space', col: 0, span: 2 }, { id: 'del', col: 2, span: 2 }, { id: 'clear', col: 4, span: 2 }],
];

/** The query after pressing a key: a character, Space (never two in a row, never first), Delete or Clear. */
export function applyKey(query: string, id: string): string {
  if (id === 'clear') return '';
  if (id === 'del') return [...query].slice(0, -1).join('');
  if (id === 'space') return query && !query.endsWith(' ') && query.length < MAX_QUERY ? `${query} ` : query;
  if ([...id].length !== 1) return query;
  return query.length < MAX_QUERY ? query + id : query;
}

/** A character typed on a hardware keyboard / remote that the search accepts (letters of any script, digits, space). */
export const isTypable = (key: string): boolean => [...key].length === 1 && /[\p{L}\p{N} ]/u.test(key);

export type KbMove = { key: string } | { edge: 'up' | 'down' | 'left' | 'right' };

/** Where an arrow goes from a key: the key that way (keeping the column across rows), or the edge it leaves by. */
export function moveKey(id: string, dir: 'up' | 'down' | 'left' | 'right'): KbMove {
  const r = KB_ROWS.findIndex((row) => row.some((k) => k.id === id));
  if (r < 0) return { key: 'a' };
  const row = KB_ROWS[r]!;
  const i = row.findIndex((k) => k.id === id);
  const cur = row[i]!;
  const at = (rr: readonly KbKey[], col: number) => rr.find((k) => col >= k.col && col < k.col + k.span) ?? rr[rr.length - 1]!;
  if (dir === 'left') return i > 0 ? { key: row[i - 1]!.id } : { edge: 'left' };
  if (dir === 'right') return i < row.length - 1 ? { key: row[i + 1]!.id } : { edge: 'right' };
  if (dir === 'up') return r > 0 ? { key: at(KB_ROWS[r - 1]!, cur.col).id } : { edge: 'up' };
  return r < KB_ROWS.length - 1 ? { key: at(KB_ROWS[r + 1]!, cur.col).id } : { edge: 'down' };
}

// ---------------------------------------------------------------- people

/** Someone the provider credits (cast or director), with the titles of the active profile that name them. */
export interface Person { key: string; name: string; titles: MediaItem[] }
/** Cast / director the provider sent for one title (details pages opened this session, see data/searchCredits). */
export type ExtraCredits = ReadonlyMap<string, { cast?: string; director?: string }>;

/**
 * People named in the provider's credits of the given (already profile-filtered) titles: `credits` of the
 * catalogue (Xtream `get_series` sends the cast; movie lists normally send none) and the cast / director of the
 * titles whose details were fetched this session. The fictional demo catalogue's credits are stream credits, not
 * people, so only titles from the viewer's own sources count. Most credited first.
 */
export function buildPeople(media: readonly MediaItem[], extra?: ExtraCredits): Person[] {
  const byKey = new Map<string, Person>();
  const add = (name: string, m: MediaItem) => {
    const key = normName(name);
    if (!key) return;
    let p = byKey.get(key);
    if (!p) { p = { key, name, titles: [] }; byKey.set(key, p); }
    if (!p.titles.includes(m)) p.titles.push(m);
  };
  for (const m of media) {
    if (!m.sourceId) continue;
    // A title with language versions: the credits of whichever version's details were opened.
    const more = (m.versions?.length ? m.versions.map((v) => extra?.get(v.item.id)) : [extra?.get(m.id)]);
    for (const x of more) for (const n of parseNames(x?.director, 3)) add(n, m);
    for (const n of parseNames(m.credits, 24)) add(n, m);
    for (const x of more) for (const n of parseNames(x?.cast, 24)) add(n, m);
  }
  return [...byKey.values()].sort((a, b) => b.titles.length - a.titles.length || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- programmes (guide)

export interface ProgrammeHit { channel: Channel; title: string; start: number; stop: number }

/** Builds an index whose keys are folded once per distinct text (guides repeat the same titles thousands of times). */
function memoIndex<T>(items: readonly T[], text: (x: T) => string): SearchIndex<T> {
  const memo = new Map<string, string>();
  const keys = items.map((x) => {
    const s = text(x) ?? '';
    let k = memo.get(s);
    if (k === undefined) { k = fold(s); memo.set(s, k); }
    return k;
  });
  return { items, keys };
}

/** Most programmes indexed (a 20 000-channel guide over a few hours stays well under it). */
export const MAX_PROGRAMMES = 250_000;

/** Programmes on air now or starting within `windowMs`, on the given (visible) channels. */
export function buildProgrammeIndex(channels: readonly Channel[], epg: EpgIndex | undefined, now: number, windowMs: number): SearchIndex<ProgrammeHit> {
  const out: ProgrammeHit[] = [];
  if (epg) {
    for (const c of channels) {
      if (!c.epgId) continue;
      for (const p of epg.range(c.epgId, now, now + windowMs)) {
        if (!p.title || p.stop <= now) continue;
        out.push({ channel: c, title: p.title, start: p.start, stop: p.stop });
      }
      if (out.length >= MAX_PROGRAMMES) break;
    }
  }
  return memoIndex(out, (p) => p.title);
}

// ---------------------------------------------------------------- the search

export interface SearchIndexes {
  channels: SearchIndex<Channel>;
  movies: SearchIndex<MediaItem>;
  series: SearchIndex<MediaItem>;
  people: SearchIndex<Person>;
  programmes: SearchIndex<ProgrammeHit>;
}

export function buildIndexes(channels: readonly Channel[], media: readonly MediaItem[], people: readonly Person[], programmes: SearchIndex<ProgrammeHit>): SearchIndexes {
  return {
    channels: memoIndex(channels, (c) => c.name),
    movies: buildIndex(media.filter((m) => m.kind === 'movie'), (m) => m.title),
    series: buildIndex(media.filter((m) => m.kind === 'series'), (m) => m.title),
    people: buildIndex(people, (p) => p.name),
    programmes,
  };
}

export interface Found<T> { items: T[]; total: number }
export interface SearchResults {
  query: string;
  channel: Found<Channel>;
  movie: Found<MediaItem>;
  series: Found<MediaItem>;
  person: Found<Person>;
  programme: Found<ProgrammeHit>;
  total: number;
}

/** Shortest query searched (one letter would match half of a 20 000-channel list). */
export const MIN_QUERY = 2;

/**
 * Every kind for `query`, up to `limit` results each (the totals count every match). Programmes: one hit per
 * channel and title (its next airing), on air first.
 */
export function runSearch(ix: SearchIndexes, query: string, limit: number): SearchResults {
  const q = query.trim();
  const none = { items: [], total: 0 };
  if (fold(q).length < MIN_QUERY) return { query: q, channel: none, movie: none, series: none, person: none, programme: none, total: 0 };
  const channel = searchIndex(ix.channels, q, limit);
  const movie = searchIndex(ix.movies, q, limit);
  const series = searchIndex(ix.series, q, limit);
  const person = searchIndex(ix.people, q, limit);
  const raw = searchIndex(ix.programmes, q, limit * 6);
  const seen = new Set<string>();
  const progs: ProgrammeHit[] = [];
  for (const p of [...raw.items].sort((a, b) => a.start - b.start)) {
    const k = `${p.channel.key}\u0000${p.title}`;
    if (seen.has(k)) continue;
    seen.add(k);
    progs.push(p);
    if (progs.length >= limit) break;
  }
  const programme = { items: progs, total: Math.max(progs.length, raw.total) };
  return { query: q, channel, movie, series, person, programme, total: channel.total + movie.total + series.total + person.total + programme.total };
}

/** The category chips to show for these results: "All" and every kind that has results, in a fixed order. */
export const KIND_ORDER = ['channel', 'movie', 'series', 'person', 'programme'] as const;
export type ResultKind = typeof KIND_ORDER[number];
export function categoriesWithResults(r: SearchResults | undefined): SearchCategory[] {
  if (!r || !r.total) return [];
  return ['all', ...KIND_ORDER.filter((k) => r[k].total > 0)];
}

// ---------------------------------------------------------------- browse (empty query)

export interface BrowseEntry<T extends string = string> { value: T; count: number }
export interface Browse { channel: BrowseEntry<CanonicalCategory>[]; movie: BrowseEntry[]; series: BrowseEntry[] }

/**
 * Categories to browse when nothing is typed, from the viewer's own data: channel categories (as Live TV groups
 * them) and the provider's film / series genres, biggest first. Adult categories are never offered.
 */
export function browseCategories(channels: readonly Channel[], media: readonly MediaItem[], limit = 10): Browse {
  const chan = new Map<CanonicalCategory, number>();
  for (const c of channels) {
    const cat = c.category ?? canonicalCategory(c.group, c.name);
    if (cat === 'adult') continue;
    chan.set(cat, (chan.get(cat) ?? 0) + 1);
  }
  const genres = (kind: MediaItem['kind']) => {
    const m = new Map<string, { label: string; count: number }>();
    for (const x of media) {
      if (x.kind !== kind) continue;
      for (const g of new Set(x.genres)) {
        if (!g.trim() || canonicalCategory(g) === 'adult') continue;
        const k = g.trim();
        const e = m.get(k);
        if (e) e.count++; else m.set(k, { label: k, count: 1 });
      }
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit).map((e) => ({ value: e.label, count: e.count }));
  };
  return {
    channel: CATEGORY_ORDER.filter((c) => chan.has(c)).map((c) => ({ value: c, count: chan.get(c)! })).slice(0, limit),
    movie: genres('movie'),
    series: genres('series'),
  };
}
