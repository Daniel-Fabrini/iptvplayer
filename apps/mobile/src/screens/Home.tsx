import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import type { Channel, MediaItem } from '@nexus/core';
import { AppBar, Badge, Button, IconButton, PosterCard, Rail, SectionHeader, Skeleton, StateView } from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { sharedMemo, type SharedValue } from '../data/memo';
import { useSlicedValue } from '../data/idle';
import { library, progressRatio, useLibrary } from '../state/library';
import { toggleFavouriteChannel, useVariantView } from '../state/channelVariants';
import { AddPlaylistPrompt, DemoBadge, useNow } from '../layout/common';
import { useParental } from '../state/parentalPin';
import { setPlaybackList } from '../state/liveContext';
import { useSources } from '../sources/useSources';
import { accountLine, accountView } from '../sources/text';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { useT } from '../i18n';
import { LicenseCard } from '../layout/License';
import { LoadErrorPanel, WelcomePanel, failureCause, ownSources } from '../layout/LibraryStates';
import { reveal } from '../layout/remoteNavigation';
import { cardMeta, cardScore, isDemoMedia, runtime } from './vodModel';
import { titleIds, titleProgress, titleWatched, titleWatchedMap, visibleTitles } from './titleVersions';
import { HomeHero } from './home/HomeHero';
import { SportsHomeRail } from './sports/SportsHomeRail';
import { prepareCatalogueScreens } from './movies/catalogueData';
import {
  becauseYouWatched, becauseYouWatchedSteps, channelsByKeys, continueWatching, heroSlides, recommendedForYouSteps, topFeatured, viewHistory, type ContinueEntry,
} from './home/homeModel';
import './vod.css';
import './home/home.css';

const RAIL_SIZE = 16;
const NONE: MediaItem[] = [];
const HOUR = 3_600_000;
const NO_HISTORY: ReturnType<typeof viewHistory> = [];
interface Recommendations { because: ReturnType<typeof becauseYouWatched>; forYou: MediaItem[] }

/**
 * The control that opened a title's details page (which lives in Movies / Series): Back to Home puts focus on it again.
 * A rail card is named by its rail's label and position (the hero's Details button by its class).
 */
type HomeReturn = { rail: string; index: number } | { details: true };
let homeReturn: HomeReturn | undefined;
function openerOf(el: Element | null): HomeReturn | undefined {
  if (!el) return undefined;
  if (el.closest('.home-hero__details')) return { details: true };
  const rail = el.closest<HTMLElement>('.nx-rail[aria-label]');
  const item = el.closest('[role="listitem"]');
  if (!rail || !item) return undefined;
  return { rail: rail.getAttribute('aria-label')!, index: Array.prototype.indexOf.call(rail.children, item) };
}
function findOpener(r: HomeReturn): HTMLElement | null {
  if ('details' in r) return document.querySelector<HTMLElement>('#main .home-hero__details');
  const rail = [...document.querySelectorAll<HTMLElement>('#main .nx-rail[aria-label]')].find((x) => x.getAttribute('aria-label') === r.rail);
  return rail?.children[r.index]?.querySelector<HTMLElement>('button') ?? null;
}

const isDemoChannel = (c: Channel) => !c.sourceId || c.sourceId === DEMO_SOURCE_ID;

/**
 * True once the first frame of the screen has been painted: the rails below the fold that need a pass
 * over the whole catalogue (recommendations) are computed then, never on the start-up path.
 */
function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setReady(true), 32);
    return () => clearTimeout(id);
  }, []);
  return ready;
}

