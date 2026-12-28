import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatClock, type Episode, type MediaItem } from '@nexus/core';
import { Artwork, Button, Icon, ProgressBar, Sheet, Skeleton } from '@nexus/ui';
import { library, progressRatio, type LibraryState, type ProgressEntry } from '../../state/library';
import { remoteLikely } from '../../layout/remoteNavigation';
import { useT } from '../../i18n';
import { accountFault, episodeErrorText, type EpisodeState } from '../MediaDetail';
import { episodeDescription, runtime } from '../vodModel';
import { longPress, remoteRowKeys } from '../live/LiveRow';
import { EPISODE_PAGE, EPISODE_REVEAL, allWatched, earlierUnwatched, episodeWindow, ownEpisodeTitle } from './seriesModel';

type Lib = Pick<LibraryState, 'progress' | 'watched'>;

/**
 * Seasons and episodes of a series' page (Module 4). The seasons are a rail of pills (moving onto one with the
 * remote, or tapping it, shows that season); the season's episodes are a list navigated row by row
 * (`data-nav-zone="grid"`): OK plays, Right reaches the episode's watched tick, hold OK / Menu / long-press opens
 * its options (play, watch from the start, mark watched, mark the earlier ones or the season watched). A long season is rendered
 * in steps (EPISODE_PAGE rows, the next step revealed EPISODE_REVEAL rows before the end), so 120 episodes stay
 * smooth. Explicit states: loading (never shown as "no episodes"), the provider's failure (Retry, and the sources
 * for an account problem), and a series without episodes (no rows invented).
 */
