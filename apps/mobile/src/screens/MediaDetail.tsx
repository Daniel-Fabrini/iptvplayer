import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatClock, type Episode, type MediaDetails, type MediaItem } from '@nexus/core';
import { Artwork, Badge, Button, Icon, ProgressBar, Spinner } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { library, progressRatio, useLibrary } from '../state/library';
import { useT } from '../i18n';
import { episodeDescription, nextUp, ordered, runtime, seasonsOf } from './vodModel';

type DetailsState = { status: 'idle' | 'loading' | 'done' | 'error'; details: MediaDetails };

/**
 * Extra details from the provider (Xtream get_vod_info / get_series_info), fetched when the panel
 * opens and cached by the source manager. Titles without a source (demo) or from M3U lists have none.
 */
function useDetails(item: MediaItem): DetailsState & { retry: () => void } {
  const sources = useSourceManager();
  const can = typeof sources?.mediaDetails === 'function' && !!item.sourceId && /^xt(vod|series):/.test(item.id);
  const [state, setState] = useState<DetailsState>({ status: can ? 'loading' : 'idle', details: {} });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!can || !sources || !item.sourceId) return;
    let live = true;
    setState((s) => ({ ...s, status: 'loading' }));
    sources.mediaDetails(item.sourceId, item.id).then(
      (details) => { if (live) setState({ status: 'done', details }); },
      () => { if (live) setState((s) => ({ ...s, status: 'error' })); },
    );
    return () => { live = false; };
  }, [can, sources, item.sourceId, item.id, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** What the catalogue has, completed (never replaced by guesses) with what the provider's details add. */
function merged(item: MediaItem, d: MediaDetails) {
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
  };
}

/** Poster (whole, not cropped), title, facts, synopsis and credits shared by movie and series details. */
function DetailHead({ item, info, children }: { item: MediaItem; info: DetailsState & { retry: () => void }; children: React.ReactNode }) {
  const t = useT();
  const m = merged(item, info.details);
  const seasons = item.kind === 'series' ? seasonsOf(item.episodes).length : 0;
  const facts = [
    m.year > 0 ? String(m.year) : '',
    m.genres.slice(0, 3).join(', '),
    item.kind === 'movie' ? runtime(m.durationSec, t) : seasons ? t('vod.seasons', { count: seasons }) : '',
  ].filter(Boolean);
  return (
    <div className="vod-detail__head">
      {m.backdrop && <div className="vod-detail__backdrop" aria-hidden="true" style={{ backgroundImage: `url("${m.backdrop.replace(/"/g, '%22')}")` }} />}
      <div className="vod-detail__poster-wrap">
        <Artwork seed={item.id} title={item.title} image={m.poster} showTitle={false} monogram className="vod-detail__poster" />
      </div>
      <div className="vod-detail__info">
        <h3 className="vod-detail__title">{item.title}</h3>
        {m.originalTitle && <p className="vod-detail__original">{t('detail.originalTitle', { title: m.originalTitle })}</p>}
        {(facts.length > 0 || m.rating || m.quality) && (
          <p className="vod-detail__facts">
            {facts.map((f) => <span key={f}>{f}</span>)}
            {m.rating && <span className="rating">{m.rating}</span>}
            {m.quality && <Badge tone="neutral">{m.quality}</Badge>}
          </p>
        )}
        {m.synopsis ? <p className="vod-detail__synopsis">{m.synopsis}</p>
          : info.status === 'loading' ? <p className="vod-detail__note" role="status"><Spinner size={16} /> {t('detail.loading')}</p>
            : info.status !== 'error' ? <p className="vod-detail__note">{t('detail.noSynopsis')}</p> : null}
        {info.status === 'error' && (
          <p className="vod-detail__note" role="status">{t('detail.infoError')} <button type="button" className="vod-detail__retry" onClick={info.retry}>{t('common.retryShort')}</button></p>
        )}
        {children}
        {m.director && <p className="detail__credits">{t('detail.director', { names: m.director })}</p>}
        {m.cast && <p className="detail__credits">{t('vod.cast', { names: m.cast })}</p>}
        {!item.sourceId && item.credits && <p className="detail__credits">{t('vod.demoStream', { credits: item.credits })}</p>}
      </div>
    </div>
  );
}

function FavouriteButton({ id }: { id: string }) {
  const t = useT();
  const lib = useLibrary();
  const on = lib.favoriteMedia.includes(id);
  return (
    <Button variant="secondary" icon={on ? 'check' : 'star'} aria-pressed={on} aria-label={t('vod.favourite')} onClick={() => library.toggleFavoriteMedia(id)}>
      {on ? t('detail.inFavourites') : t('vod.favourite')}
    </Button>
  );
}

