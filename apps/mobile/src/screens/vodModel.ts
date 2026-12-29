import { type Episode, type MediaItem } from '@nexus/core';
import type { MessageKey } from '../i18n';
import type { LibraryState, ProgressEntry } from '../state/library';
import { titleIds } from './titleVersions';
import { pacer, runSteps } from '../data/steps';

/**
 * Pure helpers for Movies (Cinema), Series and Home: metadata lines, sorting, filtering and the
 * "what plays next" rule for series. No React here, so the rules are unit-tested directly.
 */
type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type SortKey = 'added' | 'az' | 'year' | 'rating';
export const SORT_KEYS: readonly SortKey[] = ['added', 'az', 'year', 'rating'];
/** Cards rendered per step: the DOM stays small even for catalogues of thousands of titles. */
export const PAGE_SIZE = 48;
/** Focusing a card within this many of the last revealed one reveals the next page (about two TV rows). */
export const REVEAL_AHEAD = 14;
/** The chosen sort per kind ({ movie: 'az', series: 'added' }), kept across sessions. */
export const SORT_STORAGE_KEY = 'nexus.vod.sort.v1';

export function readSort(kind: string): SortKey {
  try {
    const v = (JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) ?? '{}') as Record<string, unknown>)[kind];
    return v === 'az' || v === 'year' || v === 'rating' ? v : 'added';
  } catch { return 'added'; }
}
export function writeSort(kind: string, sort: SortKey) {
  try {
    const all = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify({ ...all, [kind]: sort }));
  } catch { /* storage unavailable: the choice lasts for this screen only */ }
}
/** Minimum star score ('9' = ★ 9 or more), titles without a score ('none'), or no rating filter (''). */
export type RatingFilter = '' | '9' | '8' | '7' | '6' | '5' | 'none';
export const RATING_THRESHOLDS = ['9', '8', '7', '6', '5'] as const;
export const FAVOURITES = '\u0000favourites';
export const ALL = '';

/** Demo catalogue items have no owning source. */
export const isDemoMedia = (m: MediaItem) => !m.sourceId;

/** Provider categories mapped to "adult" (e.g. "XXX | Adults") stay hidden until the PIN unlocks them. */
export { isAdultMediaItem as isAdultMedia } from '../state/parentalPin';

/** "1h 05m" / "45m", localised; empty for unknown or zero durations. */
export function runtime(sec: number | undefined, t: T): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.max(1, Math.round(sec / 60));
  const h = Math.floor(m / 60);
  return h ? t('vod.runtimeHM', { h, m: String(m % 60).padStart(2, '0') }) : t('vod.runtimeM', { m });
}

export const seasonsOf = (episodes: readonly Episode[] | undefined) => [...new Set((episodes ?? []).map((e) => e.season))].sort((a, b) => a - b);

/** Year · up to two genres · runtime (movies) or seasons (series). Unknown parts are left out entirely. */
export function mediaMeta(m: MediaItem, t: T, genres = 2): string {
  const seasons = m.kind === 'series' ? seasonsOf(m.episodes).length : 0;
  return [
    m.year > 0 ? String(m.year) : '',
    m.genres.slice(0, genres).join(', '),
    m.kind === 'movie' ? runtime(m.durationSec, t) : seasons ? t('vod.seasons', { count: seasons }) : '',
  ].filter(Boolean).join(' · ');
}

/** Short card line: year · first genre. */
export const cardMeta = (m: MediaItem) => [m.year > 0 ? String(m.year) : '', m.genres[0] ?? ''].filter(Boolean).join(' · ');

/** A score worth showing: above 0 and below a perfect 10 (an out-of-scale value or a placeholder 10 is no score). */
const realScore = (n: number) => n > 0 && n < 9.95;

const scores = new Map<string, number | undefined>();
/**
 * Numeric score of a provider rating ("★ 7.4"); age certificates ("12", "All") are not scores, and neither is a
 * value above 10 or a perfect 10 (panels give new, unrated releases "10"), possibly cached before the provider fix.
 */
export function ratingScore(m: MediaItem): number | undefined {
  const rating = m.rating;
  if (!rating) return undefined;
  // Read once per rating text: rankings score every title several times, and a catalogue has few distinct ratings.
  if (scores.has(rating)) return scores.get(rating);
  const r = rating.match(/^★\s*(\d+(?:\.\d+)?)/);
  const n = r ? Number(r[1]) : NaN;
  const out = realScore(n) ? n : undefined;
  if (scores.size >= 5_000) scores.clear();
  scores.set(rating, out);
  return out;
}

/**
 * A rating fit to show: a score out of 10 ("★ 7.4") or an age certificate as written. A "score" above 10 (an age
 * rating or a 0–100 value some panels put there, possibly still in a catalogue cached before the fix) is left out.
 */
export function shownRating(rating: string | undefined): string | undefined {
  if (!rating) return undefined;
  const r = rating.match(/^★\s*(\d+(?:\.\d+)?)/);
  if (!r) return rating;
  return realScore(Number(r[1])) ? rating : undefined;
}

/** The score a poster card shows in its corner ("7.4"), when the provider gave one out of 10. */
export function cardScore(m: MediaItem): string | undefined {
  return ratingScore(m)?.toFixed(1);
}

