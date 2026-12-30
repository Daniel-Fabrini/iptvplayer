import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import type { Episode, MediaItem } from '@nexus/core';
import { Button, Icon, ProgressBar, Skeleton } from '@nexus/ui';
import { library, progressRatio, useLibrary } from '../../state/library';
import { useMediaLists } from '../../state/mediaLists';
import { reveal, remoteLikely } from '../../layout/remoteNavigation';
import { useT } from '../../i18n';
import { merged, seriesMemory, useDetails, useEpisodes } from '../MediaDetail';
import { useCastPeople } from '../CastRow';
import { ordered, runtime, shownRating } from '../vodModel';
import { similarMovies } from '../movies/moviesModel';
import { TrailerOverlay } from '../movies/MovieOverlays';
import { DetailsInfo, MediaArt, PhotosSection, SimilarSection, useAfterPaint, usePhotos } from '../movies/detailParts';
import { detailContext, findRestoreTarget, recallFocus, rememberFocus, restoreSelector } from '../movies/moviesView';
import { allWatched, bySeason, defaultSeason, latestWatched, nextEpisode, ownEpisodeTitle } from './seriesModel';
import { inAnyList, isFavouriteTitle, toggleFavouriteTitle, versionDetails } from '../titleVersions';
import { VersionPicker, chooseVersion, useActiveVersion } from '../movies/VersionPicker';
import { EpisodeOptionsSheet, SeasonEpisodes } from './SeasonEpisodes';
import { usePrewarm } from '../../native/prewarm';

const mainEl = () => document.getElementById('main');
/** Focus memory marker: Back from the player lands on the episode just played (see `seriesMemory`). */
const EPISODE_RESTORE = 'episode';

/**
 * A series' page (Module 4, full page in the shell like a movie's): the provider's backdrop under the gradients (or
 * the poster as key art, or the initials), the title, original title, age certificate, genres · year · seasons · ★
 * rating, the synopsis, where the viewer is ("Continue S2 E5 · 12 min left" with its progress, "Start S1 E1", "Watch
 * again from S1 E1"), then Continue / Play (the next unwatched or in-progress episode), Watch from the start
 * (S1 E1), Trailer, Favourite, Add to list and Mark series as watched. Below: the seasons (pills) and the episodes
 * of the season shown (revealed in steps), then the director and the top cast, the provider's extra photos and
 * "You might also like". Only what the catalogue and the provider really have is shown.
 *
 * Remote: Continue has focus on open (or the first action until the episodes are known); Down: the season pills
 * (moving onto a season shows it), the episodes one by one (Right: the episode's watched tick; hold OK or Menu: its
 * options), then the cast, photos and suggestions. Back from the player lands on the episode just played (or on
 * Continue when it was used); Back from the page returns to the card that opened it.
 *
 * Language versions: a series the provider lists once per version ("Série (Dublada)", "Série (Legendada)", each with
 * its own episodes) is one title with "Versão" above the actions. The seasons, the episodes, Continue and the trailer
 * follow the version chosen (remembered per title and profile). Episode progress stays keyed by each version's own
 * episode ids, exactly what the player records: switching version mid-season never moves, copies or overwrites a
 * resume point or a watched mark; the other version shows its own history, and switching back finds everything as it
 * was. Before any choice, the version watched most recently opens (else the default for the app language), so
 * returning to a series resumes the version actually being watched. Favourite and lists belong to the title.
 */
