import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatDuration, type MediaItem } from '@nexus/core';
import { AppBar, Artwork, Button, Chip, ChipRow, PosterCard, ProgressBar, SearchField, SegmentedControl, Sheet, Skeleton, StateView, Icon } from '@nexus/ui';
import { useMedia, useSourceManager } from '../data/DataContext';
import { library, useLibrary } from '../state/library';
import { DemoBadge } from '../layout/common';
import { metaLine } from './Home';

type Tab = 'movies' | 'series';
const TAB_OPTIONS = [{ value: 'movies', label: 'Movies' }, { value: 'series', label: 'Series' }] as const;

export function Cinema() {
  const media = useMedia();
  const lib = useLibrary();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'series' ? 'series' : 'movies';
  const selectedId = params.get('item');
  const [genre, setGenre] = useState('All');
  const [query, setQuery] = useState('');

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v === null ? next.delete(k) : next.set(k, v));
    setParams(next, { replace: !('item' in patch) });
  };

  const items = useMemo(() => (media.data ?? []).filter((m) => m.kind === (tab === 'movies' ? 'movie' : 'series')), [media.data, tab]);
  const genres = useMemo(() => ['All', 'My List', ...new Set(items.flatMap((m) => m.genres))], [items]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((m) => genre === 'All' || (genre === 'My List' ? lib.favoriteMedia.includes(m.id) : m.genres.includes(genre)))
      .filter((m) => !q || m.title.toLowerCase().includes(q) || m.genres.some((g) => g.toLowerCase().includes(q)));
  }, [items, genre, query, lib.favoriteMedia]);
  const selected = media.data?.find((m) => m.id === selectedId);

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar title={<h1 className="nx-title1">Cinema</h1>} trailing={media.data?.some((m) => !m.sourceId) ? <DemoBadge /> : undefined} />
        <div className="pad stack-sm">
          <SegmentedControl label="Library" options={TAB_OPTIONS} value={tab} onChange={(v) => { setGenre('All'); update({ tab: v }); }} />
          <SearchField placeholder={`Search ${tab}`} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} aria-label={`Search ${tab}`} />
        </div>
        <ChipRow label="Genres">
          {genres.map((g) => <Chip key={g} selected={g === genre} onClick={() => setGenre(g)}>{g}</Chip>)}
        </ChipRow>
      </div>

      {media.status === 'error' && !media.data ? (
        <StateView kind="error" title="Couldn't load the library" message={media.error.message} onRetry={media.retry} />
      ) : !media.data ? (
        <div className="poster-grid" aria-label="Loading">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} height={0} className="poster-skeleton" />)}</div>
      ) : visible.length === 0 ? (
        items.length === 0 ? (
          <StateView kind="empty"
            title={tab === 'movies' ? 'No movies in your library' : 'No series in your library'}
            message="Connect an Xtream Codes source with a VOD catalogue. M3U live playlists appear in Live TV, not Cinema."
            action={<Button icon="server" onClick={() => navigate('/sources')}>Manage sources</Button>} />
        ) : (
          <StateView kind="empty" title={genre === 'My List' ? 'Your list is empty' : 'No titles found'} message={genre === 'My List' ? 'Add titles with “My List” to find them here.' : 'Try another genre or search.'} />
        )
      ) : (
        <div className="poster-grid" role="list" aria-label={tab === 'movies' ? 'Movies' : 'Series'}>
          {visible.map((m) => {
            const p = lib.progress[m.id];
            return (
              <div role="listitem" key={m.id}>
                <PosterCard id={m.id} title={m.title} image={m.poster} meta={[m.year || '', m.genres[0] ?? ''].filter(Boolean).join(' · ')} progress={p ? Math.max(0, Math.min(1, p.position / Math.max(1, p.duration))) : undefined} onSelect={() => update({ item: m.id })} />
              </div>
            );
          })}
        </div>
      )}

      <Sheet open={!!selected} title={selected?.title ?? ''} onClose={() => update({ item: null })}>
        {selected && <Detail item={selected} />}
      </Sheet>
    </div>
  );
}

