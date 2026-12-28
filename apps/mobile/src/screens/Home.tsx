import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatClock, type Channel, type MediaItem } from '@nexus/core';
import {
  AppBar, Badge, Button, Hero, IconButton, Monogram, PosterCard, Rail, SectionHeader, Skeleton, StateView, Wordmark,
} from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { library, progressRatio, useLibrary, type ProgressEntry } from '../state/library';
import { AddPlaylistPrompt, DemoBadge, useNow } from '../layout/common';
import { useParental } from '../state/parentalPin';
import { setPlaybackList } from '../state/liveContext';
import { useSources } from '../sources/useSources';
import { accountLine, accountView } from '../sources/text';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { useT } from '../i18n';
import { LicenseCard } from '../layout/License';
import { LoadErrorPanel, WelcomePanel, failureCause, ownSources } from '../layout/LibraryStates';
import { SearchButton } from '../layout/Search';
import { GlobalSearch } from '../layout/GlobalSearch';
import { useShellSearch } from '../layout/shellSearch';
import { cardMeta, isAdultMedia, isDemoMedia, mediaMeta } from './vodModel';
import './vod.css';

type T = ReturnType<typeof useT>;
const RAIL_SIZE = 12;

const isDemoChannel = (c: Channel) => !c.sourceId || c.sourceId === DEMO_SOURCE_ID;

interface ContinueEntry { key: string; progressId: string; item: MediaItem; title: string; meta: string; route: string; progress: ProgressEntry }

/** Resolves a progress key (movie id or episode id) to a playable item of the visible catalogue. */
function resolveProgress(media: readonly MediaItem[], id: string, p: ProgressEntry, t: T): ContinueEntry | undefined {
  const left = t('vod.timeLeft', { time: formatClock(Math.max(0, p.duration - p.position)) });
  for (const m of media) {
    if (m.kind === 'movie' && m.id === id) return { key: id, progressId: id, item: m, title: m.title, meta: left, route: `/player/movie/${encodeURIComponent(m.id)}`, progress: p };
    const ep = m.episodes?.find((e) => e.id === id);
    if (ep) return { key: `${m.id}::${ep.id}`, progressId: ep.id, item: m, title: m.title, meta: `${t('vod.episodeCode', { s: ep.season, e: ep.episode })} · ${left}`, route: `/player/episode/${encodeURIComponent(ep.id)}`, progress: p };
  }
  return undefined;
}

/**
 * Home: only real, useful content. Continue watching, favourite channels, live now, movies and
 * series from the viewer's sources. Once they have a source of their own, the fictional demo
 * catalogue is never shown here (no demo hero, no demo rails). Adult and PIN-locked content stays out.
 */
