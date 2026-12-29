import type { Episode, MediaItem } from '@nexus/core';
import type { LibraryState } from '../../state/library';
import { progressRatio } from '../../state/library';
import { continueWatching, type ContinueEntry } from '../home/homeModel';
import { nextUp, ordered, type NextUp } from '../vodModel';
import { RAIL_SIZE } from '../movies/moviesModel';

/**
 * Pure rules of Series (Module 4): "Continue watching" per series, what a series card shows, which season the
 * details page opens on, the episode window of a long season and per-episode marking. Only the viewer's own
 * library and the provider's episodes are used; nothing is invented. The catalogue rails themselves are the
 * Movies rules (moviesModel), which are generic over titles.
 */

type Lib = Pick<LibraryState, 'progress' | 'watched'>;

/** Episode rows rendered per step of a season (a 120-episode season starts with this many). */
export const EPISODE_PAGE = 24;
/** Focusing a row within this many of the last one rendered reveals the next step. */
export const EPISODE_REVEAL = 6;

/**
 * "Continue watching" for Series: one card per series, its most recently watched episode with a resume point
 * (most recent first). Series whose episodes the catalogue does not know are never listed (nothing to resume).
 */
export function continuingSeries(series: readonly MediaItem[], lib: Lib, limit = RAIL_SIZE): ContinueEntry[] {
  const out: ContinueEntry[] = [];
  const seen = new Set<string>();
  for (const e of continueWatching(series, lib, Number.POSITIVE_INFINITY)) {
    if (!e.episode || seen.has(e.item.id)) continue;
    seen.add(e.item.id);
    out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * What a series card shows from the viewer's library: a tick once every known episode is watched; otherwise the
 * share of its episodes watched (an episode in progress counts by its progress), or nothing without history. With
 * language versions, the version the viewer is furthest in.
 */
export function seriesCardState(item: MediaItem, lib: Lib): { watched: boolean; progress?: number } {
  // A series with language versions: the version the viewer got furthest in (each keeps its own episodes).
  if (item.versions?.length) {
    let best: { watched: boolean; progress?: number } = { watched: false };
    for (const v of item.versions) {
      const s = seriesCardState(v.item, lib);
      if (s.watched) return s;
      if ((s.progress ?? 0) > (best.progress ?? 0)) best = s;
    }
    return best;
  }
  const eps = item.episodes;
  if (!eps?.length) return { watched: false };
  let done = 0, partial = 0;
  for (const e of eps) {
    const p = lib.progress[e.id];
    if (p) partial += progressRatio(p);
    else if (lib.watched[e.id]) done++;
  }
  if (done === eps.length) return { watched: true };
  const share = (done + partial) / eps.length;
  return { watched: false, progress: share > 0 ? share : undefined };
}

/** The generic titles providers (and the Xtream normaliser) give episodes that have none: "Episode 3", "Ep. 3". */
/** Titles that only number the episode: "Episódio 3", "Ep. 3", "S01E01", "S1 E1", "1x01", "T1 E1", "Capítulo 3". */
const GENERIC_TITLE = /^(?:(?:episode|episódio|episodio|épisode|folge|ep\.?|cap[ií]tulo)\s*\d+|s\d{1,2}\s*\.?\s*[ex]?\s*\d{1,3}|t\d{1,2}\s*e\s*\d{1,3}|\d{1,2}x\d{1,3})$/i;
/** The provider's own episode title, or undefined when it sent none (or only "Episode N"). */
export function ownEpisodeTitle(e: Pick<Episode, 'title'>): string | undefined {
  const t = e.title?.trim();
  return t && !GENERIC_TITLE.test(t) ? t : undefined;
}

/** Episodes per season, each in viewing order; seasons in order. A season without episodes never appears. */
export function bySeason(episodes: readonly Episode[]): Map<number, Episode[]> {
  const out = new Map<number, Episode[]>();
  for (const e of ordered(episodes)) {
    let list = out.get(e.season);
    if (!list) out.set(e.season, (list = []));
    list.push(e);
  }
  return out;
}

/**
 * The season the details page shows: the one the viewer picked (or came back to), else the season of the episode
 * "Continue" plays, else the first.
 */
export function defaultSeason(seasons: readonly number[], next: NextUp, picked?: number): number | undefined {
  if (picked !== undefined && seasons.includes(picked)) return picked;
  if (next.kind !== 'none' && seasons.includes(next.episode.season)) return next.episode.season;
  return seasons[0];
}

/** The series with the episodes the page knows (the catalogue's own list wins). */
export const withEpisodes = (item: MediaItem, episodes: readonly Episode[]): MediaItem =>
  (item.episodes?.length || !episodes.length ? item : { ...item, episodes: [...episodes] });

/** What "Continue" plays for a series whose episodes are known (vodModel.nextUp). */
export const nextEpisode = (item: MediaItem, episodes: readonly Episode[], lib: Lib): NextUp => nextUp(withEpisodes(item, episodes), lib);

/**
 * The episode of `episodes` the viewer watched most recently after `since` (a resume point saved, or finished):
 * Back from the player lands there, also when the player moved on to the next episodes by itself.
 */
export function latestWatched(episodes: readonly Episode[], lib: Lib, since: number): Episode | undefined {
  let best: Episode | undefined;
  let at = since;
  for (const e of episodes) {
    const t = Math.max(lib.progress[e.id]?.updatedAt ?? 0, lib.watched[e.id]?.at ?? 0);
    if (t > at) { at = t; best = e; }
  }
  return best;
}

/** Ids of the episodes before `episode` (viewing order) not watched yet: "Mark earlier episodes as watched". */
export function earlierUnwatched(episodes: readonly Episode[], episode: Episode, lib: Lib): string[] {
  const out: string[] = [];
  for (const e of ordered(episodes)) {
    if (e.season > episode.season || (e.season === episode.season && e.episode >= episode.episode)) break;
    if (!lib.watched[e.id]) out.push(e.id);
  }
  return out;
}

/** True when every episode given is watched (and there is at least one). */
export const allWatched = (episodes: readonly Episode[], lib: Lib) => episodes.length > 0 && episodes.every((e) => !!lib.watched[e.id]);

/** How many rows of a season to render: a page, or enough to include row `index` (Back to a far episode) plus a little ahead. */
export const episodeWindow = (index: number) => Math.max(EPISODE_PAGE, index >= 0 ? index + 1 + EPISODE_REVEAL : 0);
