import { useEffect, useRef, useState } from 'react';
import { SourceError, type Episode, type MediaDetails, type MediaItem } from '@nexus/core';
import { useSourceManager } from '../data/DataContext';
import { rememberCredits } from '../data/searchCredits';
import { useT } from '../i18n';
import { onProfileChange } from '../state/profileScope';
import { errorFault, faultMessage } from '../sources/text';

/**
 * Provider details and episodes of a movie / series, shared by the Movies and Series details pages (Modules 3–4):
 * `useDetails` (get_vod_info / get_series_info), `useEpisodes` (explicit loading / empty / error / invalid states)
 * and the season + episode remembered per series.
 */

/** Account problems (expired, refused, login) are named; other failures keep the generic episode error. */
export const accountFault = (s: Pick<EpisodeState, 'status' | 'error'>) => s.status === 'error' && s.error !== undefined && ['expired', 'provider-refused', 'login'].includes(errorFault(s.error));
export function episodeErrorText(s: Pick<EpisodeState, 'status' | 'error'>, t: ReturnType<typeof useT>): string {
  if (s.status === 'invalid') return t('vod.episodesInvalid');
  return accountFault(s) ? faultMessage(s.error, t) : t('vod.episodesError');
}

export type DetailsState = { status: 'idle' | 'loading' | 'done' | 'error'; details: MediaDetails; error?: unknown };

/**
 * Extra details from the provider (Xtream get_vod_info / get_series_info), fetched when the panel
 * opens and cached by the source manager. Titles without a source (demo) or from M3U lists have none.
 * `enabled: false` asks nothing (a title's page asks its best version's details only when another version plays).
 */
export function useDetails(item: MediaItem, enabled = true): DetailsState & { retry: () => void } {
  const sources = useSourceManager();
  const can = enabled && typeof sources?.mediaDetails === 'function' && !!item.sourceId && /^xt(vod|series):/.test(item.id);
  const [state, setState] = useState<DetailsState & { for: string }>({ for: item.id, status: can ? 'loading' : 'idle', details: {} });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!can || !sources || !item.sourceId) return;
    let live = true;
    // A retry keeps what this title already showed; another title (a language version chosen) starts empty.
    setState((s) => (s.for === item.id ? { ...s, status: 'loading' } : { for: item.id, status: 'loading', details: {} }));
    sources.mediaDetails(item.sourceId, item.id).then(
      (details) => { rememberCredits(item.id, details.cast, details.director); if (live) setState({ for: item.id, status: 'done', details }); },
      (error: unknown) => { if (live) setState((s) => ({ ...(s.for === item.id ? s : { details: {} }), for: item.id, status: 'error', error })); },
    );
    return () => { live = false; };
  }, [can, sources, item.sourceId, item.id, attempt]);
  const retry = () => setAttempt((n) => n + 1);
  // Never another title's details, even for the render before the effect runs.
  if (state.for !== item.id) return { status: can ? 'loading' : 'idle', details: {}, retry };
  const { for: _for, ...rest } = state;
  return { ...rest, retry };
}

/** What the catalogue has, completed (never replaced by guesses) with what the provider's details add. */
export function merged(item: MediaItem, d: MediaDetails) {
  return {
    synopsis: item.synopsis?.trim() || d.synopsis || '',
    genres: item.genres.length ? item.genres : d.genres ?? [],
    year: item.year > 0 ? item.year : d.year ?? 0,
    rating: item.rating ?? d.rating,
    durationSec: item.durationSec || d.durationSec,
    cast: d.cast ?? (item.sourceId ? item.credits : undefined),
    director: d.director,
    originalTitle: d.originalTitle,
    poster: item.poster ?? d.poster,
    backdrop: d.backdrop,
    quality: d.quality,
    backdrops: d.backdrops ?? [],
    trailer: d.trailer,
    certification: d.certification,
  };
}

/**
 * Episodes of a series, with explicit states: `loading` (never shown as "no episodes"), `loaded`,
 * `empty` (the provider answered with none), `error` (provider unreachable / refused) and `invalid`
 * (the provider answered something that is not a series description). Responses for another series
 * (the viewer moved on) are ignored: each request carries an id and only the latest one is applied.
 */
export type EpisodeState = { status: 'loading' | 'loaded' | 'empty' | 'error' | 'invalid'; episodes: readonly Episode[]; error?: unknown };

export function useEpisodes(item: MediaItem): EpisodeState & { retry: () => void } {
  const sources = useSourceManager();
  const known = item.episodes?.length ? item.episodes : undefined;
  const needs = item.kind === 'series' && !!item.sourceId && !known && typeof sources?.loadEpisodes === 'function';
  const [state, setState] = useState<EpisodeState & { for: string }>({ for: item.id, status: needs ? 'loading' : known ? 'loaded' : 'empty', episodes: known ?? [] });
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    if (!needs || !sources || !item.sourceId) return;
    const id = ++request.current;
    setState({ for: item.id, status: 'loading', episodes: [] });
    sources.loadEpisodes(item.sourceId, item.id).then(
      (episodes) => { if (id === request.current) setState({ for: item.id, status: episodes.length ? 'loaded' : 'empty', episodes }); },
      (e: unknown) => {
        if (id !== request.current) return;
        console.warn('[nexus/series] episodes failed', e);
        const invalid = e instanceof SourceError && (e.reason === 'unexpected-response' || e.code === 'invalid-playlist');
        setState({ for: item.id, status: invalid ? 'invalid' : 'error', episodes: [], error: e });
      },
    );
    return () => { request.current++; };
  }, [needs, sources, item.sourceId, item.id, attempt]);
  const retry = () => setAttempt((n) => n + 1);
  // The catalogue already has them (cached, or they arrived through the media reload): they win.
  if (known) return { status: 'loaded', episodes: known, retry };
  if (state.for !== item.id) return { status: needs ? 'loading' : 'empty', episodes: [], retry };
  return { status: needs ? state.status : 'empty', episodes: state.episodes, error: state.error, retry };
}

/**
 * Season and episode last used per series (app session): Back from the player lands on the same season and
 * episode. `at` is when the player was opened (episodes watched after it, also by the player's own "next
 * episode", count as the one just played).
 */
export const seriesMemory = new Map<string, { season?: number; episodeId?: string; at?: number }>();
/** Forgets remembered seasons/episodes (tests, a profile switch: the next profile starts from its own history). */
export function resetSeriesMemory() { seriesMemory.clear(); }
onProfileChange(resetSeriesMemory);

