import { recommendSteps, type Candidate, type Channel, type Episode, type MediaItem, type ViewEvent } from '@nexus/core';
import type { LibraryState, ProgressEntry } from '../../state/library';
import { progressRatio } from '../../state/library';
import { ratingScore } from '../vodModel';
import { filterSteps, pacer, runSteps } from '../../data/steps';
import { perList } from '../../data/memo';

/**
 * Pure helpers for Home ("For you"): which titles are featured, what continues, and the
 * recommendations derived from the viewer's own history (packages/core recommend.ts). Only real data:
 * nothing is invented, and a rail with nothing real to show is left out by the screen.
 */

/** Rank used for "featured": provider artwork first, then the provider's rating, then the newest year. */
function featuredScore(m: MediaItem): number {
  return (m.poster ? 1_000_000 : 0) + (ratingScore(m) ?? 0) * 10_000 + (m.year > 0 ? m.year : 0);
}

/**
 * The `limit` best titles by `featuredScore` in one pass (no sort of the whole catalogue: tens of
 * thousands of titles on a TV box). Ties keep the provider's order. Titles already finished are left
 * for last; `exclude` ids are skipped.
 */
export function topFeatured(items: readonly MediaItem[], limit: number, opts: { exclude?: ReadonlySet<string>; watched?: Readonly<Record<string, unknown>> } = {}): MediaItem[] {
  return runSteps(topFeaturedSteps(items, limit, opts, 0));
}

/** `topFeatured`, pausing every `slice` titles (data/steps). */
export function* topFeaturedSteps(items: readonly MediaItem[], limit: number, opts: { exclude?: ReadonlySet<string>; watched?: Readonly<Record<string, unknown>> } = {}, slice = 0): Generator<void, MediaItem[], void> {
  if (limit <= 0) return [];
  const pause = pacer(slice);
  const best: { m: MediaItem; s: number }[] = [];
  for (const m of items) {
    if (pause.tick()) yield;
    if (opts.exclude?.has(m.id)) continue;
    const s = featuredScore(m) - (opts.watched?.[m.id] ? 2_000_000 : 0);
    if (best.length === limit && s <= best[best.length - 1]!.s) continue;
    let i = best.length;
    while (i > 0 && best[i - 1]!.s < s) i--;
    best.splice(i, 0, { m, s });
    if (best.length > limit) best.pop();
  }
  return best.map((x) => x.m);
}

/** Hero carousel: up to `max` featured titles, films and series interleaved (two films, then a series). */
export function heroSlides(movies: readonly MediaItem[], series: readonly MediaItem[], lib: Pick<LibraryState, 'watched'>, max = 6): MediaItem[] {
  const mv = topFeatured(movies, max, { watched: lib.watched });
  const sr = topFeatured(series, Math.ceil(max / 3), { watched: lib.watched });
  const out: MediaItem[] = [];
  let i = 0, j = 0;
  while (out.length < max && (i < mv.length || j < sr.length)) {
    if ((out.length % 3 === 2 && j < sr.length) || i >= mv.length) out.push(sr[j++]!);
    else out.push(mv[i++]!);
  }
  return out;
}

export interface ContinueEntry {
  key: string;
  /** Movie id or episode id (the progress key). */
  progressId: string;
  item: MediaItem;
  episode?: Episode;
  progress: ProgressEntry;
  /** Player route that resumes it. */
  route: string;
  /** Seconds left. */
  remaining: number;
}

/** A title's provider entries: its language versions (core `collapseLanguageVersions`), or itself. */
const entriesOf = (m: MediaItem): readonly MediaItem[] => (m.versions?.length ? m.versions.map((v) => v.item) : [m]);

/**
 * "Continue watching": in-progress movies and episodes of the visible catalogue, most recent first.
 * Finished titles (watched after the last resume point) are left out. One lookup map, so a big
 * catalogue costs one pass. A title with language versions shows under its own name, and resumes the version
 * actually watched (the route is that version's); a film started in two versions is listed once, its latest.
 */