/**
 * Home ("For you" / "Para si"): only real, useful content from the viewer's own sources. A cinematic hero
 * carousel of featured titles, then rails that appear only when they have something: Continue watching,
 * Favourite channels, Featured movies and series, and recommendations from the viewer's own history
 * ("Because you watched …", "Recommended for you", recently watched channels). Once they have a source
 * of their own, the fictional demo catalogue is never shown. Adult and PIN-locked content stays out.
 * Films open their details page in Movies (`/cinema?item=`), series theirs in Series (`/series?item=`).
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
  const ready = useAfterFirstPaint();
  const [params] = useSearchParams();
  const { sources } = useSources();
  // Sources whose provider account is expired: one discreet line each, so empty lists are explained.
  const expiredSources = (sources ?? []).filter((x) => x.enabled && x.id !== DEMO_SOURCE_ID && accountView(x)?.state === 'expired');

  const ownSource = !!sources?.some((s) => s.enabled && s.id !== DEMO_SOURCE_ID)
    || !!media.data?.some((m) => !isDemoMedia(m))
    || !!channels.data?.some((c) => !isDemoChannel(c));

  // One item per title: language versions ("Filme (Dublado)" / "(Legendado)") gathered in the profile's catalogue
  // (adult entries kept apart and hidden until unlocked). Gathered once per catalogue, shared with Movies, Series and
  // Search (titleVersions `visibleTitles`), so coming back to Home does not gather it again.
  const catalogue = useMemo(() => visibleTitles(media.data ?? NONE, { adultUnlocked: par.adultUnlocked, hideDemo: ownSource }), [media.data, ownSource, par.adultUnlocked]);
  const movies = useMemo(() => visibleTitles(media.data ?? NONE, { kind: 'movie', adultUnlocked: par.adultUnlocked, hideDemo: ownSource }), [media.data, ownSource, par.adultUnlocked]);
  const series = useMemo(() => visibleTitles(media.data ?? NONE, { kind: 'series', adultUnlocked: par.adultUnlocked, hideDemo: ownSource }), [media.data, ownSource, par.adultUnlocked]);
  // Adult channels (until unlocked) and channels locked with the parental PIN never appear on Home.
  const liveChannels = useMemo(
    () => (channels.data ?? []).filter((c) => (!ownSource || !isDemoChannel(c)) && !par.restricted(c)),
    [channels.data, ownSource, par],
  );
  const demoShown = catalogue.some(isDemoMedia) || liveChannels.some(isDemoChannel);

  // Passes over the whole catalogue are kept across visits (data/memo), with everything they read as dependencies.
  // "Finished titles last", whichever version of a title was watched.
  const watchedTitles = sharedMemo('home:watched', [lib.watched, catalogue], () => titleWatchedMap(lib.watched, catalogue));
  const slides = sharedMemo('home:hero', [movies, series, watchedTitles], () => heroSlides(movies, series, { watched: watchedTitles }));
  const continuing = sharedMemo('home:continuing', [catalogue, lib.progress, lib.watched], () => continueWatching(catalogue, { progress: lib.progress, watched: lib.watched }));
  // "Hide duplicate channels": a channel favourited (or watched) in several versions shows once, as its listed version.
  const channelView = useVariantView(liveChannels);
  const favouriteChannels = useMemo(() => channelsByKeys(channelView.list, channelView.mapKeys(lib.favoriteChannels)), [channelView, lib.favoriteChannels]);
  // The rails list the featured titles in full (the hero only showcases a few of them).
  const featuredMovies = sharedMemo('home:featuredMovies', [movies, watchedTitles], () => topFeatured(movies, RAIL_SIZE, { watched: watchedTitles }));
  const featuredSeries = sharedMemo('home:featuredSeries', [series, watchedTitles], () => topFeatured(series, RAIL_SIZE, { watched: watchedTitles }));
  // Recommendations: from the viewer's own history only (no history → no rail), after the first paint. They score the
  // whole catalogue, so they are computed in idle slices (data/idle; below the fold, they show once ready) and kept
  // across visits within the same hour, as they weigh the time of day (a screen kept them for its whole visit before).
  const history = ready ? sharedMemo('home:history', [catalogue, lib.progress, lib.watched], () => viewHistory(catalogue, { progress: lib.progress, watched: lib.watched })) : NO_HISTORY;
  const hour = Math.floor(now / HOUR);
  const recsValue = useMemo((): SharedValue<Recommendations> | undefined => (history.length ? {
    slot: 'home:recommendations', deps: [history, catalogue, hour],
    *steps(slice) {
      const because = yield* becauseYouWatchedSteps(history, catalogue, { now, limit: RAIL_SIZE }, slice);
      const forYou = yield* recommendedForYouSteps(history, catalogue, { now, limit: RAIL_SIZE, skip: new Set(because?.items.map((m) => m.id)) }, slice);
      return { because, forYou };
    },
  } : undefined), [history, catalogue]); // eslint-disable-line react-hooks/exhaustive-deps
  const recs = useSlicedValue(recsValue).value;
  const because = recs?.because;
  const forYou = recs?.forYou ?? NONE;
  const recentChannels = useMemo(() => (ready ? channelsByKeys(channelView.list, channelView.mapKeys(lib.recentChannels)).slice(0, RAIL_SIZE) : []), [ready, channelView, lib.recentChannels]);
  // Once Home is shown, what Filmes and Séries compute on their first visit is computed ahead, in idle slices that
  // give way to any key press (catalogueData): their first visit opens as fast as the next ones.
  useEffect(() => { if (ready && media.data?.length) prepareCatalogueScreens(media.data); }, [ready, media.data]);

  // A title opens its full details page (films in Movies, Module 3; series in Series, Module 4). Back returns here,
  // focus on the card or button that opened it. An old `/home?item=` link goes to that page.
  const selectedId = params.get('item');
  const selected = selectedId ? catalogue.find((m) => m.id === selectedId) ?? catalogue.find((m) => !!m.versions && titleIds(m).includes(selectedId)) : undefined;
  const detailsRoute = (m: MediaItem) => `${m.kind === 'movie' ? '/cinema' : '/series'}?item=${encodeURIComponent(m.id)}`;
  // Set by this Home when it opens a title: the restore below belongs to the Home that Back brings, never to this
  // one on its way out (its first load is a POP too, and a late re-render — the rails after the first paint — used
  // to consume the opener before the details page replaced it, so Back found nothing to restore).
  const leaving = useRef(false);
  const openDetails = (m: MediaItem) => { homeReturn = openerOf(document.activeElement); leaving.current = true; navigate(detailsRoute(m)); };

  const playChannel = (c: Channel) => { setPlaybackList(null); navigate(`/player/live/${encodeURIComponent(c.key)}`); };

  // Back from a title's details page: focus returns to what opened it (the rails below the fold come a frame later).
  const navType = useNavigationType();
  useLayoutEffect(() => {
    const r = homeReturn;
    if (!r || navType !== 'POP' || !media.data || leaving.current) return;
    const el = findOpener(r);
    if (!el && !ready) return;
    homeReturn = undefined;
    const main = document.getElementById('main');
    if (!el || !main) return;
    el.focus({ preventScroll: true });
    reveal(main, el);
  }, [ready, media.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = demoShown ? <div className="home-top"><AppBar trailing={<DemoBadge />} /></div> : null;

  // An empty library is not a failure: without a source of their own the viewer is welcomed; a
  // source that exists but failed to load gets the cause and the ways out (nothing was deleted).
  const noOwnSource = !!sources && ownSources(sources).length === 0;
  const loadFailed = media.status === 'error' && !media.data;
  const welcome = noOwnSource && !!media.data && catalogue.length === 0 && !!channels.data && liveChannels.length === 0;
  if (loadFailed) {
    return (
      <div className="screen screen--home home-state"><LicenseCard />
        {noOwnSource ? <div className="home-welcome"><WelcomePanel /></div> : <LoadErrorPanel cause={failureCause(media.error, sources)} onRetry={() => { media.retry(); channels.retry(); epg.retry(); }} />}
      </div>
    );
  }
  if (welcome) {
    return <div className="screen screen--home home-state"><LicenseCard /><div className="home-welcome"><WelcomePanel /></div></div>;
  }
  if (selected) return <Navigate to={detailsRoute(selected)} replace />;

  return (
    <div className="screen screen--home">
      {header}

      {!media.data ? (
        <div className="home-hero home-hero--loading" role="status" aria-label={t('common.loading')}><Skeleton height="100%" radius={0} /></div>
      ) : slides.length ? (
        <HomeHero slides={slides} demo={slides.some(isDemoMedia)} onDetails={openDetails} />
      ) : (
        <section className="home-empty-hero" aria-label={t('home.emptyBadge')} data-nav-scroll-top>
          <div className="home-empty-hero__content">
            <Badge tone="neutral">{t('home.emptyBadge')}</Badge>
            <h2 className="nx-title1">{t('home.emptyTitle')}</h2>
            <p className="nx-muted">{t('home.emptyText')}</p>
            <div className="row wrap">
              <Button size="lg" data-nav-primary onClick={() => navigate('/sources')}>{t('home.manageSources')}</Button>
              <Button size="lg" variant="secondary" onClick={() => navigate('/live')}>{t('home.openLive')}</Button>
            </div>
          </div>
        </section>
      )}

      <div className="home-sections">
        <LicenseCard />
        {expiredSources.map((s) => (
          <section key={s.id} className="license-card license-card--compact account-expired" role="status" data-nav-section>
            <p className="license-card__title">{s.name} · {accountLine(s, t)}</p>
            <Button variant="secondary" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}>{t('fault.actionSources')}</Button>
          </section>
        ))}
        <AddPlaylistPrompt />

        {continuing.length > 0 && <ContinueRail entries={continuing} />}

        {favouriteChannels.length > 0 ? (
          <ChannelRail title={t('home.favouriteChannels')} channels={favouriteChannels} now={now} onPlay={playChannel} removable={(c) => toggleFavouriteChannel(channelView.groupOf(c.key), c.key)}
            action={<Button variant="ghost" onClick={() => navigate('/live')}>{t('home.allChannels')}</Button>} />
        ) : channels.status === 'error' && !channels.data && lib.favoriteChannels.length > 0 ? (
          <section className="vod-rail" data-nav-section>
            <SectionHeader title={t('home.favouriteChannels')} />
            <StateView kind="error" compact message={t('home.liveUnavailable')} onRetry={channels.retry} />
          </section>
        ) : null}

        {!media.data ? (
          <section className="vod-rail" aria-hidden="true">
            <SectionHeader title={t('home.featuredMovies')} />
            <Rail label={t('home.featuredMovies')}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="home-skeleton-poster" />)}</Rail>
          </section>
        ) : (<>
          {featuredMovies.length > 0 && <MediaRail title={t('home.featuredMovies')} items={featuredMovies} onSelect={openDetails} seeAll={() => navigate('/cinema')} />}
          {featuredSeries.length > 0 && <MediaRail title={t('home.featuredSeries')} items={featuredSeries} onSelect={openDetails} seeAll={() => navigate('/series')} />}
          {because && because.items.length >= 3 && <MediaRail title={t('home.becauseYouWatched', { title: because.anchor.title })} items={because.items} onSelect={openDetails} />}
          {forYou.length >= 3 && <MediaRail title={t('home.forYouPicks')} items={forYou} onSelect={openDetails} />}
        </>)}
        {recentChannels.length >= 2 && <ChannelRail title={t('home.recentChannels')} channels={recentChannels} now={now} onPlay={playChannel} />}
        {/* Module 6: live / starting-soon sports from the guide; read only once Home is painted and idle. */}
        {media.data && <SportsHomeRail ready={ready} />}

        {demoShown && (
          <footer className="home-footer">
            <p className="nx-muted">{t('home.footer')}</p>
          </footer>
        )}
      </div>

    </div>
  );
}