export function Home() {
  const t = useT();
  const navigate = useNavigate();
  const media = useMedia();
  const channels = useChannels();
  const epg = useEpg();
  const lib = useLibrary();
  const now = useNow();
  const par = useParental();
  const { sources } = useSources();
  // Sources whose provider account is expired: one discreet line each, so empty lists are explained.
  const expiredSources = (sources ?? []).filter((x) => x.enabled && x.id !== DEMO_SOURCE_ID && accountView(x)?.state === 'expired');
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const ownSource = !!sources?.some((s) => s.enabled && s.id !== DEMO_SOURCE_ID)
    || !!media.data?.some((m) => !isDemoMedia(m))
    || !!channels.data?.some((c) => !isDemoChannel(c));

  const catalogue = useMemo(
    () => (media.data ?? []).filter((m) => (!ownSource || !isDemoMedia(m)) && (par.adultUnlocked || !isAdultMedia(m))),
    [media.data, ownSource, par.adultUnlocked],
  );
  const movies = useMemo(() => catalogue.filter((m) => m.kind === 'movie'), [catalogue]);
  const series = useMemo(() => catalogue.filter((m) => m.kind === 'series'), [catalogue]);
  // Adult channels (until unlocked) and channels locked with the parental PIN never appear on Home.
  const liveChannels = useMemo(
    () => (channels.data ?? []).filter((c) => (!ownSource || !isDemoChannel(c)) && !par.restricted(c)),
    [channels.data, ownSource, par],
  );
  const featured = movies[0];
  const demoShown = catalogue.some(isDemoMedia) || liveChannels.some(isDemoChannel);

  const continueWatching = useMemo(() => Object.entries(lib.progress)
    .filter(([id, p]) => progressRatio(p) > 0 && !(lib.watched[id] && lib.watched[id]!.at >= p.updatedAt))
    .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    .map(([id, p]) => resolveProgress(catalogue, id, p, t))
    .filter((x): x is ContinueEntry => !!x)
    .slice(0, 20), [lib.progress, lib.watched, catalogue, t]);

  const favouriteChannels = useMemo(() => {
    const byKey = new Map(liveChannels.map((c) => [c.key, c]));
    return lib.favoriteChannels.map((k) => byKey.get(k)).filter((c): c is Channel => !!c);
  }, [liveChannels, lib.favoriteChannels]);

  const playChannel = (c: Channel) => { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(c.key)}`); };
  const channelCard = (c: Channel) => {
    const nn = epg.data ? epg.data.nowNext(c.epgId, now) : undefined;
    return (
      <div role="listitem" key={c.key} className="vod-rail-item">
        <PosterCard id={c.key} shape="landscape" title={c.name} image={c.logo} logo meta={nn?.now?.title ?? (c.group || undefined)}
          progress={nn?.progress} progressTone="live" progressLabel={t('common.progress')} badge={<Badge tone="live">{t('home.live')}</Badge>} onSelect={() => playChannel(c)} />
        <IconButton icon="close" size="sm" className="vod-rail-remove" data-nav-secondary label={t('home.removeFavouriteChannel', { title: c.name })}
          onClick={() => library.toggleFavoriteChannel(c.key)} />
      </div>
    );
  };

  const header = (
    <AppBar
      leading={<span className="brand-lockup"><Monogram size={30} /><Wordmark size={15} /></span>}
      trailing={demoShown ? <DemoBadge /> : undefined}
    />
  );

  // An empty library is not a failure: without a source of their own the viewer is welcomed; a
  // source that exists but failed to load gets the cause and the ways out (nothing was deleted).
  const noOwnSource = !!sources && ownSources(sources).length === 0;
  const loadFailed = media.status === 'error' && !media.data;
  const welcome = noOwnSource && !!media.data && catalogue.length === 0 && !!channels.data && liveChannels.length === 0;
  // The app header's search button opens Home's search (not while the welcome / load-error panel is shown).
  useShellSearch(() => setSearching(true), !loadFailed && !welcome);
  if (loadFailed) {
    return (
      <div className="screen">{header}<LicenseCard />
        {noOwnSource ? <WelcomePanel /> : <LoadErrorPanel cause={failureCause(media.error, sources)} onRetry={() => { media.retry(); channels.retry(); epg.retry(); }} />}
      </div>
    );
  }
  if (welcome) {
    return <div className="screen">{header}<LicenseCard /><WelcomePanel /></div>;
  }

  const featuredProgress = featured ? lib.progress[featured.id] : undefined;
  const featuredFav = !!featured && lib.favoriteMedia.includes(featured.id);

  return (
    <div className="screen screen--home">
      <div className="home-top">{header}</div>

      {!media.data ? (
        <div className="hero-skeleton" role="status" aria-label={t('common.loading')}><Skeleton height={440} radius={0} /></div>
      ) : featured ? (
        // The hero is the top of the screen: focusing its actions scrolls Home back to the very top.
        <div className="home-hero" data-nav-scroll-top><Hero
          id={featured.id}
          image={featured.poster}
          overline={isDemoMedia(featured) ? t('home.featuredDemo') : t('home.featured')}
          title={featured.title}
          meta={mediaMeta(featured, t) || undefined}
          synopsis={featured.synopsis || undefined}
          actions={<>
            <Button icon="play" size="lg" data-nav-primary disabled={!featured.url} onClick={() => navigate(`/player/movie/${encodeURIComponent(featured.id)}`)}>
              {featuredProgress ? t('vod.resumeAt', { time: formatClock(featuredProgress.position) }) : t('vod.play')}
            </Button>
            <Button variant="secondary" size="lg" icon={featuredFav ? 'check' : 'star'} aria-pressed={featuredFav}
              onClick={() => library.toggleFavoriteMedia(featured.id)}>
              {t('vod.favourite')}
            </Button>
          </>}
        /></div>
      ) : series.length === 0 ? (
        <section className="home-empty-hero" aria-label={t('home.emptyBadge')} data-nav-scroll-top>
          <div className="home-empty-hero__content">
            <Badge tone="neutral">{t('home.emptyBadge')}</Badge>
            <h2 className="nx-title1">{t('home.emptyTitle')}</h2>
            <p className="nx-muted">{t('home.emptyText')}</p>
            <div className="row wrap">
              <Button size="lg" onClick={() => navigate('/sources')}>{t('home.manageSources')}</Button>
              <Button size="lg" variant="secondary" onClick={() => navigate('/live')}>{t('home.openLive')}</Button>
            </div>
          </div>
        </section>
      ) : <div className="home-spacer" aria-hidden="true" />}

      <div className="home-sections">
        <LicenseCard />
        {expiredSources.map((s) => (
          <section key={s.id} className="license-card license-card--compact account-expired" role="status" data-nav-section>
            <p className="license-card__title">{s.name} · {accountLine(s, t)}</p>
            <Button variant="secondary" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}>{t('fault.actionSources')}</Button>
          </section>
        ))}
        <AddPlaylistPrompt />

        {continueWatching.length > 0 && (
          <section className="vod-rail" data-nav-section>
            <SectionHeader title={t('home.continue')} />
            <Rail label={t('home.continue')}>
              {continueWatching.map((x) => (
                <div role="listitem" key={x.key} className="vod-rail-item">
                  <PosterCard id={x.item.id} title={x.title} meta={x.meta} image={x.item.poster}
                    progress={progressRatio(x.progress)} progressLabel={t('vod.progress')} onSelect={() => navigate(x.route)} />
                  <IconButton icon="close" size="sm" className="vod-rail-remove" data-nav-secondary label={t('home.removeContinue', { title: x.title })}
                    onClick={() => library.removeFromContinue(x.progressId)} />
                </div>
              ))}
            </Rail>
          </section>
        )}

        {/* Search: an explicit button below "Continue watching" (or in its place), never a text field. */}
        <div className="home-search">
          <SearchButton onOpen={() => setSearching(true)} />
        </div>

        <section className="vod-rail" data-nav-section>
          <SectionHeader title={t('home.favouriteChannels')} action={<Button variant="ghost" onClick={() => navigate('/live')}>{t('home.allChannels')}</Button>} />
          {channels.status === 'error' && !channels.data ? (
            <StateView kind="error" compact message={t('home.liveUnavailable')} onRetry={channels.retry} />
          ) : !channels.data ? (
            <Rail label={t('home.favouriteChannels')}>
              {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} width={240} height={135} />)}
            </Rail>
          ) : favouriteChannels.length === 0 ? (
            <p className="inline-note">{t('home.noFavouriteChannels')}</p>
          ) : (
            <Rail label={t('home.favouriteChannels')}>{favouriteChannels.map(channelCard)}</Rail>
          )}
        </section>

        {(!media.data || movies.length > 1) && (
          <MediaRail title={t('home.movies')} items={movies.slice(1, RAIL_SIZE + 1)} loading={!media.data} seeAll={() => navigate('/cinema')}
            onSelect={(m) => navigate(`/cinema?item=${encodeURIComponent(m.id)}`)} />
        )}
        {(!media.data || series.length > 0) && (
          <MediaRail title={t('home.series')} items={series.slice(0, RAIL_SIZE)} loading={!media.data} seeAll={() => navigate('/series')}
            onSelect={(m) => navigate(`/series?item=${encodeURIComponent(m.id)}`)} />
        )}

        {demoShown && (
          <footer className="home-footer">
            <p className="nx-muted">{t('home.footer')}</p>
          </footer>
        )}
      </div>
      <GlobalSearch open={searching} onClose={() => setSearching(false)} query={searchQuery} onQuery={setSearchQuery}
        channels={liveChannels} epg={epg.data} media={catalogue} now={now} />
    </div>
  );
}

function MediaRail({ title, items, loading, onSelect, seeAll }: { title: string; items: MediaItem[]; loading: boolean; onSelect: (m: MediaItem) => void; seeAll: () => void }) {
  const t = useT();
  const lib = useLibrary();
  return (
    <section className="vod-rail" data-nav-section>
      <SectionHeader title={title} action={loading ? undefined : <Button variant="ghost" onClick={seeAll}>{t('home.seeAll')}</Button>} />
      <Rail label={title}>
        {loading
          ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} width={128} height={192} />)
          : items.map((m) => {
            const p = lib.progress[m.id];
            const watched = !!lib.watched[m.id] && !p;
            const meta = cardMeta(m);
            return (
              <div role="listitem" key={m.id}>
                <PosterCard id={m.id} title={m.title} image={m.poster} meta={meta || undefined}
                  progress={p ? progressRatio(p) : undefined} progressLabel={t('vod.progress')}
                  watched={watched} watchedLabel={t('vod.watched')}
                  ariaLabel={[m.title, meta, watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}
                  onSelect={() => onSelect(m)} />
              </div>
            );
          })}
      </Rail>
    </section>
  );
}
