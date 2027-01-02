import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { formatClock, type MediaItem } from '@nexus/core';
import { Button, Icon, ProgressBar } from '@nexus/ui';
import { library, progressRatio, useLibrary } from '../../state/library';
import { useMediaLists } from '../../state/mediaLists';
import { reveal, remoteLikely } from '../../layout/remoteNavigation';
import { useT } from '../../i18n';
import { merged, useDetails } from '../MediaDetail';
import { useCastPeople } from '../CastRow';
import { runtime, shownRating } from '../vodModel';
import { inAnyList, isFavouriteTitle, markTitleWatched, titleWatched, toggleFavouriteTitle, versionDetails } from '../titleVersions';
import { VersionPicker, chooseVersion, useActiveVersion } from './VersionPicker';
import { similarMovies } from './moviesModel';
import { TrailerOverlay } from './MovieOverlays';
import { DetailsInfo, MediaArt, PhotosSection, SimilarSection, useAfterPaint, usePhotos } from './detailParts';
import { detailContext, findRestoreTarget, recallFocus, rememberFocus, restoreSelector } from './moviesView';
import { usePrewarm } from '../../native/prewarm';

const mainEl = () => document.getElementById('main');

/**
 * A movie's page (Module 3, full page in the shell, not a sheet): the provider's backdrop full-bleed under a left
 * and bottom gradient (or the poster as key art, or the initials), the title, original title, certificate,
 * genres · year · duration · ★ rating · quality, Play / Resume (with progress and time left), Watch from the start,
 * Trailer, Favourite, Add to list, Mark as watched; then the synopsis with the director, the top cast with photos,
 * the provider's extra photos and "You might also like". Only what the catalogue and the provider's details
 * really have is shown. Remote: Play has focus on open; Down goes actions → cast → photos → suggestions.
 *
 * A title the provider lists in several language versions ("Filme (Dublado)", "Filme (Legendado)"…) shows "Versão"
 * above the actions: Play / Resume, Watch from the start and the trailer follow the version chosen (remembered per
 * title and profile; see titleVersions `activeVersion` for the one used before any choice). Favourite, lists and
 * watched belong to the title (every version); a resume point is the version's own (the player records that file).
 */