export function MovieDetail({ item, onClose }: { item: MediaItem; onClose?: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const lib = useLibrary();
  const info = useDetails(item);
  const p = lib.progress[item.id];
  const watched = !!lib.watched[item.id];
  const play = () => navigate(`/player/movie/${encodeURIComponent(item.id)}`);
  return (
    <div className="vod-detail">
      <DetailHead item={item} info={info}>
        {p && (
          <div className="vod-detail__progress">
            <ProgressBar value={progressRatio(p)} label={t('vod.progress')} />
            <span className="nx-muted">{t('vod.timeLeft', { time: formatClock(Math.max(0, p.duration - p.position)) })}</span>
          </div>
        )}
        <div className="vod-detail__actions">
          <Button icon="play" size="lg" data-autofocus disabled={!item.url} onClick={play}>
            {p ? t('vod.resumeAt', { time: formatClock(p.position) }) : t('vod.play')}
          </Button>
          {p && (
            <Button variant="secondary" icon="rewind" onClick={() => { library.removeFromContinue(item.id); play(); }}>{t('vod.restart')}</Button>
          )}
          <FavouriteButton id={item.id} />
          <Button variant="secondary" icon="check" aria-pressed={watched} onClick={() => library.markWatched(item.id, !watched)}>
            {watched ? t('vod.markUnwatched') : t('vod.markWatched')}
          </Button>
          {onClose && <Button variant="ghost" icon="back" onClick={onClose}>{t('detail.back')}</Button>}
        </div>
        {!item.url && <p className="nx-muted" role="note">{t('vod.noStream')}</p>}
      </DetailHead>
    </div>
  );
}

type LoadState = 'idle' | 'loading' | 'error';

/** Xtream series arrive without episodes: they are fetched on first open (one API call), then cached encrypted. */
function useEpisodes(item: MediaItem): { state: LoadState; retry: () => void } {
  const sources = useSourceManager();
  const needs = item.kind === 'series' && !!item.sourceId && !item.episodes?.length;
  const [state, setState] = useState<LoadState>(needs && sources ? 'loading' : 'idle');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needs || !sources || !item.sourceId) { setState('idle'); return; }
    let live = true;
    setState('loading');
    sources.loadEpisodes(item.sourceId, item.id).then(() => { if (live) setState('idle'); }, () => { if (live) setState('error'); });
    return () => { live = false; };
  }, [needs, sources, item.sourceId, item.id, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

/** Season and episode last used per series (app session): Back from the player lands on the same episode. */
const seriesMemory = new Map<string, { season: number; episodeId?: string }>();
/** Forgets remembered seasons/episodes (tests). */
export function resetSeriesMemory() { seriesMemory.clear(); }

export function SeriesDetail({ item, onClose }: { item: MediaItem; onClose?: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const lib = useLibrary();
  const info = useDetails(item);
  const episodes = useMemo(() => ordered(item.episodes), [item.episodes]);
  const seasons = useMemo(() => seasonsOf(episodes), [episodes]);
  const loading = useEpisodes(item);
  const next = nextUp(item, lib);
  const remembered = seriesMemory.get(item.id);
  const [picked, setPicked] = useState<number | undefined>(remembered?.season);
  // Default season: the one "Continue" points to, so the episode it plays is on screen. Once the
  // viewer picks a season or ticks episodes, the view stays on that season.
  const season = picked !== undefined && seasons.includes(picked) ? picked : next.kind !== 'none' ? next.episode.season : seasons[0];
  const inSeason = episodes.filter((e) => e.season === season);
  const seasonWatched = inSeason.length > 0 && inSeason.every((e) => lib.watched[e.id]);
  const pick = (s: number) => { setPicked(s); seriesMemory.set(item.id, { season: s }); };
  const play = (e: Episode) => {
    seriesMemory.set(item.id, { season: e.season, episodeId: e.id });
    navigate(`/player/episode/${encodeURIComponent(e.id)}`);
  };
  // Coming back to this series: the episode played last takes focus (if it is in the shown season).
  const focusEpisode = remembered?.episodeId && inSeason.some((e) => e.id === remembered.episodeId) ? remembered.episodeId : undefined;

  const v = next.kind === 'none' ? undefined : { s: next.episode.season, e: next.episode.episode };
  const label = next.kind === 'resume' ? t('vod.resumeEpisode', { ...v!, time: formatClock(next.progress.position) })
    : next.kind === 'continue' ? t('vod.continue', v!)
      : next.kind === 'start' ? t('vod.playEpisode', v!)
        : next.kind === 'again' ? t('vod.watchAgain') : t('vod.play');

  return (
    <div className="vod-detail vod-detail--series">
      <DetailHead item={item} info={info}>
        <div className="vod-detail__actions">
          <Button icon="play" size="lg" data-autofocus={focusEpisode ? undefined : true} disabled={next.kind === 'none'} onClick={() => next.kind !== 'none' && play(next.episode)}>{label}</Button>
          <FavouriteButton id={item.id} />
          {onClose && <Button variant="ghost" icon="back" onClick={onClose}>{t('detail.back')}</Button>}
        </div>
      </DetailHead>

      {episodes.length > 0 && (
        <section className="episodes" aria-label={t('vod.season', { n: season ?? 1 })}>
          {seasons.length > 1 && (
            // A rail of tabs: Left/Right move between seasons (stopping at the ends), Up/Down leave.
            <div className="nx-rail season-tabs" data-nav-zone="rail" role="tablist" aria-label={t('detail.seasons')}>
              {seasons.map((s) => (
                <button type="button" role="tab" key={`${item.id}::s${s}`} aria-selected={s === season}
                  className={`season-tab${s === season ? ' is-active' : ''}`} onClick={() => pick(s)}>
                  {t('vod.season', { n: s })}
                </button>
              ))}
            </div>
          )}
          <div className="vod-season-bar">
            <span className="nx-muted">{seasons.length > 1 ? `${t('vod.season', { n: season ?? 1 })} · ` : ''}{t('vod.episodes', { count: inSeason.length })}</span>
            {inSeason.length > 0 && (
              <Button variant="ghost" icon="check" aria-pressed={seasonWatched}
                onClick={() => { pick(season!); library.markWatched(inSeason.map((e) => e.id), !seasonWatched); }}>
                {seasonWatched ? t('vod.markSeasonUnwatched') : t('vod.markSeasonWatched')}
              </Button>
            )}
          </div>
          {inSeason.length === 0 ? <p className="nx-muted">{t('detail.emptySeason')}</p> : (
            <ol className="episode-list">
              {inSeason.map((e) => {
                const p = lib.progress[e.id];
                const watched = !!lib.watched[e.id];
                const desc = episodeDescription(e);
                const dur = runtime(e.durationSec, t);
                const title = e.title || t('vod.episodeFallback', { n: e.episode });
                return (
                  // Keyed by series + episode: two series never share rows, state or seasons.
                  <li key={`${item.id}::${e.id}`} className={`vod-episode${watched ? ' is-watched' : ''}`}>
                    <button type="button" className="episode" onClick={() => play(e)} data-autofocus={focusEpisode === e.id ? true : undefined}
                      aria-label={[`${e.episode}. ${title}`, dur, watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}>
                      {e.thumbnail
                        ? <Artwork seed={e.id} title={title} image={e.thumbnail} shape="landscape" showTitle={false} className="episode__thumb" />
                        : <span className="episode__num">{e.episode}</span>}
                      <span className="episode__text">
                        <span className="episode__title">{e.thumbnail ? `${e.episode}. ${title}` : title}</span>
                        {dur && <span className="nx-muted">{dur}</span>}
                        {desc && <span className="vod-episode__desc">{desc}</span>}
                        {p && <ProgressBar value={progressRatio(p)} label={t('vod.progress')} />}
                      </span>
                      <Icon name="play" size={18} />
                    </button>
                    <button type="button" className={`vod-episode__tick${watched ? ' is-on' : ''}`} aria-pressed={watched}
                      aria-label={watched ? t('vod.markEpisodeUnwatched', { e: e.episode }) : t('vod.markEpisodeWatched', { e: e.episode })}
                      title={watched ? t('vod.markUnwatched') : t('vod.markWatched')}
                      onClick={() => { pick(season!); library.markWatched(e.id, !watched); }}>
                      <Icon name="check" size={18} />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}
      {loading.state === 'loading' && <p className="vod-loading" role="status"><Spinner size={18} /> {t('vod.loadingEpisodes')}</p>}
      {loading.state === 'error' && (
        <div className="stack-sm" role="alert">
          <p className="nx-muted">{t('vod.episodesError')}</p>
          <Button variant="secondary" icon="refresh" onClick={loading.retry}>{t('common.retry')}</Button>
        </div>
      )}
      {loading.state === 'idle' && episodes.length === 0 && <p className="nx-muted">{t('vod.noEpisodes')}</p>}
    </div>
  );
}
