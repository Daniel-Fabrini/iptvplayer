import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { formatClock, type CastPerson, type MediaItem } from '@nexus/core';
import { Artwork, Button, Icon, ProgressBar, Rail, SectionHeader, Skeleton, sizedArtwork } from '@nexus/ui';
import { library, progressRatio, useLibrary } from '../../state/library';
import { useMediaLists } from '../../state/mediaLists';
import { useSources } from '../../sources/useSources';
import { accountView, errorFault, faultMessage } from '../../sources/text';
import { reveal, remoteLikely } from '../../layout/remoteNavigation';
import { formatDate, useT } from '../../i18n';
import { merged, useDetails } from '../MediaDetail';
import { useCastPeople, CastPhoto } from '../CastRow';
import { FadeImage } from '../home/HomeHero';
import { runtime } from '../vodModel';
import { similarMovies } from './moviesModel';
import { MovieCard } from './MovieCard';
import { PhotoViewer, TrailerOverlay } from './MovieOverlays';
import { detailContext, findRestoreTarget, recallFocus, rememberFocus, restoreSelector } from './moviesView';

const ACCOUNT_FAULTS = new Set(['expired', 'provider-refused', 'login']);
const mainEl = () => document.getElementById('main');

/** One frame after the page is painted: the "You might also like" pass over the catalogue never delays the opening. */
function useAfterPaint(key: string): boolean {
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => { const id = setTimeout(() => setReady(key), 32); return () => clearTimeout(id); }, [key]);
  return ready === key;
}