export function continueWatching(catalogue: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>, limit = 20): ContinueEntry[] {
  return runSteps(continueWatchingSteps(catalogue, lib, limit, 0));
}

/** `continueWatching`, pausing every `slice` titles (data/steps). */
export function* continueWatchingSteps(catalogue: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>, limit = 20, slice = 0): Generator<void, ContinueEntry[], void> {
  const pause = pacer(slice);
  const entries = Object.entries(lib.progress)
    .filter(([id, p]) => progressRatio(p) > 0 && !(lib.watched[id] && lib.watched[id]!.at >= p.updatedAt))
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt);
  if (!entries.length) return [];
  const byId = new Map<string, { item: MediaItem; episode?: Episode }>();
  for (const m of catalogue) {
    if (pause.tick()) yield;
    for (const x of entriesOf(m)) {
      if (m.kind === 'movie') byId.set(x.id, { item: m });
      else for (const e of x.episodes ?? []) byId.set(e.id, { item: m, episode: e });
    }
  }
  const out: ContinueEntry[] = [];
  const films = new Set<MediaItem>();
  for (const [id, p] of entries) {
    const hit = byId.get(id);
    if (!hit) continue;
    if (!hit.episode) { if (films.has(hit.item)) continue; films.add(hit.item); }
    out.push({
      key: hit.episode ? `${hit.item.id}::${id}` : id, progressId: id, item: hit.item, episode: hit.episode, progress: p,
      route: hit.episode ? `/player/episode/${encodeURIComponent(id)}` : `/player/movie/${encodeURIComponent(id)}`,
      remaining: Math.max(0, p.duration - p.position),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The viewer's history as view events (recommend.ts input): resume points and finished titles, mapped
 * to their film / series with its genres. Episodes count for their series, versions for their title.
 */
export function viewHistory(catalogue: readonly MediaItem[], lib: Pick<LibraryState, 'progress' | 'watched'>): ViewEvent[] {
  const ids = new Set([...Object.keys(lib.progress), ...Object.keys(lib.watched)]);
  if (!ids.size) return [];
  const owner = new Map<string, MediaItem>();
  for (const m of catalogue) {
    for (const x of entriesOf(m)) {
      if (m.kind === 'movie') { if (ids.has(x.id)) owner.set(x.id, m); }
      else for (const e of x.episodes ?? []) if (ids.has(e.id)) owner.set(e.id, m);
    }
  }
  const out: ViewEvent[] = [];
  for (const [id, m] of owner) {
    const p = lib.progress[id];
    const w = lib.watched[id];
    if (p) out.push({ itemId: m.id, kind: m.kind, tags: m.genres, at: p.updatedAt, watchedSec: p.position, completion: progressRatio(p) });
    if (w) out.push({ itemId: m.id, kind: m.kind, tags: m.genres, at: w.at, watchedSec: m.durationSec || 3600, completion: 1 });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Every title with genres as a candidate, once per catalogue (both recommendation rails score the same titles). */
function* allCandidatesSteps(items: readonly MediaItem[], slice: number): Generator<void, Candidate[], void> {
  const pause = pacer(slice);
  const out: Candidate[] = [];
  for (const m of items) {
    if (pause.tick()) yield;
    if (m.genres.length > 0) out.push({ id: m.id, kind: m.kind, title: m.title, tags: m.genres });
  }
  return out;
}
const allCandidates = perList((items: readonly MediaItem[]) => runSteps(allCandidatesSteps(items, 0)));
function* candidatesSteps(items: readonly MediaItem[], skip: ReadonlySet<string>, slice: number): Generator<void, Candidate[], void> {
  const all = allCandidates.has(items) ? allCandidates(items) : allCandidates.set(items, yield* allCandidatesSteps(items, slice));
  return yield* filterSteps(all, (c) => !skip.has(c.id), slice);
}

/** Id → title (the last one with that id), once per catalogue. */
function* idIndexSteps(items: readonly MediaItem[], slice: number): Generator<void, Map<string, MediaItem>, void> {
  const pause = pacer(slice);
  const byId = new Map<string, MediaItem>();
  for (const m of items) { if (pause.tick()) yield; byId.set(m.id, m); }
  return byId;
}
const idIndex = perList((items: readonly MediaItem[]) => runSteps(idIndexSteps(items, 0)));
function* resolveSteps(ids: readonly string[], items: readonly MediaItem[], slice: number): Generator<void, MediaItem[], void> {
  const byId = idIndex.has(items) ? idIndex(items) : idIndex.set(items, yield* idIndexSteps(items, slice));
  return ids.map((id) => byId.get(id)).filter((m): m is MediaItem => !!m);
}

/**
 * "Because you watched X": X is the title watched most recently; the suggestions share its genres
 * (recommend.ts on X's history alone). Titles already seen or in progress are not suggested.
 */
export function becauseYouWatched(history: readonly ViewEvent[], catalogue: readonly MediaItem[], opts: { now?: number; limit?: number; skip?: ReadonlySet<string> } = {}): { anchor: MediaItem; items: MediaItem[] } | undefined {
  return runSteps(becauseYouWatchedSteps(history, catalogue, opts, 0));
}

/** `becauseYouWatched`, pausing every `slice` titles (data/steps). */
export function* becauseYouWatchedSteps(history: readonly ViewEvent[], catalogue: readonly MediaItem[], opts: { now?: number; limit?: number; skip?: ReadonlySet<string> } = {}, slice = 0): Generator<void, { anchor: MediaItem; items: MediaItem[] } | undefined, void> {
  const last = history[0];
  if (!last) return undefined;
  const anchor = catalogue.find((m) => m.id === last.itemId);
  if (!anchor || !anchor.genres.length) return undefined;
  const seen = new Set([...history.map((e) => e.itemId), ...(opts.skip ?? [])]);
  const own = history.filter((e) => e.itemId === anchor.id);
  const recs = yield* recommendSteps(own, yield* candidatesSteps(catalogue, seen, slice), { now: opts.now, limit: opts.limit ?? 15 }, slice);
  return { anchor, items: yield* resolveSteps(recs.map((r) => r.id), catalogue, slice) };
}

/**
 * "Recommended for you": the whole history (affinity × recency × time of day, recommend.ts). Only when
 * the history has at least two different titles, otherwise it would repeat "Because you watched".
 */
export function recommendedForYou(history: readonly ViewEvent[], catalogue: readonly MediaItem[], opts: { now?: number; limit?: number; skip?: ReadonlySet<string> } = {}): MediaItem[] {
  return runSteps(recommendedForYouSteps(history, catalogue, opts, 0));
}

/** `recommendedForYou`, pausing every `slice` titles (data/steps). */
export function* recommendedForYouSteps(history: readonly ViewEvent[], catalogue: readonly MediaItem[], opts: { now?: number; limit?: number; skip?: ReadonlySet<string> } = {}, slice = 0): Generator<void, MediaItem[], void> {
  if (new Set(history.map((e) => e.itemId)).size < 2) return [];
  const seen = new Set([...history.map((e) => e.itemId), ...(opts.skip ?? [])]);
  const recs = yield* recommendSteps(history, yield* candidatesSteps(catalogue, seen, slice), { now: opts.now, limit: opts.limit ?? 15 }, slice);
  return yield* resolveSteps(recs.map((r) => r.id), catalogue, slice);
}

/** Channels by key in the order of `keys` (favourites, recently watched), visible ones only. */
export function channelsByKeys(channels: readonly Channel[], keys: readonly string[]): Channel[] {
  if (!keys.length) return [];
  const byKey = new Map(channels.map((c) => [c.key, c]));
  return keys.map((k) => byKey.get(k)).filter((c): c is Channel => !!c);
}