/** Continue watching: landscape cards with progress, time left and S·E for episodes; OK resumes. */
function ContinueRail({ entries }: { entries: readonly ContinueEntry[] }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <section className="vod-rail home-rail home-rail--continue" data-nav-section>
      <SectionHeader title={t('home.continue')} />
      <Rail label={t('home.continue')}>
        {entries.map((x) => {
          const left = t('vod.timeLeft', { time: runtime(Math.max(60, x.remaining), t) });
          const meta = x.episode ? `${t('vod.episodeCode', { s: x.episode.season, e: x.episode.episode })} · ${left}` : left;
          return (
            <div role="listitem" key={x.key} className="vod-rail-item">
              <PosterCard id={x.episode?.id ?? x.item.id} shape="landscape" title={x.item.title} meta={meta} image={x.episode?.thumbnail || x.item.poster}
                progress={progressRatio(x.progress)} progressLabel={t('vod.progress')} onSelect={() => navigate(x.route)} />
              <IconButton icon="close" size="sm" className="vod-rail-remove" data-nav-secondary label={t('home.removeContinue', { title: x.item.title })}
                onClick={() => library.removeFromContinue(x.progressId)} />
            </div>
          );
        })}
      </Rail>
    </section>
  );
}

/** Channels: logo, what is on now with its live progress (red); OK plays (outside any list scope). */
function ChannelRail({ title, channels, now, onPlay, removable, action }: { title: string; channels: readonly Channel[]; now: number; onPlay: (c: Channel) => void; removable?: (c: Channel) => void; action?: React.ReactNode }) {
  const t = useT();
  const epg = useEpg();
  return (
    <section className="vod-rail home-rail home-rail--channels" data-nav-section>
      <SectionHeader title={title} action={action} />
      <Rail label={title}>
        {channels.map((c) => {
          const nn = epg.data ? epg.data.nowNext(c.epgId, now) : undefined;
          return (
            <div role="listitem" key={c.key} className="vod-rail-item">
              <PosterCard id={c.key} shape="landscape" title={c.name} image={c.logo} logo meta={nn?.now?.title ?? (c.group || undefined)}
                progress={nn?.progress} progressTone="live" progressLabel={t('common.progress')} badge={<Badge tone="live">{t('home.live')}</Badge>} onSelect={() => onPlay(c)} />
              {removable && (
                <IconButton icon="close" size="sm" className="vod-rail-remove" data-nav-secondary label={t('home.removeFavouriteChannel', { title: c.name })}
                  onClick={() => removable(c)} />
              )}
            </div>
          );
        })}
      </Rail>
    </section>
  );
}

