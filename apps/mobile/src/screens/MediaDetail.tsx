import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatClock, type Episode, type MediaItem } from '@nexus/core';
import { Artwork, Button, Chip, ChipRow, Icon, ProgressBar, Spinner } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { library, progressRatio, useLibrary } from '../state/library';
import { useT } from '../i18n';
import { episodeDescription, mediaMeta, nextUp, ordered, runtime, seasonsOf } from './vodModel';

/** Poster, title metadata and synopsis shared by movie and series details. */
function DetailHead({ item }: { item: MediaItem }) {
  const t = useT();
  const meta = mediaMeta(item, t, 3);
  return (
    <div className="vod-detail__head">
      <Artwork seed={item.id} title={item.title} image={item.poster} showTitle={false} monogram className="vod-detail__poster" />
      <div className="vod-detail__info">
        {meta && <p className="vod-detail__meta">{meta}</p>}
        {item.rating && <p className="vod-detail__meta"><span className="rating">{item.rating}</span></p>}
        {item.synopsis && <p className="vod-detail__synopsis">{item.synopsis}</p>}
      </div>
    </div>
  );
}

function Credits({ item }: { item: MediaItem }) {
  const t = useT();
  if (!item.credits) return null;
  return <p className="detail__credits">{item.sourceId ? t('vod.cast', { names: item.credits }) : t('vod.demoStream', { credits: item.credits })}</p>;
}

function FavouriteButton({ id }: { id: string }) {
  const t = useT();
  const lib = useLibrary();
  const on = lib.favoriteMedia.includes(id);
  return (
    <Button variant="secondary" icon={on ? 'check' : 'star'} aria-pressed={on} onClick={() => library.toggleFavoriteMedia(id)}>
      {t('vod.favourite')}
    </Button>
  );
}

export function MovieDetail({ item }: { item: MediaItem }) {
  const t = useT();
  const navigate = useNavigate();
  const lib = useLibrary();
  const p = lib.progress[item.id];
  const watched = !!lib.watched[item.id];
  const play = () => navigate(`/player/movie/${encodeURIComponent(item.id)}`);
  return (
    <div className="vod-detail">
      <DetailHead item={item} />
      {p && (
        <div className="vod-detail__progress">
          <ProgressBar value={progressRatio(p)} label={t('vod.progress')} />
          <span className="nx-muted">{t('vod.timeLeft', { time: formatClock(Math.max(0, p.duration - p.position)) })}</span>
        </div>
      )}
      <div className="vod-detail__actions">
        <Button icon="play" size="lg" block disabled={!item.url} onClick={play}>
          {p ? t('vod.resumeAt', { time: formatClock(p.position) }) : t('vod.play')}
        </Button>
        {p && (
          <Button variant="secondary" icon="rewind" onClick={() => { library.removeFromContinue(item.id); play(); }}>{t('vod.restart')}</Button>
        )}
        <FavouriteButton id={item.id} />
        <Button variant="secondary" icon="check" aria-pressed={watched} onClick={() => library.markWatched(item.id, !watched)}>
          {watched ? t('vod.markUnwatched') : t('vod.markWatched')}
        </Button>
      </div>
      {!item.url && <p className="nx-muted" role="note">{t('vod.noStream')}</p>}
      <Credits item={item} />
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

export function SeriesDetail({ item }: { item: MediaItem }) {
  const t = useT();
  const navigate = useNavigate();
  const lib = useLibrary();
  const episodes = useMemo(() => ordered(item.episodes), [item.episodes]);
  const seasons = useMemo(() => seasonsOf(episodes), [episodes]);
  const loading = useEpisodes(item);
  const next = nextUp(item, lib);
  const [picked, setPicked] = useState<number | undefined>(undefined);
  // Default season: the one "Continue" points to, so the episode it plays is on screen. Once the
  // viewer picks a season or ticks episodes, the view stays on that season.
  const season = picked !== undefined && seasons.includes(picked) ? picked : next.kind !== 'none' ? next.episode.season : seasons[0];
  const inSeason = episodes.filter((e) => e.season === season);
  const seasonWatched = inSeason.length > 0 && inSeason.every((e) => lib.watched[e.id]);
  const play = (e: Episode) => navigate(`/player/episode/${encodeURIComponent(e.id)}`);

  const v = next.kind === 'none' ? undefined : { s: next.episode.season, e: next.episode.episode };
  const label = next.kind === 'resume' ? t('vod.resumeEpisode', { ...v!, time: formatClock(next.progress.position) })
    : next.kind === 'continue' ? t('vod.continue', v!)
      : next.kind === 'start' ? t('vod.playEpisode', v!)
        : next.kind === 'again' ? t('vod.watchAgain') : t('vod.play');

  return (
    <div className="vod-detail">
      <DetailHead item={item} />
      <div className="vod-detail__actions">
        <Button icon="play" size="lg" block disabled={next.kind === 'none'} onClick={() => next.kind !== 'none' && play(next.episode)}>{label}</Button>
        <FavouriteButton id={item.id} />
      </div>

      {episodes.length > 0 && (
        <section className="episodes" aria-label={t('vod.season', { n: season ?? 1 })}>
          {seasons.length > 1 && (
            <ChipRow label={t('vod.seasonPicker')}>
              {seasons.map((s) => <Chip key={`${item.id}::s${s}`} selected={s === season} onClick={() => setPicked(s)}>{t('vod.season', { n: s })}</Chip>)}
            </ChipRow>
          )}
          <div className="vod-season-bar">
            <span className="nx-muted">{t('vod.episodes', { count: inSeason.length })}</span>
            <Button variant="ghost" icon="check" aria-pressed={seasonWatched}
              onClick={() => { setPicked(season); library.markWatched(inSeason.map((e) => e.id), !seasonWatched); }}>
              {seasonWatched ? t('vod.markSeasonUnwatched') : t('vod.markSeasonWatched')}
            </Button>
          </div>
          <ol className="episode-list">
            {inSeason.map((e) => {
              const p = lib.progress[e.id];
              const watched = !!lib.watched[e.id];
              const desc = episodeDescription(e);
              const dur = runtime(e.durationSec, t);
              const title = e.title || t('vod.episodeFallback', { n: e.episode });
              return (
                // Keyed by series + episode: two series never share rows, state or seasons.
                <li key={`${item.id}::${e.id}`} className="vod-episode">
                  <button type="button" className="episode" onClick={() => play(e)}
                    aria-label={[`${e.episode}. ${title}`, dur, watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}>
                    <span className="episode__num">{e.episode}</span>
                    <span className="episode__text">
                      <span className="episode__title">{title}</span>
                      {dur && <span className="nx-muted">{dur}</span>}
                      {desc && <span className="vod-episode__desc">{desc}</span>}
                      {p && <ProgressBar value={progressRatio(p)} label={t('vod.progress')} />}
                    </span>
                    <Icon name="play" size={18} />
                  </button>
                  <button type="button" className={`vod-episode__tick${watched ? ' is-on' : ''}`} aria-pressed={watched}
                    aria-label={watched ? t('vod.markEpisodeUnwatched', { e: e.episode }) : t('vod.markEpisodeWatched', { e: e.episode })}
                    title={watched ? t('vod.markUnwatched') : t('vod.markWatched')}
                    onClick={() => { setPicked(season); library.markWatched(e.id, !watched); }}>
                    <Icon name="check" size={18} />
                  </button>
                </li>
              );
            })}
          </ol>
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
      <Credits item={item} />
    </div>
  );
}