export function MovieDetailsPage({ item, catalogue, onClose, onOpen, onSeeAll, onAddToList }: {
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
  // The version Play uses (a title without versions plays itself), its details and the best-populated version's.
  const active = useActiveVersion(item);
  const v = active?.item ?? item;
  usePrewarm(v.url ? v : undefined);
  const info = useDetails(v);
  const same = v.id === item.id;
  const titleInfo = useDetails(item, !same);
  const details = useMemo(() => versionDetails(info.details, same ? info.details : titleInfo.details), [info.details, titleInfo.details, same]);
  const m = merged(v === item ? item : { ...item, durationSec: v.durationSec || item.durationSec }, details);
  const rootRef = useRef<HTMLElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [trailer, setTrailer] = useState(false);
  const ready = useAfterPaint(item.id);

  const p = lib.progress[v.id];
  const watched = titleWatched(item, lib);
  const finished = watched && !p;
  const fav = isFavouriteTitle(item, lib.favoriteMedia);
  const inList = inAnyList(item, lists);
  const score = m.rating?.startsWith('★') ? shownRating(m.rating) : undefined;
  const certificate = m.certification ?? (m.rating && !score ? m.rating : undefined);
  const length = runtime(m.durationSec, t);
  const meta = [m.genres.slice(0, 3).join(', '), m.year > 0 ? String(m.year) : '', length].filter(Boolean);
  const photos = usePhotos(m);
  const people = useCastPeople(m.director, m.cast, item.title, m.year || undefined, false);
  const similar = useMemo(() => (ready ? similarMovies(item, catalogue, { watched: lib.watched }) : []), [ready, item, catalogue, lib.watched]);

  // Opening: the top of the page with Play focused; Back from the player (or another title) restores the place.
  const restoredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    const main = mainEl();
    const memory = navType === 'POP' ? recallFocus(detailContext(item.id)) : undefined;
    if (main) main.scrollTop = memory?.scrollTop ?? 0;
    const target = findRestoreTarget(rootRef.current, memory?.restore);
    (target ?? playRef.current)?.focus({ preventScroll: true });
    restoredFor.current = target || !memory?.restore ? item.id : null; // a suggestion renders a frame later
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || restoredFor.current === item.id) return;
    restoredFor.current = item.id;
    const memory = recallFocus(detailContext(item.id));
    const main = mainEl();
    const target = findRestoreTarget(rootRef.current, memory?.restore);
    if (!target || !main) return;
    main.scrollTop = memory!.scrollTop;
    target.focus({ preventScroll: true });
    reveal(main, target);
  }, [ready, similar, item.id]);

  const remember = (restore: string) => rememberFocus(detailContext(item.id), { scrollTop: mainEl()?.scrollTop ?? 0, restore });
  const openSimilar = (s: MediaItem) => { remember(restoreSelector(`similar:${s.id}`)); onOpen(s); };
  const play = () => { remember('[data-md-play]'); navigate(`/player/movie/${encodeURIComponent(v.id)}`); };
  const fromStart = () => { library.removeFromContinue(v.id); play(); };
  const primaryLabel = p ? t('vod.resumeAt', { time: formatClock(p.position) }) : finished ? t('vod.watchAgain') : t('vod.play');

  return (
    // data-nav-snap: on TV the top edge of the screen stops between the page's blocks, never across one (remote).
    <article ref={rootRef} className={`movie-page${m.backdrop ? ' has-backdrop' : ''}`} aria-labelledby="movie-page-title" data-nav-snap=""
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <MediaArt item={item} poster={m.poster} backdrop={m.backdrop} />
      <div className="movie-page__scrim" aria-hidden="true" />
      <div className="movie-page__top" data-nav-snap="">
        {!remoteLikely() && (
          <button type="button" className="movie-page__back" onClick={onClose} aria-label={t('detail.back')}><Icon name="back" size={20} /></button>
        )}
        <p className="movie-page__overline">{t('home.kindMovie')}{finished && <><span aria-hidden="true"> · </span>{t('movies.finished')}</>}</p>
        <h1 id="movie-page-title" className="movie-page__title">{item.title}</h1>
        {m.originalTitle && <p className="movie-page__original">{t('detail.originalTitle', { title: m.originalTitle })}</p>}
        {(meta.length > 0 || score || certificate || m.quality) && (
          <p className="movie-page__meta">
            {certificate && <span className="movie-page__cert" aria-label={t('movies.certification', { value: certificate })}>{certificate}</span>}
            {meta.map((x) => <span key={x} className="movie-page__fact">{x}</span>)}
            {score && <span className="movie-page__fact movie-page__score">{score}</span>}
            {m.quality && <span className="movie-page__quality">{m.quality}</span>}
          </p>
        )}
        {p && (
          <div className="movie-page__progress">
            <ProgressBar value={progressRatio(p)} label={t('vod.progress')} />
            <span>{t('vod.timeLeft', { time: runtime(Math.max(60, p.duration - p.position), t) })}</span>
          </div>
        )}
        {item.versions && <VersionPicker versions={item.versions} active={active} onPick={(x) => chooseVersion(item, x)} />}
        <div className="movie-page__actions" data-nav-scroll-top="">
          <Button ref={playRef} size="lg" icon="play" data-md-play="" data-nav-primary="" disabled={!v.url} onClick={play} className="movie-page__play">{primaryLabel}</Button>
          {p && <Button size="lg" variant="secondary" icon="rewind" onClick={fromStart}>{t('movies.playFromStart')}</Button>}
          {m.trailer && <Button size="lg" variant="secondary" icon="trailer" data-md-trailer="" onClick={() => setTrailer(true)}>{t('movies.trailer')}</Button>}
          <Button size="lg" variant="secondary" icon={fav ? 'check' : 'star'} aria-pressed={fav} aria-label={t('vod.favourite')} onClick={() => toggleFavouriteTitle(item)}>
            {fav ? t('detail.inFavourites') : t('vod.favourite')}
          </Button>
          <Button size="lg" variant="secondary" icon={inList ? 'check' : 'listAdd'} aria-label={t('movies.addToList')} data-md-lists="" onClick={() => onAddToList(item)}>
            {inList ? t('movies.inLists') : t('movies.addToList')}
          </Button>
          <Button size="lg" variant="secondary" icon="check" aria-pressed={watched} className="movie-page__watched"
            onClick={() => markTitleWatched(item, !watched)}>
            {watched ? t('vod.markUnwatched') : t('vod.markWatched')}
          </Button>
        </div>
        {!v.url && <p className="movie-page__note" role="note">{t('vod.noStream')}</p>}

        <DetailsInfo item={v} m={m} info={info} people={people} />
      </div>

      <PhotosSection item={item} photos={photos} />
      <SimilarSection item={item} similar={similar} onOpen={openSimilar} onSeeAll={onSeeAll} />

      {trailer && m.trailer && <TrailerOverlay videoId={m.trailer} title={item.title} onClose={() => setTrailer(false)} />}
    </article>
  );
}