/** Posters (films / series): OK opens the title's details page. */
function MediaRail({ title, items, onSelect, seeAll }: { title: string; items: readonly MediaItem[]; onSelect: (m: MediaItem) => void; seeAll?: () => void }) {
  const t = useT();
  const lib = useLibrary();
  return (
    <section className="vod-rail home-rail" data-nav-section>
      <SectionHeader title={title} action={seeAll ? <Button variant="ghost" onClick={seeAll}>{t('home.seeAll')}</Button> : undefined} />
      <Rail label={title}>
        {items.map((m) => {
          // A title with language versions: its latest resume point / watched mark, whichever version.
          const p = titleProgress(m, lib)?.progress;
          const watched = titleWatched(m, lib) && !p;
          const meta = cardMeta(m);
          const score = cardScore(m);
          return (
            <div role="listitem" key={m.id}>
              <PosterCard id={m.id} title={m.title} image={m.poster} meta={meta || undefined} rating={score}
                progress={p ? progressRatio(p) : undefined} progressLabel={t('vod.progress')}
                watched={watched} watchedLabel={t('vod.watched')}
                ariaLabel={[m.title, meta, score ? `${t('movies.rating')} ${score}` : '', watched ? t('vod.watched') : ''].filter(Boolean).join(', ')}
                onSelect={() => onSelect(m)} />
            </div>
          );
        })}
      </Rail>
    </section>
  );
}
