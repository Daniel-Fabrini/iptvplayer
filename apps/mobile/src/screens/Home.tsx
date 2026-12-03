import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDuration, type MediaItem } from '@nexus/core';
import {
  AppBar, Badge, Button, Hero, IconButton, Monogram, PosterCard, Rail, SectionHeader, Skeleton, StateView, Wordmark, Icon,
} from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { AddPlaylistPrompt, DemoBadge, MockupSheet, useNow } from '../layout/common';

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
  const [sheet, setSheet] = useState<null | 'ai' | 'trial'>(null);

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

  const recentFirst = useMemo(() => {
    const list = channels.data ?? [];
    const rank = (k: string) => { const i = lib.recentChannels.indexOf(k); return i < 0 ? Infinity : i; };
    return [...list].sort((a, b) => rank(a.key) - rank(b.key));
  }, [channels.data, lib.recentChannels]);

  const header = (
    <AppBar
      leading={<span className="brand-lockup"><Monogram size={30} /><Wordmark size={15} /></span>}
      trailing={<>{hasDemoContent && <DemoBadge />}<IconButton icon="user" label="Account (preview)" onClick={() => setSheet('trial')} /></>}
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
        <button type="button" className="ai-search" onClick={() => setSheet('ai')}>
          <Icon name="sparkle" size={20} />
          <span>Ask NEXUS AI — “a slow-burn thriller under two hours”</span>
          <Badge tone="demo">Mockup</Badge>
        </button>

        <button type="button" className="trial-banner" onClick={() => setSheet('trial')}>
          <span>
            <span className="nx-overline">Premium preview</span>
            <span className="trial-banner__title">Account and Premium features</span>
            <span className="trial-banner__sub">Preview what is planned — purchases are not available yet</span>
          </span>
          <Badge tone="demo">Mockup</Badge>
        </button>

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
                        progress={nn?.progress} badge={<Badge tone="live">Live</Badge>} onSelect={() => navigate(`/player/live/${encodeURIComponent(c.key)}`)} />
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
          <Button variant="ghost" onClick={() => navigate('/components')}>Component library</Button>
        </footer>
      </div>

      <MockupSheet open={sheet === 'ai'} onClose={() => setSheet(null)} title="NEXUS AI" phase="Phase 9">
        <p>Natural-language search and recommendations across your own sources. Example queries:</p>
        <ul className="mockup__list">
          <li>“Something like The Gilded Hour, but lighter”</li>
          <li>“What's on the sports channels after 9pm?”</li>
          <li>“Documentaries under an hour I haven't finished”</li>
        </ul>
        <p className="nx-muted">Architecture: docs/architecture.md → NEXUS AI.</p>
      </MockupSheet>
      <MockupSheet open={sheet === 'trial'} onClose={() => setSheet(null)} title="NEXUS Premium" phase="Phase 3">
        <p>Account registration, trials, purchases and restore are not connected in this build. No trial is running and no payment can be made from NEXUS yet.</p>
        <p className="nx-muted">The licensing model is still a product plan and requires store, legal and payment-provider validation before it can be offered.</p>
      </MockupSheet>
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