export function SeriesDetailsPage({ item, catalogue, onClose, onOpen, onSeeAll, onAddToList }: {
  item: MediaItem;
  catalogue: readonly MediaItem[];
  onClose: () => void;
  onOpen: (m: MediaItem) => void;
  onSeeAll: (genre: string) => void;
  onAddToList: (m: MediaItem) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const navType = useNavigationType();
  const lib = useLibrary();
  const { lists } = useMediaLists();
  // The version whose episodes the page shows (a series without versions shows its own).
  const active = useActiveVersion(item);
  const v = active?.item ?? item;
  const info = useDetails(v);
  const same = v.id === item.id;
  const titleInfo = useDetails(item, !same);
  const details = useMemo(() => versionDetails(info.details, same ? info.details : titleInfo.details), [info.details, titleInfo.details, same]);
  const loaded = useEpisodes(v);
  const m = merged(item, details);
  const rootRef = useRef<HTMLElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const teaserRef = useRef<HTMLParagraphElement>(null);
  const [trailer, setTrailer] = useState(false);
  const [options, setOptions] = useState<Episode | null>(null);
  const [clamped, setClamped] = useState(false);
  const ready = useAfterPaint(item.id);

  const episodes = useMemo(() => ordered(loaded.episodes), [loaded.episodes]);
  const seasons = useMemo(() => bySeason(episodes), [episodes]);
  const seasonNumbers = useMemo(() => [...seasons.keys()], [seasons]);
  const next = nextEpisode(v, episodes, lib);
  const [picked, setPicked] = useState<number | undefined>(() => seriesMemory.get(item.id)?.season);
  const season = defaultSeason(seasonNumbers, next, picked);
  const finished = allWatched(episodes, lib);
  const fav = isFavouriteTitle(item, lib.favoriteMedia);
  const inList = inAnyList(item, lists);
  const score = m.rating?.startsWith('★') ? shownRating(m.rating) : undefined;
  const certificate = m.certification ?? (m.rating && !score ? m.rating : undefined);
  const meta = [m.genres.slice(0, 3).join(', '), m.year > 0 ? String(m.year) : '', seasonNumbers.length ? t('vod.seasons', { count: seasonNumbers.length }) : ''].filter(Boolean);
  const photos = usePhotos(m);
  const people = useCastPeople(m.director, m.cast, item.title, m.year || undefined, true);
  const similar = useMemo(() => (ready ? similarMovies(item, catalogue, { watched: lib.watched }) : []), [ready, item, catalogue, lib.watched]);
  const canPlay = next.kind !== 'none' && !!next.episode.url;
  usePrewarm(canPlay ? next.episode : undefined);
  const first = episodes[0];

  // The synopsis is shown whole below only when the three lines above cut it.
  useLayoutEffect(() => {
    const el = teaserRef.current;
    setClamped(!!el && el.scrollHeight > el.clientHeight + 1);
  }, [m.synopsis]);

  // ---- focus: the top with Continue focused on open; Back restores the place (an episode, a button, a suggestion) ----
  const restoredFor = useRef<string | null>(null);
  const pendingRestore = useRef<string | undefined>(undefined);
  const autoFocused = useRef<HTMLElement | null>(null);
  const [restoreEpisode, setRestoreEpisode] = useState<{ id: string; scrollTop: number } | null>(null);
  const waiting = loaded.status === 'loading';
  useLayoutEffect(() => {
    if (restoredFor.current === item.id) return;
    const memory = navType === 'POP' ? recallFocus(detailContext(item.id)) : undefined;
    const mem = seriesMemory.get(item.id);
    const toEpisode = memory?.restore === EPISODE_RESTORE && !!mem?.episodeId;
    if (toEpisode && !episodes.length && waiting) return; // the episodes first (normally known: they were played)
    restoredFor.current = item.id;
    const main = mainEl();
    if (toEpisode && episodes.length) {
      // The player may have moved on by itself ("next episode"): the episode watched last is the one to land on.
      const ep = latestWatched(episodes, library.get(), mem!.at ?? 0) ?? episodes.find((e) => e.id === mem!.episodeId);
      if (ep) { setPicked(ep.season); setRestoreEpisode({ id: ep.id, scrollTop: memory!.scrollTop }); return; }
    }
    if (main) main.scrollTop = memory?.scrollTop ?? 0;
    const target = findRestoreTarget(rootRef.current, memory?.restore === EPISODE_RESTORE ? undefined : memory?.restore);
    pendingRestore.current = !target && memory?.restore && memory.restore !== EPISODE_RESTORE ? memory.restore : undefined;
    const play = playRef.current && !playRef.current.disabled ? playRef.current : null;
    const fallback = rootRef.current?.querySelector<HTMLElement>('.movie-page__actions button:not(:disabled)') ?? null;
    const el = target ?? play ?? fallback;
    el?.focus({ preventScroll: true });
    autoFocused.current = target ? null : el;
    if (target && main) reveal(main, target);
  }, [item.id, episodes.length > 0, waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  // The episode row to land on is rendered once its season shows (and its row is within the window).
  useLayoutEffect(() => {
    if (!restoreEpisode) return;
    const row = rootRef.current?.querySelector<HTMLElement>(`${restoreSelector(`ep:${restoreEpisode.id}`)} .series-ep`);
    if (!row) return;
    setRestoreEpisode(null);
    const main = mainEl();
    if (main) main.scrollTop = restoreEpisode.scrollTop;
    row.focus({ preventScroll: true });
    if (main) reveal(main, row);
  });
  // A suggestion renders a frame later.
  useEffect(() => {
    const want = pendingRestore.current;
    if (!ready || !want) return;
    const target = findRestoreTarget(rootRef.current, want);
    if (!target) return;
    pendingRestore.current = undefined;
    const main = mainEl();
    if (main) main.scrollTop = recallFocus(detailContext(item.id))?.scrollTop ?? main.scrollTop;
    target.focus({ preventScroll: true });
    if (main) reveal(main, target);
  }, [ready, similar, item.id]);
  // Continue could not be used until the episodes arrived: it takes focus then, if the viewer has not moved.
  useEffect(() => {
    const play = playRef.current;
    if (!canPlay || !play || !autoFocused.current || document.activeElement !== autoFocused.current || autoFocused.current === play) return;
    autoFocused.current = play;
    play.focus({ preventScroll: true });
  }, [canPlay]);

  const remember = (restore: string) => rememberFocus(detailContext(item.id), { scrollTop: mainEl()?.scrollTop ?? 0, restore });
  const openSimilar = (s: MediaItem) => { remember(restoreSelector(`similar:${s.id}`)); onOpen(s); };
  const playEpisode = (e: Episode, from: 'button' | 'row') => {
    if (!e.url) return;
    remember(from === 'row' ? EPISODE_RESTORE : '[data-md-play]');
    seriesMemory.set(item.id, from === 'row' ? { season: e.season, episodeId: e.id, at: Date.now() } : { season: picked, at: Date.now() });
    navigate(`/player/episode/${encodeURIComponent(e.id)}`);
  };
  // Stable for the memoised episode rows.
  const playEpisodeRef = useRef(playEpisode);
  playEpisodeRef.current = playEpisode;
  const playRow = useCallback((e: Episode) => playEpisodeRef.current(e, 'row'), []);
  const playNext = () => { if (next.kind !== 'none') playEpisode(next.episode, 'button'); };
  const fromStart = () => { if (!first) return; library.removeFromContinue(first.id); playEpisode(first, 'button'); };
  const pickSeason = (s: number) => {
    if (s === season && picked === s) return;
    setPicked(s);
    seriesMemory.set(item.id, { ...seriesMemory.get(item.id), season: s });
  };

  const code = (e: Episode) => t('series.code', { s: e.season, e: e.episode });
  const progress = next.kind === 'resume' ? next.progress : undefined;
  const nextText = next.kind === 'resume' ? `${t('series.nextContinue', { code: code(next.episode) })} · ${t('vod.timeLeft', { time: runtime(Math.max(60, next.progress.duration - next.progress.position), t) })}`
    : next.kind === 'continue' ? [t('series.nextContinue', { code: code(next.episode) }), ownEpisodeTitle(next.episode)].filter(Boolean).join(' · ')
      : next.kind === 'start' ? [t('series.nextStart', { code: code(next.episode) }), ownEpisodeTitle(next.episode)].filter(Boolean).join(' · ')
        : next.kind === 'again' ? t('series.nextAgain', { code: code(next.episode) }) : '';
  const primaryLabel = next.kind === 'resume' || next.kind === 'continue' ? t('series.continue') : next.kind === 'again' ? t('vod.watchAgain') : t('vod.play');
  const primaryName = next.kind === 'none' ? primaryLabel : `${primaryLabel} · ${code(next.episode)}`;

  return (
    // data-nav-snap: on TV the top edge of the screen stops between the page's blocks, never across one (remote).
    <article ref={rootRef} className={`movie-page series-page${m.backdrop ? ' has-backdrop' : ''}`} aria-labelledby="series-page-title" data-nav-snap=""
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <MediaArt item={item} poster={m.poster} backdrop={m.backdrop} />
      <div className="movie-page__scrim" aria-hidden="true" />
      <div className="movie-page__top" data-nav-snap="">
        {!remoteLikely() && (
          <button type="button" className="movie-page__back" onClick={onClose} aria-label={t('detail.back')}><Icon name="back" size={20} /></button>
        )}
        <p className="movie-page__overline">{t('home.kindSeries')}{finished && <><span aria-hidden="true"> · </span>{t('series.finished')}</>}</p>
        <h1 id="series-page-title" className="movie-page__title">{item.title}</h1>
        {m.originalTitle && <p className="movie-page__original">{t('detail.originalTitle', { title: m.originalTitle })}</p>}
        {(meta.length > 0 || score || certificate) && (
          <p className="movie-page__meta">
            {certificate && <span className="movie-page__cert" aria-label={t('movies.certification', { value: certificate })}>{certificate}</span>}
            {meta.map((x) => <span key={x} className="movie-page__fact">{x}</span>)}
            {score && <span className="movie-page__fact movie-page__score">{score}</span>}
          </p>
        )}
        {m.synopsis ? <p ref={teaserRef} className="series-page__teaser">{m.synopsis}</p>
          : info.status === 'loading' ? <div className="series-page__teaser-lines" aria-hidden="true"><Skeleton height={12} /><Skeleton height={12} width="76%" /></div> : null}
        {nextText ? (
          <div className="movie-page__progress series-page__next">
            {progress && <ProgressBar value={progressRatio(progress)} label={t('vod.progress')} />}
            <span>{nextText}</span>
          </div>
        ) : waiting ? <div className="series-page__next" aria-hidden="true"><Skeleton height={14} width={220} /></div> : null}
        {item.versions && <VersionPicker versions={item.versions} active={active} onPick={(x) => chooseVersion(item, x)} />}
        <div className="movie-page__actions" data-nav-scroll-top="">
          {(canPlay || waiting) && (
            <Button ref={playRef} size="lg" icon="play" data-md-play="" data-nav-primary="" disabled={!canPlay} onClick={playNext} className="movie-page__play" aria-label={primaryName}>{primaryLabel}</Button>
          )}
          {first && (next.kind === 'resume' || next.kind === 'continue') && (
            <Button size="lg" variant="secondary" icon="rewind" onClick={fromStart} disabled={!first.url} aria-label={t('series.fromStartOf', { code: code(first) })}>{t('movies.playFromStart')}</Button>
          )}
          {m.trailer && <Button size="lg" variant="secondary" icon="trailer" data-md-trailer="" onClick={() => setTrailer(true)}>{t('movies.trailer')}</Button>}
          <Button size="lg" variant="secondary" icon={fav ? 'check' : 'star'} aria-pressed={fav} aria-label={t('vod.favourite')} onClick={() => toggleFavouriteTitle(item)}>
            {fav ? t('detail.inFavourites') : t('vod.favourite')}
          </Button>
          <Button size="lg" variant="secondary" icon={inList ? 'check' : 'listAdd'} aria-label={t('movies.addToList')} data-md-lists="" onClick={() => onAddToList(item)}>
            {inList ? t('movies.inLists') : t('movies.addToList')}
          </Button>
          {episodes.length > 0 && (
            <Button size="lg" variant="secondary" icon="check" aria-pressed={finished} className="movie-page__watched" data-series-watched=""
              onClick={() => library.markWatched(episodes.map((e) => e.id), !finished)}>
              {finished ? t('series.markSeriesUnwatched') : t('series.markSeriesWatched')}
            </Button>
          )}
        </div>
      </div>

      <SeasonEpisodes item={item} seriesArt={m.backdrop ?? m.poster} episodes={episodes} seasons={seasons} season={season} loaded={loaded}
        upNext={next.kind === 'none' ? undefined : next.episode.id} lib={lib} restoreTo={restoreEpisode?.id}
        onPickSeason={pickSeason} onPlay={playRow} onOptions={setOptions} onRetry={() => { loaded.retry(); if (info.status === 'error') info.retry(); }} />

      <div className="series-page__more">
        <DetailsInfo item={v} m={m} info={info} people={people} synopsis={clamped || (!m.synopsis && info.status !== 'loading')}
          notice={loaded.status !== 'error' && loaded.status !== 'invalid'} />
      </div>
      <PhotosSection item={item} photos={photos} />
      <SimilarSection item={item} similar={similar} onOpen={openSimilar} onSeeAll={onSeeAll} />

      <EpisodeOptionsSheet episode={options} episodes={episodes} lib={lib} onClose={() => setOptions(null)} onPlay={playRow} onKeepSeason={pickSeason} />
      {trailer && m.trailer && <TrailerOverlay videoId={m.trailer} title={item.title} onClose={() => setTrailer(false)} />}
    </article>
  );
}