export function sortMedia(items: readonly MediaItem[], key: SortKey, locale: string): MediaItem[] {
  if (key === 'added') return [...items]; // provider order
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const az = (a: MediaItem, b: MediaItem) => collator.compare(a.title, b.title);
  if (key === 'az') return [...items].sort(az);
  if (key === 'year') return [...items].sort((a, b) => (b.year || -1) - (a.year || -1) || az(a, b));
  return [...items].sort((a, b) => (ratingScore(b) ?? -1) - (ratingScore(a) ?? -1) || az(a, b));
}

/** Years actually present in the catalogue with how many titles carry each, newest first. */
export function yearOptions(items: readonly MediaItem[]): { year: number; count: number }[] {
  const count = new Map<number, number>();
  for (const m of items) if (m.year > 0) count.set(m.year, (count.get(m.year) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[0] - a[0]).map(([year, n]) => ({ year, count: n }));
}

/** Rating buckets (★ ≥ 9 … ≥ 5, no score) with their counts; empty buckets are left out. */
export function ratingOptions(items: readonly MediaItem[]): { value: Exclude<RatingFilter, ''>; count: number }[] {
  const scores = items.map(ratingScore);
  const out: { value: Exclude<RatingFilter, ''>; count: number }[] = RATING_THRESHOLDS.map((t) => ({ value: t, count: scores.filter((s) => s !== undefined && s >= Number(t)).length }));
  out.push({ value: 'none', count: scores.filter((s) => s === undefined).length });
  return out.filter((o) => o.count > 0);
}

export function matchesRating(m: MediaItem, rating: RatingFilter): boolean {
  if (!rating) return true;
  const s = ratingScore(m);
  return rating === 'none' ? s === undefined : s !== undefined && s >= Number(rating);
}

/** Genres ordered by how many titles carry them (most common first). */
/** Real number of titles per genre (a title with several genres counts in each). */
export function genreCountsOf(items: readonly MediaItem[]): Map<string, number> {
  return runSteps(genreCountsSteps(items, 0));
}

/** `genreCountsOf`, pausing every `slice` titles (data/steps). */
export function* genreCountsSteps(items: readonly MediaItem[], slice: number): Generator<void, Map<string, number>, void> {
  const pause = pacer(slice);
  const count = new Map<string, number>();
  for (const m of items) {
    if (pause.tick()) yield;
    for (const g of new Set(m.genres)) count.set(g, (count.get(g) ?? 0) + 1);
  }
  return count;
}

export function genresOf(items: readonly MediaItem[]): string[] {
  return genresByCount(genreCountsOf(items));
}

/** Genres of `genreCountsOf` counts, most common first (then by name). */
export function genresByCount(count: ReadonlyMap<string, number>): string[] {
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
}

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterMedia(items: readonly MediaItem[], opts: { genre: string; query: string; favourites: readonly string[]; year?: number; rating?: RatingFilter }): MediaItem[] {
  const year = opts.year ?? 0;
  const rating = opts.rating ?? '';
  const q = fold(opts.query.trim());
  const fav = opts.genre === FAVOURITES ? new Set(opts.favourites) : undefined;
  return items.filter((m) =>
    (!year || m.year === year) && matchesRating(m, rating)
    && (opts.genre === ALL || (fav ? titleIds(m).some((id) => fav.has(id)) : m.genres.includes(opts.genre)))
    && (!q || fold(m.title).includes(q) || m.genres.some((g) => fold(g).includes(q)) || (m.year > 0 && String(m.year) === q)));
}

export type NextUp =
  | { kind: 'none' }
  | { kind: 'resume'; episode: Episode; progress: ProgressEntry }
  | { kind: 'continue'; episode: Episode }
  | { kind: 'start'; episode: Episode }
  | { kind: 'again'; episode: Episode };

/** Episodes in viewing order (season, then episode number). */
export const ordered = (episodes: readonly Episode[] | undefined) => [...(episodes ?? [])].sort((a, b) => a.season - b.season || a.episode - b.episode);

/**
 * What the series "Continue" button plays, using only this series' own episodes:
 * 1. the episode with the most recent resume point;
 * 2. otherwise the first unwatched episode after the last watched one (or the first unwatched at all);
 * 3. nothing watched → the first episode; everything watched → watch again from the first.
 */
export function nextUp(series: MediaItem, lib: Pick<LibraryState, 'progress' | 'watched'>): NextUp {
  const eps = ordered(series.episodes);
  if (!eps.length) return { kind: 'none' };
  let resume: { episode: Episode; progress: ProgressEntry } | undefined;
  for (const e of eps) {
    const p = lib.progress[e.id];
    if (p && (!resume || p.updatedAt > resume.progress.updatedAt)) resume = { episode: e, progress: p };
  }
  if (resume) return { kind: 'resume', ...resume };
  const lastWatched = eps.reduce((acc, e, i) => (lib.watched[e.id] ? i : acc), -1);
  if (lastWatched < 0) return { kind: 'start', episode: eps[0]! };
  const after = eps.slice(lastWatched + 1).find((e) => !lib.watched[e.id]) ?? eps.find((e) => !lib.watched[e.id]);
  return after ? { kind: 'continue', episode: after } : { kind: 'again', episode: eps[0]! };
}

/** Free-text episode description, when the source provides one. */
export const episodeDescription = (e: Episode) => {
  const x = e as Episode & { description?: unknown; plot?: unknown };
  const d = typeof e.synopsis === 'string' && e.synopsis ? e.synopsis : typeof x.description === 'string' ? x.description : typeof x.plot === 'string' ? x.plot : '';
  return d.trim();
};