export function SeasonEpisodes({ item, seriesArt, episodes, seasons, season, loaded, upNext, lib, restoreTo, onPickSeason, onPlay, onOptions, onRetry }: {
  item: MediaItem;
  /** The series' backdrop (or poster): an episode without its own still shows it, dimmed. */
  seriesArt?: string;
  episodes: readonly Episode[];
  seasons: ReadonlyMap<number, Episode[]>;
  season: number | undefined;
  loaded: EpisodeState;
  /** The episode "Continue" plays (tagged "Up next"). */
  upNext?: string;
  lib: Lib;
  /** An episode the page is about to focus (Back from the player): its row is rendered whatever its position. */
  restoreTo?: string;
  onPickSeason: (season: number) => void;
  onPlay: (e: Episode) => void;
  onOptions: (e: Episode) => void;
  onRetry: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const inSeason = useMemo(() => (season !== undefined ? seasons.get(season) ?? [] : []), [seasons, season]);
  const numbers = useMemo(() => [...seasons.keys()], [seasons]);
  const [win, setWin] = useState<{ season?: number; limit: number }>({ limit: EPISODE_PAGE });
  const restoreIndex = restoreTo ? inSeason.findIndex((e) => e.id === restoreTo) : -1;
  const limit = Math.max(win.season === season ? win.limit : EPISODE_PAGE, restoreIndex >= 0 ? episodeWindow(restoreIndex) : 0);
  // Keep the rows of a restored episode rendered once it has focus.
  useLayoutEffect(() => { if (restoreIndex >= 0 && (win.season !== season || win.limit < limit)) setWin({ season, limit }); }, [restoreIndex, season]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = inSeason.slice(0, limit);
  const remaining = inSeason.length - shown.length;
  const showMore = useCallback(() => setWin({ season, limit: limit + EPISODE_PAGE }), [season, limit]);
  const seasonDone = allWatched(inSeason, lib);

  // Touch scrolling: reveal the next step as the end of the list comes near (the button covers the rest).
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || remaining <= 0 || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) showMore(); }, { rootMargin: '500px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [remaining, showMore]);

  // Marking keeps the view on this season (once it is all watched, "Continue" points to the next one).
  const pickRef = useRef(onPickSeason);
  pickRef.current = onPickSeason;
  const toggle = useCallback((e: Episode, watched: boolean) => { pickRef.current(e.season); library.markWatched(e.id, watched); }, []);

  const head = (extra?: ReactNode) => (
    <div className="series-episodes__head">
      <h2 className="series-episodes__title">{t('series.episodes')}</h2>
      {extra}
    </div>
  );

  if (loaded.status === 'loading' && !episodes.length) {
    return (
      <section className="series-episodes is-loading" aria-label={t('series.episodes')} aria-busy="true">
        {head()}
        <p className="series-episodes__status" role="status">{t('vod.loadingEpisodes')}</p>
        <div className="series-episodes__list" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="series-ep-item"><span className="series-ep series-ep--skeleton"><Skeleton className="series-ep__media" radius={10} /><span className="series-ep__text"><Skeleton height={14} width="46%" /><Skeleton height={11} width="22%" /><Skeleton height={11} width="80%" /></span></span></div>
          ))}
        </div>
      </section>
    );
  }
  if (loaded.status === 'error' || loaded.status === 'invalid') {
    return (
      <section className="series-episodes" aria-label={t('series.episodes')} data-nav-section="">
        {head()}
        <div className="movie-page__alert series-episodes__alert" role="alert">
          <Icon name="alert" size={18} />
          <p>{episodeErrorText(loaded, t)}</p>
          <div className="movie-page__alert-actions">
            <Button variant="secondary" icon="refresh" onClick={onRetry}>{t('common.retry')}</Button>
            {accountFault(loaded) && <Button variant="ghost" icon="server" onClick={() => navigate(item.sourceId ? `/sources/${encodeURIComponent(item.sourceId)}` : '/sources')}>{t('loadError.manage')}</Button>}
          </div>
        </div>
      </section>
    );
  }
  if (!episodes.length) {
    return (
      <section className="series-episodes" aria-label={t('series.episodes')}>
        {head()}
        <div className="series-episodes__empty" role="status">
          <Icon name="info" size={20} />
          <p><strong>{t('series.noEpisodes')}</strong><span>{t('vod.noEpisodes')}</span></p>
        </div>
      </section>
    );
  }

  return (
    // data-nav-snap (with the page's): the title + seasons block, each episode row, "show more" and the hint are the
    // blocks the top edge of the screen stops between.
    <section className="series-episodes" aria-labelledby="series-episodes-title" data-nav-snap="">
      <div className="series-episodes__top" data-nav-section="">
        {/* "Mark season as watched" ends the title line: the remote reaches it from the right-hand controls (an
            episode's tick, the actions above); it is also in every episode's options. */}
        <div className="series-episodes__head">
          <h2 id="series-episodes-title" className="series-episodes__title">{t('series.episodes')}</h2>
          <span className="series-episodes__count">{season !== undefined ? `${t('vod.season', { n: season })} · ` : ''}{t('vod.episodes', { count: inSeason.length })}</span>
          <span className="series-episodes__spacer" />
          <Button variant="ghost" icon="check" aria-pressed={seasonDone} className="series-episodes__mark"
            onClick={() => { if (season !== undefined) onPickSeason(season); library.markWatched(inSeason.map((e) => e.id), !seasonDone); }}>
            {seasonDone ? t('vod.markSeasonUnwatched') : t('vod.markSeasonWatched')}
          </Button>
        </div>
        {numbers.length > 1 && (
          // A rail entered on the season shown (an entry block): Left / Right move between the seasons and show them.
          <div className="nx-rail series-seasons" data-nav-zone="rail" data-nav-entry="" role="tablist" aria-label={t('vod.seasonPicker')}>
            {numbers.map((s) => {
              const n = seasons.get(s)?.length ?? 0;
              return (
                <button key={s} type="button" role="tab" aria-selected={s === season} className={`series-season${s === season ? ' is-active' : ''}`} data-nav-entry-target={s === season ? '' : undefined}
                  aria-label={t('series.seasonTab', { n: s, count: n })} onFocus={() => onPickSeason(s)} onClick={() => onPickSeason(s)}>
                  <span>{t('vod.season', { n: s })}</span><span className="series-season__count" aria-hidden="true">{n}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <ol className="series-episodes__list" data-nav-zone="grid" data-nav-remember="" data-nav-snap="" aria-label={season !== undefined ? t('vod.season', { n: season }) : t('series.episodes')}
        onFocus={(ev) => {
          // D-pad: the next rows appear before focus reaches the last one rendered.
          if (remaining <= 0) return;
          const li = (ev.target as HTMLElement).closest('li');
          const index = li ? Array.prototype.indexOf.call(ev.currentTarget.children, li) : -1;
          if (index >= shown.length - EPISODE_REVEAL) showMore();
        }}>
        {/* Rows keyed by position: switching seasons updates them in place, so a focused row keeps its focus. */}
        {shown.map((e, i) => (
          <EpisodeRow key={i} e={e} item={item} seriesArt={seriesArt} p={lib.progress[e.id]} watched={!!lib.watched[e.id]} upNext={e.id === upNext}
            onPlay={onPlay} onToggle={toggle} onOptions={onOptions} />
        ))}
      </ol>
      {remaining > 0 && (
        <div className="series-episodes__more" ref={sentinel}>
          <Button variant="secondary" onClick={showMore}>{t('series.showMoreEpisodes', { count: Math.min(EPISODE_PAGE, remaining) })}</Button>
        </div>
      )}
      <p className="series-episodes__hint">{remoteLikely() ? t('series.optionsHintRemote') : t('series.optionsHintTouch')}</p>
    </section>
  );
}

/** One episode: its still (or the series art, or the initials), "E3 · Title", duration / time left, plot, progress, tick. */
const EpisodeRow = memo(function EpisodeRow({ e, item, seriesArt, p, watched, upNext, onPlay, onToggle, onOptions }: {
  e: Episode; item: MediaItem; seriesArt?: string; p?: ProgressEntry; watched: boolean; upNext: boolean;
  onPlay: (e: Episode) => void; onToggle: (e: Episode, watched: boolean) => void; onOptions: (e: Episode) => void;
}) {
  const t = useT();
  const own = ownEpisodeTitle(e);
  const name = own ?? t('vod.episodeFallback', { n: e.episode });
  const title = own ? `${t('series.episodeCode', { e: e.episode })} · ${own}` : name;
  const code = t('series.code', { s: e.season, e: e.episode });
  const dur = runtime(e.durationSec, t);
  const left = p ? t('vod.timeLeft', { time: runtime(Math.max(60, p.duration - p.position), t) }) : '';
  const desc = episodeDescription(e);
  const handlers = useMemo(() => ({ ...longPress(() => onOptions(e)), ...remoteRowKeys(() => onOptions(e), 'series-ep') }), [e, onOptions]);
  return (
    <li className={`series-ep-item${watched && !p ? ' is-watched' : ''}${upNext ? ' is-next' : ''}`} data-restore-key={`ep:${e.id}`} {...handlers}>
      <button type="button" className="series-ep" onClick={() => onPlay(e)}
        aria-label={[`${code} · ${name}`, dur, left, watched && !p ? t('vod.watched') : '', upNext ? t('series.upNext') : ''].filter(Boolean).join(', ')}>
        <span className="series-ep__media">
          <Artwork seed={e.id} title={item.title} image={e.thumbnail} fallbackImage={seriesArt} shape="landscape" showTitle={false} monogram className="series-ep__thumb" />
          <span className="series-ep__play" aria-hidden="true"><Icon name="play" size={18} /></span>
          {p && <ProgressBar value={progressRatio(p)} label={t('vod.progress')} className="series-ep__progress" />}
        </span>
        <span className="series-ep__text">
          <span className="series-ep__title">{title}</span>
          {(dur || left || upNext) && (
            <span className="series-ep__meta">
              {upNext && <span className="series-ep__next">{t('series.upNext')}</span>}
              {[dur, left].filter(Boolean).join(' · ')}
            </span>
          )}
          {desc && <span className="series-ep__synopsis">{desc}</span>}
        </span>
      </button>
      <button type="button" className={`series-ep__tick${watched ? ' is-on' : ''}`} aria-pressed={watched}
        aria-label={watched ? t('series.markEpisodeUnwatched', { code }) : t('series.markEpisodeWatched', { code })}
        onClick={() => onToggle(e, !watched)}>
        <Icon name="check" size={18} />
      </button>
    </li>
  );
});

/**
 * An episode's options (hold OK / Menu / long-press on its row): Play or Resume, Watch from the start (with a resume
 * point), Mark as watched / unwatched, Mark the earlier episodes as watched, Mark its season as watched / unwatched.
 * Focus starts on Play; Back returns to the row.
 */
export function EpisodeOptionsSheet({ episode, episodes, lib, onClose, onPlay, onKeepSeason }: {
  episode: Episode | null; episodes: readonly Episode[]; lib: Lib; onClose: () => void; onPlay: (e: Episode) => void;
  /** Marking keeps the page on the episode's season. */
  onKeepSeason: (season: number) => void;
}) {
  const t = useT();
  const e = episode;
  const p = e ? lib.progress[e.id] : undefined;
  const watched = !!e && !!lib.watched[e.id];
  const earlier = useMemo(() => (e ? earlierUnwatched(episodes, e, lib) : []), [e, episodes, lib]);
  const season = useMemo(() => (e ? episodes.filter((x) => x.season === e.season) : []), [e, episodes]);
  const seasonDone = allWatched(season, lib);
  const title = e ? `${t('series.code', { s: e.season, e: e.episode })} · ${ownEpisodeTitle(e) ?? t('vod.episodeFallback', { n: e.episode })}` : '';
  return (
    <Sheet open={!!e} title={title} closeLabel={t('common.close')} onClose={onClose} className="movies-sheet series-ep-sheet">
      {e && (
        <div className="series-ep-sheet__actions" role="group" aria-label={t('series.episodeOptions')}>
          <Button block icon="play" data-autofocus="" disabled={!e.url} onClick={() => { onClose(); onPlay(e); }}>
            {p ? t('vod.resumeAt', { time: formatClock(p.position) }) : t('vod.play')}
          </Button>
          {p && <Button block variant="secondary" icon="rewind" disabled={!e.url} onClick={() => { library.removeFromContinue(e.id); onClose(); onPlay(e); }}>{t('movies.playFromStart')}</Button>}
          <Button block variant="secondary" icon="check" aria-pressed={watched} onClick={() => { onKeepSeason(e.season); library.markWatched(e.id, !watched); onClose(); }}>
            {watched ? t('vod.markUnwatched') : t('vod.markWatched')}
          </Button>
          {earlier.length > 0 && (
            <Button block variant="secondary" icon="check" onClick={() => { onKeepSeason(e.season); library.markWatched(earlier, true); onClose(); }}>{t('series.markEarlierWatched')}</Button>
          )}
          <Button block variant="secondary" icon="check" aria-pressed={seasonDone} onClick={() => { onKeepSeason(e.season); library.markWatched(season.map((x) => x.id), !seasonDone); onClose(); }}>
            {seasonDone ? t('vod.markSeasonUnwatched') : t('vod.markSeasonWatched')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