/**
 * A movie's page (Module 3, full page in the shell, not a sheet): the provider's backdrop full-bleed under a left
 * and bottom gradient (or the poster as key art, or the initials), the title, original title, certificate,
 * genres · year · duration · ★ rating · quality, Play / Resume (with progress and time left), Watch from the start,
 * Trailer, Favourite, Add to list, Mark as watched; then the synopsis with the director, the top cast with photos,
 * the provider's extra photos and "You might also like". Only what the catalogue and the provider's details
 * really have is shown. Remote: Play has focus on open; Down goes actions → cast → photos → suggestions.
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
  const { sources } = useSources();
  const info = useDetails(item);
  const m = merged(item, info.details);
  const rootRef = useRef<HTMLElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [trailer, setTrailer] = useState(false);
  const [photo, setPhoto] = useState<number | null>(null);
  const ready = useAfterPaint(item.id);

  const p = lib.progress[item.id];
  const finished = !!lib.watched[item.id] && !p;
  const fav = lib.favoriteMedia.includes(item.id);
  const inList = lists.some((l) => l.items.includes(item.id));
  const score = m.rating?.startsWith('★') ? m.rating : undefined;
  const certificate = m.certification ?? (m.rating && !score ? m.rating : undefined);
  const length = runtime(m.durationSec, t);
  const meta = [m.genres.slice(0, 3).join(', '), m.year > 0 ? String(m.year) : '', length].filter(Boolean);
  const photos = useMemo(() => m.backdrops.filter((b) => b !== m.backdrop), [m.backdrops, m.backdrop]);
  const people = useCastPeople(m.director, m.cast, item.title, m.year || undefined, false);
  const director = people.find((x) => x.role === 'director');
  const cast = people.filter((x) => x.role === 'cast').slice(0, 6);
  const similar = useMemo(() => (ready ? similarMovies(item, catalogue, { watched: lib.watched }) : []), [ready, item, catalogue, lib.watched]);
  const source = item.sourceId ? sources?.find((s) => s.id === item.sourceId) : undefined;
  const accountExpired = !!source && accountView(source)?.state === 'expired';
  const accountProblem = info.status === 'error' && info.error !== undefined && ACCOUNT_FAULTS.has(errorFault(info.error));
  const loading = info.status === 'loading';
  // The block holds no control of its own then (an error notice brings Retry: the remote must reach it).
  const infoStop = cast.length > 0 && info.status !== 'error' && !accountExpired;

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
  const play = () => { remember('[data-md-play]'); navigate(`/player/movie/${encodeURIComponent(item.id)}`); };
  const fromStart = () => { library.removeFromContinue(item.id); play(); };
  const primaryLabel = p ? t('vod.resumeAt', { time: formatClock(p.position) }) : finished ? t('vod.watchAgain') : t('vod.play');

  return (
    <article ref={rootRef} className={`movie-page${m.backdrop ? ' has-backdrop' : ''}`} aria-labelledby="movie-page-title"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) { e.preventDefault(); onClose(); } }}>
      <MovieArt item={item} poster={m.poster} backdrop={m.backdrop} />
      <div className="movie-page__scrim" aria-hidden="true" />
      <div className="movie-page__top">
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
        <div className="movie-page__actions" data-nav-scroll-top="">
          <Button ref={playRef} size="lg" icon="play" data-md-play="" data-nav-primary="" disabled={!item.url} onClick={play} className="movie-page__play">{primaryLabel}</Button>
          {p && <Button size="lg" variant="secondary" icon="rewind" onClick={fromStart}>{t('movies.playFromStart')}</Button>}
          {m.trailer && <Button size="lg" variant="secondary" icon="trailer" data-md-trailer="" onClick={() => setTrailer(true)}>{t('movies.trailer')}</Button>}
          <Button size="lg" variant="secondary" icon={fav ? 'check' : 'star'} aria-pressed={fav} aria-label={t('vod.favourite')} onClick={() => library.toggleFavoriteMedia(item.id)}>
            {fav ? t('detail.inFavourites') : t('vod.favourite')}
          </Button>
          <Button size="lg" variant="secondary" icon={inList ? 'check' : 'listAdd'} aria-label={t('movies.addToList')} data-md-lists="" onClick={() => onAddToList(item)}>
            {inList ? t('movies.inLists') : t('movies.addToList')}
          </Button>
          <Button size="lg" variant="secondary" icon="check" aria-pressed={!!lib.watched[item.id]} className="movie-page__watched"
            onClick={() => library.markWatched(item.id, !lib.watched[item.id])}>
            {lib.watched[item.id] ? t('vod.markUnwatched') : t('vod.markWatched')}
          </Button>
        </div>
        {!item.url && <p className="movie-page__note" role="note">{t('vod.noStream')}</p>}

        {/* With a cast, the block is one focus stop: Down from the actions brings the synopsis and the cast into view. */}
        <div className={`movie-page__info${cast.length ? '' : ' is-single'}`} tabIndex={infoStop ? 0 : undefined} data-nav-section=""
          role={infoStop ? 'group' : undefined} aria-label={infoStop ? `${t('movies.synopsis')} · ${t('movies.topCast')}` : undefined}>
          <section className="movie-page__about" aria-label={t('movies.synopsis')}>
            <h2 className="movie-page__label">{t('movies.synopsis')}</h2>
            {m.synopsis ? <p className="movie-page__synopsis">{m.synopsis}</p>
              : loading ? <div className="movie-page__lines" role="status" aria-label={t('detail.loading')}><Skeleton height={12} /><Skeleton height={12} /><Skeleton height={12} width="70%" /></div>
                : info.status !== 'error' ? <p className="movie-page__note">{t('detail.noSynopsis')}</p> : null}
            {(info.status === 'error' || accountExpired) && (
              <div className="movie-page__alert" role="alert">
                <Icon name="alert" size={18} />
                <p>{accountProblem ? faultMessage(info.error, t) : accountExpired ? (source?.account?.expiresAt ? t('fault.expiredOn', { date: formatDate(source.account.expiresAt) }) : t('fault.expired')) : t('movies.detailsError')}</p>
                <div className="movie-page__alert-actions">
                  {info.status === 'error' && <Button variant="secondary" icon="refresh" onClick={info.retry}>{t('common.retry')}</Button>}
                  {(accountProblem || accountExpired) && <Button variant="ghost" icon="server" onClick={() => navigate(source ? `/sources/${encodeURIComponent(source.id)}` : '/sources')}>{t('loadError.manage')}</Button>}
                </div>
              </div>
            )}
            {director && <Person person={director} role={t('movies.director')} className="movie-page__director" />}
            {!item.sourceId && item.credits && <p className="movie-page__note">{t('vod.demoStream', { credits: item.credits })}</p>}
          </section>
          {cast.length > 0 ? (
            <section className="movie-page__cast" aria-label={t('movies.topCast')}>
              <h2 className="movie-page__label">{t('movies.topCast')}</h2>
              <ul>{cast.map((x) => <li key={x.name}><Person person={x} /></li>)}</ul>
            </section>
          ) : loading && !m.cast ? (
            <div className="movie-page__cast is-loading" aria-hidden="true">
              <Skeleton height={12} width="40%" />
              {[0, 1, 2].map((i) => <div key={i} className="movie-page__person"><Skeleton className="movie-page__person-photo" radius={999} /><Skeleton height={12} width="60%" /></div>)}
            </div>
          ) : null}
        </div>
      </div>

      {photos.length > 0 && (
        <section className="movie-page__section movie-page__photos vod-rail" data-nav-section="" aria-label={t('movies.photos')}>
          <SectionHeader title={t('movies.photos')} />
          <Rail label={t('movies.photos')}>
            {photos.map((src, i) => (
              <div role="listitem" key={src}>
                <button type="button" className="movie-photo" data-restore-key={`photo:${i}`} aria-label={t('movies.photoOf', { n: i + 1, total: photos.length })} onClick={() => setPhoto(i)}>
                  <Artwork seed={`${item.id}:photo:${i}`} title={item.title} image={src} shape="landscape" showTitle={false} monogram className="movie-photo__art" />
                </button>
              </div>
            ))}
          </Rail>
        </section>
      )}

      {similar.length > 0 && (
        <section className="movie-page__section vod-rail movies-rail" data-nav-section="" aria-label={t('movies.youMightLike')}>
          <SectionHeader title={t('movies.youMightLike')} action={item.genres[0] ? <Button variant="ghost" onClick={() => onSeeAll(item.genres[0]!)}>{t('home.seeAll')}</Button> : undefined} />
          <Rail label={t('movies.youMightLike')}>
            {similar.map((s) => (
              <MovieCard key={s.id} item={s} restoreKey={`similar:${s.id}`} onOpen={openSimilar} />
            ))}
          </Rail>
        </section>
      )}

      {trailer && m.trailer && <TrailerOverlay videoId={m.trailer} title={item.title} onClose={() => setTrailer(false)} />}
      {photo !== null && <PhotoViewer photos={photos} start={photo} title={item.title} seed={item.id} onClose={() => setPhoto(null)} />}
    </article>
  );
}

