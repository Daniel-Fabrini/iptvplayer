import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDuration, type MediaItem } from '@nexus/core';
import {
  AppBar, Badge, Button, Hero, Monogram, PosterCard, Rail, SectionHeader, Skeleton, StateView, Wordmark,
} from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { AddPlaylistPrompt, DemoBadge, useNow } from '../layout/common';
import { useParental } from '../state/parentalPin';
import { setPlaybackList } from '../state/liveContext';

export const metaLine = (m: MediaItem) =>
  [m.year, m.genres.slice(0, 2).join(' · '), m.durationSec ? formatDuration(m.durationSec) : m.episodes ? `${new Set(m.episodes.map((e) => e.season)).size} season(s)` : '']
    .filter(Boolean).join('  ·  ');

/** Resolves a progress key (movie id or episode id) back to a playable item. */
function resolveProgress(media: MediaItem[], id: string) {
  for (const m of media) {
    if (m.id === id) return { item: m, title: m.title, sub: metaLine(m), route: `/player/movie/${m.id}` };
    const ep = m.episodes?.find((e) => e.id === id);
    if (ep) return { item: m, title: m.title, sub: `S${ep.season} · E${ep.episode} — ${ep.title}`, route: `/player/episode/${ep.id}` };
  }
  return undefined;
}

export function Home() {
  const navigate = useNavigate();
  const media = useMedia();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const now = useNow();

  const movies = useMemo(() => media.data?.filter((m) => m.kind === 'movie') ?? [], [media.data]);
  const series = useMemo(() => media.data?.filter((m) => m.kind === 'series') ?? [], [media.data]);
  const featured = movies[0];
  const hasDemoContent = !!media.data?.some((m) => !m.sourceId)
    || !!channels.data?.some((c) => !c.sourceId || c.sourceId === 'demo');

  const continueWatching = useMemo(() => {
    if (!media.data) return [];
    return Object.entries(lib.progress)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .map(([id, p]) => ({ id, p, r: resolveProgress(media.data!, id) }))
      .filter((x) => x.r);
  }, [lib.progress, media.data]);

  const par = useParental();
  const recentFirst = useMemo(() => {
    const list = (channels.data ?? []).filter((c) => !par.hidden(c)); // adult channels stay out of Home until unlocked
    const rank = (k: string) => { const i = lib.recentChannels.indexOf(k); return i < 0 ? Infinity : i; };
    return [...list].sort((a, b) => rank(a.key) - rank(b.key));
  }, [channels.data, lib.recentChannels, par]);

  const header = (
    <AppBar
      leading={<span className="brand-lockup"><Monogram size={30} /><Wordmark size={15} /></span>}
      trailing={hasDemoContent ? <DemoBadge /> : undefined}
    />
  );

  if (media.status === 'error' && !media.data) {
    return <div className="screen">{header}<StateView kind="error" title="Couldn't load your library" message={media.error.message} onRetry={media.retry} /></div>;
  }

  return (
    <div className="screen screen--home">
      <div className="home-top">{header}</div>

      {!featured ? (
        media.status === 'loading' || !media.data
          ? <div className="hero-skeleton"><Skeleton height={440} radius={0} /></div>
          : (
            <section className="home-empty-hero" aria-label="Cinema library">
              <div className="home-empty-hero__content">
                <Badge tone="neutral">Your library</Badge>
                <h2 className="nx-title1">Your cinema is waiting</h2>
                <p className="nx-muted">Movies and series from an Xtream source with VOD will appear here. Your M3U live channels remain available in Live TV.</p>
                <div className="row wrap">
                  <Button size="lg" onClick={() => navigate('/sources')}>Manage sources</Button>
                  <Button size="lg" variant="secondary" onClick={() => navigate('/live')}>Open Live TV</Button>
                </div>
              </div>
            </section>
          )
      ) : (
        <Hero
          id={featured.id}
          overline="Featured tonight"
          title={featured.title}
          meta={metaLine(featured)}
          synopsis={featured.synopsis}
          actions={<>
            <Button icon="play" size="lg" onClick={() => navigate(`/player/movie/${featured.id}`)}>
              {lib.progress[featured.id] ? 'Resume' : 'Play'}
            </Button>
            <Button variant="secondary" size="lg" icon={lib.favoriteMedia.includes(featured.id) ? 'check' : 'star'}
              onClick={() => library.toggleFavoriteMedia(featured.id)}>
              My List
            </Button>
          </>}
        />
      )}

      <div className="home-sections">
        <AddPlaylistPrompt />
        {continueWatching.length > 0 && (
          <section>
            <SectionHeader title="Continue watching" />
            <Rail label="Continue watching">
              {continueWatching.map(({ id, p, r }) => (
                <div role="listitem" key={id}>
                  <PosterCard id={r!.item.id} shape="landscape" title={r!.title} meta={r!.sub} progress={Math.max(0, Math.min(1, p.position / Math.max(1, p.duration)))} onSelect={() => navigate(r!.route)} />
                </div>
              ))}
            </Rail>
          </section>
        )}

        <section>
          <SectionHeader title="Live now" action={<Button variant="ghost" onClick={() => navigate('/live')}>All channels</Button>} />
          {channels.status === 'error' && !channels.data ? (
            <StateView kind="error" compact message="Live channels are unavailable." onRetry={channels.retry} />
          ) : !channels.data ? (
            <Rail label="Live now">
              {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} width={240} height={135} />)}
            </Rail>
          ) : channels.data.length === 0 ? (
            <p className="inline-note">No live channels yet. Add an M3U playlist or Xtream source to get started.</p>
          ) : (
            <Rail label="Live now">
              {recentFirst.slice(0, 8).map((c) => {
                  const nn = epg.data ? epg.data.nowNext(c.epgId, now) : undefined;
                  return (
                    <div role="listitem" key={c.key}>
                      <PosterCard id={c.key} shape="landscape" title={c.name} meta={nn?.now?.title ?? c.group}
                        progress={nn?.progress} badge={<Badge tone="live">Live</Badge>} onSelect={() => { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(c.key)}`); }} />
                    </div>
                  );
                })}
            </Rail>
          )}
        </section>

        {(media.status === 'loading' || !media.data || movies.length > 1) && (
          <MediaRail title="Trending films" items={movies.slice(1)} loading={!media.data} onSelect={(m) => navigate(`/cinema?item=${m.id}`)} />
        )}
        {(media.status === 'loading' || !media.data || series.length > 0) && (
          <MediaRail title="Series" items={series} loading={!media.data} onSelect={(m) => navigate(`/cinema?tab=series&item=${m.id}`)} />
        )}

        <footer className="home-footer">
          <p className="nx-muted">NEXUS ships no content. Demo titles are fictional and play public test streams.</p>
        </footer>
      </div>

    </div>
  );
}

function MediaRail({ title, items, loading, onSelect }: { title: string; items: MediaItem[]; loading: boolean; onSelect: (m: MediaItem) => void }) {
  return (
    <section>
      <SectionHeader title={title} />
      <Rail label={title}>
        {loading
          ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} width={128} height={192} />)
          : items.map((m) => (
            <div role="listitem" key={m.id}>
              <PosterCard id={m.id} title={m.title} meta={`${m.year} · ${m.genres[0]}`} onSelect={() => onSelect(m)} />
            </div>
          ))}
      </Rail>
    </section>
  );
}