function Detail({ item }: { item: MediaItem }) {
  const navigate = useNavigate();
  const lib = useLibrary();
  const sources = useSourceManager();
  // Xtream series: episodes are fetched on first open (one API call), then cached encrypted.
  const needsEpisodes = item.kind === 'series' && !!item.sourceId && !item.episodes?.length;
  const [episodesState, setEpisodesState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!needsEpisodes || !sources || !item.sourceId) return;
    let live = true;
    setEpisodesState('loading');
    sources.loadEpisodes(item.sourceId, item.id).then(() => live && setEpisodesState('idle'), () => live && setEpisodesState('error'));
    return () => { live = false; };
  }, [needsEpisodes, sources, item.sourceId, item.id, attempt]);
  const seasons = useMemo(() => [...new Set(item.episodes?.map((e) => e.season) ?? [])], [item]);
  const [season, setSeason] = useState(seasons[0] ?? 1);
  const inList = lib.favoriteMedia.includes(item.id);

  const resumeEpisode = item.episodes
    ?.map((e) => ({ e, p: lib.progress[e.id] }))
    .filter((x) => x.p)
    .sort((a, b) => b.p!.updatedAt - a.p!.updatedAt)[0]?.e;
  const firstEpisode = item.episodes?.[0];
  const playRoute = item.kind === 'movie' ? `/player/movie/${item.id}` : `/player/episode/${(resumeEpisode ?? firstEpisode)?.id}`;
  const resuming = item.kind === 'movie' ? !!lib.progress[item.id] : !!resumeEpisode;

  return (
    <div className="detail">
      <Artwork seed={item.id} title={item.title} shape="landscape" className="detail__art" image={item.poster} />
      <p className="detail__meta">{metaLine(item)}{item.rating && <span className="rating">{item.rating}</span>}</p>
      <div className="detail__actions">
        <Button icon="play" block size="lg" disabled={item.kind === 'series' && !firstEpisode} onClick={() => navigate(playRoute)}>
          {resuming ? (resumeEpisode ? `Resume S${resumeEpisode.season} E${resumeEpisode.episode}` : 'Resume') : 'Play'}
        </Button>
        <Button variant="secondary" size="lg" icon={inList ? 'check' : 'star'} onClick={() => library.toggleFavoriteMedia(item.id)} aria-pressed={inList}>My List</Button>
      </div>
      <p className="detail__synopsis">{item.synopsis}</p>

      {item.episodes && (
        <section className="episodes">
          {seasons.length > 1 && (
            <ChipRow label="Seasons">{seasons.map((s) => <Chip key={s} selected={s === season} onClick={() => setSeason(s)}>Season {s}</Chip>)}</ChipRow>
          )}
          <ol className="episode-list">
            {item.episodes.filter((e) => e.season === season).map((e) => {
              const p = lib.progress[e.id];
              return (
                <li key={e.id}>
                  <button type="button" className="episode" onClick={() => navigate(`/player/episode/${e.id}`)}>
                    <span className="episode__num">{e.episode}</span>
                    <span className="episode__text">
                      <span className="episode__title">{e.title}</span>
                      <span className="nx-muted">{formatDuration(e.durationSec)}</span>
                      {p && <ProgressBar value={p.duration > 0 ? p.position / p.duration : 0} label="Watched" />}
                    </span>
                    <Icon name="play" size={18} />
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {episodesState === 'loading' && <p className="nx-muted">Loading episodes…</p>}
      {episodesState === 'error' && (
        <div className="stack-sm" role="alert">
          <p className="nx-muted">Couldn't load the episodes from the provider.</p>
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      )}
      {item.credits && <p className="detail__credits">{item.sourceId ? `Cast: ${item.credits}` : `Demo stream: ${item.credits}`}</p>}
    </div>
  );
}