/** A person: round photo (or initials) and the name exactly as the provider wrote it; an optional role line. */
function Person({ person, role, className = '' }: { person: CastPerson; role?: string; className?: string }) {
  return (
    <div className={`movie-page__person ${className}`}>
      <CastPhoto person={person} className="cast-card__photo movie-page__person-photo" />
      <span className="movie-page__person-text">
        <span className="movie-page__person-name">{person.name}</span>
        {role && <span className="movie-page__person-role">{role}</span>}
      </span>
    </div>
  );
}

/**
 * The page's artwork: the backdrop full-bleed when the provider has one; otherwise the poster whole as key art over
 * a dim enlargement of itself; neither: the Carbon placeholder with the title's initials. The backdrop fades in.
 */
function MovieArt({ item, poster, backdrop }: { item: MediaItem; poster?: string; backdrop?: string }) {
  const sizedPoster = sizedArtwork(poster, 'poster');
  const back = sizedArtwork(backdrop, 'hero');
  return (
    <div className="movie-page__art" aria-hidden="true">
      {sizedPoster && <FadeImage src={sizedPoster} className="movie-page__ambient" />}
      <div className="movie-page__keyart">
        <Artwork seed={item.id} title={item.title} image={poster} showTitle={false} monogram />
      </div>
      {back && <FadeImage key={back} src={back} className="movie-page__backdrop" />}
    </div>
  );
}
