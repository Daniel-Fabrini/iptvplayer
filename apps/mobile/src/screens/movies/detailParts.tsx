import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CastPerson, MediaItem } from '@nexus/core';
import { Artwork, Button, Icon, Rail, SectionHeader, Skeleton, sizedArtwork } from '@nexus/ui';
import { useSources } from '../../sources/useSources';
import { accountView, errorFault, faultMessage } from '../../sources/text';
import { formatDate, useT } from '../../i18n';
import type { DetailsState, merged } from '../MediaDetail';
import { CastPhoto } from '../CastRow';
import { FadeImage } from '../home/HomeHero';
import { MovieCard } from './MovieCard';
import { PhotoViewer } from './MovieOverlays';

/**
 * The parts the Movies and Series details pages share (Modules 3–4): the artwork, the synopsis + director + cast
 * block with the provider / account notice, the provider's extra photos (with the viewer) and "You might also
 * like". Same markup and classes on both pages.
 */

const ACCOUNT_FAULTS = new Set(['expired', 'provider-refused', 'login']);
type Merged = ReturnType<typeof merged>;

/** One frame after the page is painted: passes over the catalogue (suggestions) never delay the opening. */
export function useAfterPaint(key: string): boolean {
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => { const id = setTimeout(() => setReady(key), 32); return () => clearTimeout(id); }, [key]);
  return ready === key;
}

/** The source of a title and whether its provider account is expired / refused (the notice names it). */
export function useAccount(item: MediaItem, info: DetailsState) {
  const { sources } = useSources();
  const source = item.sourceId ? sources?.find((s) => s.id === item.sourceId) : undefined;
  const accountExpired = !!source && accountView(source)?.state === 'expired';
  const accountProblem = info.status === 'error' && info.error !== undefined && ACCOUNT_FAULTS.has(errorFault(info.error));
  return { source, accountExpired, accountProblem };
}

/** A person: round photo (or initials) and the name exactly as the provider wrote it; an optional role line. */
export function Person({ person, role, className = '' }: { person: CastPerson; role?: string; className?: string }) {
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
 * The synopsis with the director (and the provider / account notice, the demo stream credit) beside the top cast.
 * With a cast the block is one focus stop: Down from the actions brings the synopsis and the cast into view.
 * `synopsis={false}` leaves the synopsis out (the Series page already shows it whole above); the block is then
 * only drawn when it still has something (the director, a notice, the cast).
 */
export function DetailsInfo({ item, m, info, people, synopsis = true, notice = true, className = '' }: {
  item: MediaItem; m: Merged; info: DetailsState & { retry: () => void }; people: readonly CastPerson[];
  /** False when another notice on the page already covers the failure (Series: the episodes' own). */
  synopsis?: boolean; notice?: boolean; className?: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { source, accountExpired, accountProblem } = useAccount(item, info);
  const director = people.find((x) => x.role === 'director');
  const cast = people.filter((x) => x.role === 'cast').slice(0, 6);
  const loading = info.status === 'loading';
  const alert = notice && (info.status === 'error' || accountExpired);
  const demoNote = !item.sourceId && !!item.credits;
  const about = synopsis || alert || !!director || demoNote;
  const castLoading = loading && !m.cast;
  if (!about && !cast.length && !castLoading) return null;
  // The block holds no control of its own then (an error notice brings Retry: the remote must reach it).
  const infoStop = cast.length > 0 && !alert;
  const label = synopsis ? `${t('movies.synopsis')} · ${t('movies.topCast')}` : t('movies.topCast');
  return (
    <div className={`movie-page__info${cast.length && about ? '' : ' is-single'}${className ? ` ${className}` : ''}`} tabIndex={infoStop ? 0 : undefined} data-nav-section=""
      role={infoStop ? 'group' : undefined} aria-label={infoStop ? label : undefined}>
      {about && (
        <section className="movie-page__about" aria-label={synopsis ? t('movies.synopsis') : undefined}>
          {synopsis && <h2 className="movie-page__label">{t('movies.synopsis')}</h2>}
          {!synopsis ? null : m.synopsis ? <p className="movie-page__synopsis">{m.synopsis}</p>
            : loading ? <div className="movie-page__lines" role="status" aria-label={t('detail.loading')}><Skeleton height={12} /><Skeleton height={12} /><Skeleton height={12} width="70%" /></div>
              : info.status !== 'error' ? <p className="movie-page__note">{t('detail.noSynopsis')}</p> : null}
          {alert && (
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
          {demoNote && <p className="movie-page__note">{t('vod.demoStream', { credits: item.credits! })}</p>}
        </section>
      )}
      {cast.length > 0 ? (
        <section className="movie-page__cast" aria-label={t('movies.topCast')}>
          <h2 className="movie-page__label">{t('movies.topCast')}</h2>
          <ul>{cast.map((x) => <li key={x.name}><Person person={x} /></li>)}</ul>
        </section>
      ) : castLoading ? (
        <div className="movie-page__cast is-loading" aria-hidden="true">
          <Skeleton height={12} width="40%" />
          {[0, 1, 2].map((i) => <div key={i} className="movie-page__person"><Skeleton className="movie-page__person-photo" radius={999} /><Skeleton height={12} width="60%" /></div>)}
        </div>
      ) : null}
    </div>
  );
}

/** The provider's extra photos (never the backdrop behind the page); OK opens the full-screen viewer. */
export function PhotosSection({ item, photos }: { item: MediaItem; photos: readonly string[] }) {
  const t = useT();
  const [photo, setPhoto] = useState<number | null>(null);
  if (!photos.length) return null;
  return (
    <>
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
      {photo !== null && <PhotoViewer photos={photos} start={photo} title={item.title} seed={item.id} onClose={() => setPhoto(null)} />}
    </>
  );
}

/** "You might also like" (titles sharing genres); "See all" opens the first genre in the catalogue's grid. */
export function SimilarSection({ item, similar, onOpen, onSeeAll }: { item: MediaItem; similar: readonly MediaItem[]; onOpen: (m: MediaItem) => void; onSeeAll: (genre: string) => void }) {
  const t = useT();
  if (!similar.length) return null;
  return (
    <section className="movie-page__section vod-rail movies-rail" data-nav-section="" aria-label={t('movies.youMightLike')}>
      <SectionHeader title={t('movies.youMightLike')} action={item.genres[0] ? <Button variant="ghost" onClick={() => onSeeAll(item.genres[0]!)}>{t('home.seeAll')}</Button> : undefined} />
      <Rail label={t('movies.youMightLike')}>
        {similar.map((s) => (
          <MovieCard key={s.id} item={s} restoreKey={`similar:${s.id}`} onOpen={onOpen} />
        ))}
      </Rail>
    </section>
  );
}

/** Extra photos of a title: the provider's backdrops except the one behind the page. */
export const usePhotos = (m: Merged) => useMemo(() => m.backdrops.filter((b) => b !== m.backdrop), [m.backdrops, m.backdrop]);

/**
 * The page's artwork: the backdrop full-bleed when the provider has one; otherwise the poster whole as key art over
 * a dim enlargement of itself; neither: the Carbon placeholder with the title's initials. The backdrop fades in.
 */
export function MediaArt({ item, poster, backdrop }: { item: MediaItem; poster?: string; backdrop?: string }) {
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
