import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatClock, type MediaDetails, type MediaItem } from '@nexus/core';
import { Artwork, Button, primaryImageSrc, sizedArtwork, useLazySrc } from '@nexus/ui';
import { useSourceManager } from '../../data/DataContext';
import { useLibrary } from '../../state/library';
import { useT } from '../../i18n';
import { nextUp, runtime, seasonsOf, shownRating } from '../vodModel';
import { isFavouriteTitle, toggleFavouriteTitle } from '../titleVersions';
import { useActiveVersion } from '../movies/VersionPicker';

/** Auto-advance interval of the carousel (only while the hero is in view, not focused / hovered, and the app is visible). */
export const HERO_INTERVAL_MS = 8000;
/** While the page around the hero scrolls, and for this long after its last scroll, the carousel holds its title. */
export const HERO_SCROLL_PAUSE_MS = 1500;
/** A touch that moves at least this far sideways (and mostly sideways) is a swipe to the next / previous title. */
export const HERO_SWIPE_PX = 48;

/**
 * How the viewer last acted: keys (remote / keyboard) or a pointer (touch / mouse). Before any input, a device with a
 * touch screen counts as pointer-driven. The hero holds its title only for a remote's focus: in the Android app the
 * shell's bridge makes phones "remote likely" too, and the screen's primary control (Play) gets focus on every visit,
 * which on a phone kept the carousel still for good (device test).
 */
let lastInput: 'key' | 'pointer' | undefined;
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => { lastInput = 'key'; }, true);
  document.addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true);
}
/** Tests. */
export function _resetHeroInput(): void { lastInput = undefined; }
const keyDriven = () => {
  if (lastInput) return lastInput === 'key';
  const touch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
    || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  return !touch;
};
/** The first details request waits for the start-up work to settle; later slides ask almost at once. */
const FIRST_DETAILS_DELAY_MS = 1500;
const DETAILS_DELAY_MS = 250;

/** Provider details (backdrop, synopsis, rating, duration) per title, kept for the session. */
const detailsCache = new Map<string, MediaDetails>();
let detailsWarm = false;

/**
 * Extra details of the slide shown (Xtream get_vod_info / get_series_info, cached by the source manager):
 * the backdrop and whatever the catalogue lacks. Only for the current slide, after a short delay, so the
 * hero never adds requests to the app's start-up. Sources without details (M3U, demo) are not asked.
 */
function useHeroDetails(item: MediaItem | undefined): MediaDetails | undefined {
  const sources = useSourceManager();
  const key = item?.sourceId ? `${item.sourceId}\n${item.id}` : '';
  const [details, setDetails] = useState<MediaDetails | undefined>(() => detailsCache.get(key));
  useEffect(() => {
    setDetails(detailsCache.get(key));
    if (!item?.sourceId || !key || detailsCache.has(key) || !/^xt(vod|series):/.test(item.id) || typeof sources?.mediaDetails !== 'function') return;
    let live = true;
    const sourceId = item.sourceId, id = item.id;
    const timer = setTimeout(() => {
      detailsWarm = true;
      sources.mediaDetails(sourceId, id).then((d) => { detailsCache.set(key, d); if (live) setDetails(d); }, () => { /* the catalogue's own fields stay */ });
    }, detailsWarm ? DETAILS_DELAY_MS : FIRST_DETAILS_DELAY_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [key, sources]); // eslint-disable-line react-hooks/exhaustive-deps
  return details;
}

/** Whether any part of the hero is on screen (always true without IntersectionObserver). */
function useInView(ref: RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { const e = entries.at(-1); if (e) setInView(e.isIntersecting); });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return inView;
}

/**
 * True while the page around the hero scrolls (its scroll area or the document, not a rail beside it) and for
 * HERO_SCROLL_PAUSE_MS after the last scroll. A ref, read when the carousel is due to turn: no render per scroll event.
 */
function usePageScrolling(ref: RefObject<HTMLElement | null>): RefObject<boolean> {
  const scrolling = useRef(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = (e: Event) => {
      const root = ref.current, target = e.target;
      if (!root || !(target === document || (target instanceof Node && target !== root && target.contains(root)))) return;
      scrolling.current = true;
      clearTimeout(timer);
      timer = setTimeout(() => { scrolling.current = false; }, HERO_SCROLL_PAUSE_MS);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => { document.removeEventListener('scroll', onScroll, { capture: true }); clearTimeout(timer); };
  }, [ref]);
  return scrolling;
}

/** A decorative full-bleed image that fades in once loaded and disappears if it fails (the layer below stays). */
export function FadeImage({ src, className }: { src: string; className: string }) {
  const lazy = useLazySrc<HTMLDivElement>(src);
  const [loaded, setLoaded] = useState(false);
  return (
    <div ref={lazy.ref} className={className} aria-hidden="true">
      {lazy.src && !lazy.failed && (
        <img src={primaryImageSrc(lazy.src)} alt="" decoding="async" referrerPolicy="no-referrer" className={loaded ? 'is-loaded' : undefined}
          onLoad={() => { lazy.done(); setLoaded(true); }} onError={(e) => { e.currentTarget.hidden = true; lazy.fail(); }} />
      )}
    </div>
  );
}

/**
 * Hero artwork. With a backdrop: full-bleed (right-anchored under the gradients). Poster only: the poster
 * whole and sharp as key art on the right, over a dim enlargement of itself (no blur filter: cheap on TV).
 * Neither: the Carbon placeholder with the title's initials. The backdrop fades in over the poster
 * composition when it arrives, so nothing jumps.
 */
function HeroArt({ item, backdrop }: { item: MediaItem; backdrop?: string }) {
  const poster = sizedArtwork(item.poster, 'poster'); // the key art's own size: one download for both layers
  const back = sizedArtwork(backdrop, 'hero');
  return (
    <div className="home-hero__art" aria-hidden="true">
      {poster && <FadeImage src={poster} className="home-hero__ambient" />}
      <div className="home-hero__keyart">
        <Artwork seed={item.id} title={item.title} image={item.poster} showTitle={false} monogram />
      </div>
      {back && <FadeImage key={back} src={back} className="home-hero__backdrop" />}
    </div>
  );
}

/**
 * The play action of a slide: resume / continue when there is progress, episodes when they are not known yet (or,
 * with `onStart`, Play: the screen loads them and plays the first). A title with language versions plays the version
 * its page would (the viewer's choice, else the one being watched, else the app language's default).
 */
function usePrimaryAction(item: MediaItem, onDetails: (m: MediaItem) => void, onStart?: (m: MediaItem) => void) {
  const t = useT();
  const navigate = useNavigate();
  const lib = useLibrary();
  const v = useActiveVersion(item)?.item ?? item;
  if (item.kind === 'movie') {
    const p = lib.progress[v.id];
    return {
      label: p ? t('vod.resumeAt', { time: formatClock(p.position) }) : t('vod.play'), icon: 'play' as const, disabled: !v.url,
      run: () => navigate(`/player/movie/${encodeURIComponent(v.id)}`),
    };
  }
  const next = nextUp(v, lib);
  if (next.kind === 'none') {
    return onStart ? { label: t('vod.play'), icon: 'play' as const, disabled: false, run: () => onStart(item) }
      : { label: t('home.episodesAction'), icon: 'play' as const, disabled: false, run: () => onDetails(item) };
  }
  const e = next.episode;
  const label = next.kind === 'resume' ? t('vod.resumeEpisode', { s: e.season, e: e.episode, time: formatClock(next.progress.position) })
    : next.kind === 'continue' ? t('vod.continue', { s: e.season, e: e.episode })
      : next.kind === 'again' ? t('vod.watchAgain') : t('vod.play');
  return { label, icon: 'play' as const, disabled: false, run: () => navigate(`/player/episode/${encodeURIComponent(e.id)}`) };
}

/**
 * Home's cinematic hero: a carousel of up to six featured titles from the viewer's own library. Backdrop
 * (or poster key art) under left→right and bottom gradients; kind · "Featured", the title in display type,
 * genre · year · rating · duration, a three-line synopsis, then Play / Resume (gold), Favourite (toggle) and
 * Details (the existing detail sheet). Indicators sit at the right end of the action row: focusing one (remote)
 * or tapping it shows that title. It advances every 8 s only while it is (at least partly) on screen, nothing in it
 * is focused (remote) or hovered, the page is not scrolling and the app is visible. A new title never moves the page
 * or the focus: the hero's height is fixed, and only its picture and text are replaced (the action buttons and the
 * indicators stay, so a focused button keeps the focus). Remote: the hero is one entry block (`data-nav-entry`): Up
 * from the first rail lands on Play, Right from the actions lands on the current indicator; Up from the hero reaches
 * the header.
 */
export function HomeHero({ slides, demo, onDetails, extraActions, onStartSeries }: {
  slides: readonly MediaItem[]; demo?: boolean; onDetails: (m: MediaItem) => void;
  /** More actions after Details for the current slide (Movies: "Add to list"); Home has none. */
  extraActions?: (item: MediaItem) => ReactNode;
  /** A series whose episodes are not known yet: Play asks the screen to load them and play (Series); Home has none. */
  onStartSeries?: (item: MediaItem) => void;
}) {
  const t = useT();
  const lib = useLibrary();
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  /** A finger is on the hero (phones): no auto-advance until it lifts. */
  const [touching, setTouching] = useState(false);
  /** The way the last swipe went: the new title slides in from that side. */
  const [swiped, setSwiped] = useState<'next' | 'prev' | undefined>();
  const rootRef = useRef<HTMLElement>(null);
  /** The touch in progress (start point). */
  const touch = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const swallowClick = useRef(false);
  const count = slides.length;
  const i = count ? index % count : 0;
  const item = slides[i]!;
  const details = useHeroDetails(item);
  const primary = usePrimaryAction(item, onDetails, onStartSeries);
  const inView = useInView(rootRef);
  const scrolling = usePageScrolling(rootRef);

  // Off screen (the viewer is further down) the carousel stops; back on screen, the title shown gets a full interval.
  useEffect(() => {
    if (count < 2 || hovered || touching || !inView) return;
    let id: ReturnType<typeof setTimeout>;
    const turn = () => {
      // The page is moving (a fling, the remote revealing a rail): turn once it has been still for a moment.
      if (scrolling.current) { id = setTimeout(turn, HERO_SCROLL_PAUSE_MS); return; }
      // A remote's focus on the hero holds the title (the viewer is about to press Play); a tapped or auto-focused
      // control on a touch screen does not.
      if (document.visibilityState !== 'visible' || document.querySelector('dialog[open]') || (keyDriven() && rootRef.current?.contains(document.activeElement))) {
        id = setTimeout(turn, HERO_INTERVAL_MS);
        return;
      }
      setSwiped(undefined);
      setIndex((n) => (n + 1) % count);
    };
    id = setTimeout(turn, HERO_INTERVAL_MS);
    return () => clearTimeout(id);
  }, [count, hovered, touching, inView, i, scrolling]);

  // Phones: swipe left / right for the next / previous title (the page still scrolls up and down: touch-action pan-y).
  // A tap on a button stays a tap, and keeps the carousel turning: only the remote's focus (or a mouse over it)
  // holds a title, since a tapped button keeps the focus long after the finger has gone.
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'touch') return;
    touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    setTouching(true);
  };
  const endTouch = (e: PointerEvent<HTMLElement>, cancelled: boolean) => {
    const start = touch.current;
    if (e.pointerType !== 'touch' || !start || start.id !== e.pointerId) return;
    touch.current = undefined;
    setTouching(false);
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (cancelled || count < 2 || Math.abs(dx) < HERO_SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    swallowClick.current = true; // the finger lifted over a button: that is the end of a swipe, not a tap
    setTimeout(() => { swallowClick.current = false; }, 0);
    setSwiped(dx < 0 ? 'next' : 'prev');
    setIndex((n) => (dx < 0 ? n + 1 : n - 1 + count) % count);
  };

  // The next slide's poster is fetched ahead (once the current one had time to load), so it never pops in.
  useEffect(() => {
    const next = count > 1 ? slides[(i + 1) % count] : undefined;
    const src = next ? sizedArtwork(next.poster, 'poster') : undefined;
    if (!src || typeof Image === 'undefined') return;
    const id = setTimeout(() => { const img = new Image(); img.decoding = 'async'; img.src = primaryImageSrc(src); }, 2500);
    return () => clearTimeout(id);
  }, [i, count, slides]);

  const synopsis = item.synopsis?.trim() || details?.synopsis || '';
  const genres = (item.genres.length ? item.genres : details?.genres ?? []).slice(0, 2).join(', ');
  const year = item.year > 0 ? item.year : details?.year ?? 0;
  const rating = shownRating(item.rating ?? details?.rating);
  const seasons = item.kind === 'series' ? seasonsOf(item.episodes).length : 0;
  const length = item.kind === 'movie' ? runtime(item.durationSec || details?.durationSec, t) : seasons ? t('vod.seasons', { count: seasons }) : '';
  const meta = [genres, year ? String(year) : '', length].filter(Boolean);
  const fav = isFavouriteTitle(item, lib.favoriteMedia);

  return (
    <section ref={rootRef} className="home-hero" aria-roledescription={t('home.carousel')} aria-label={t('home.slides')}
      data-nav-scroll-top="" data-nav-entry="" data-swiped={swiped}
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') setHovered(true); }} onPointerLeave={(e) => { if (e.pointerType !== 'touch') setHovered(false); }}
      onPointerDown={onPointerDown} onPointerUp={(e) => endTouch(e, false)} onPointerCancel={(e) => endTouch(e, true)}
      onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); } }}
      onClick={(e) => {
        // A tap on the picture, the title or the synopsis (not on a button) opens the title's details, as on a card.
        if (e.defaultPrevented || (e.target as HTMLElement).closest('button, a, input, [role="button"]')) return;
        onDetails(item);
      }}>
      <HeroArt key={item.id} item={item} backdrop={details?.backdrop} />
      <div className="home-hero__scrim" aria-hidden="true" />
      <div className="home-hero__body" role="group" aria-roledescription={t('home.slideRole')} aria-label={t('home.slide', { n: i + 1, total: count, title: item.title })}>
        {/* Only the text is new per title (it fades / slides in); the buttons below stay, with the focus they hold. */}
        <div className="home-hero__copy" key={`copy:${item.id}`}>
          <p className="home-hero__overline">
            {demo ? t('home.featuredDemo') : <>{item.kind === 'movie' ? t('home.kindMovie') : t('home.kindSeries')}<span aria-hidden="true"> · </span>{t('home.heroFeatured')}</>}
          </p>
          <h1 className="home-hero__title">{item.title}</h1>
          {(meta.length > 0 || rating) && (
            <p className="home-hero__meta">
              {meta.map((m) => <span key={m}>{m}</span>)}
              {/* A provider score ("★ 7.4") in Champagne; an age certificate ("12", "M/16") as an outlined tag. */}
              {rating && <span className={rating.startsWith('★') ? 'home-hero__rating' : 'home-hero__cert'}>{rating}</span>}
            </p>
          )}
          {synopsis && <p className="home-hero__synopsis">{synopsis}</p>}
        </div>
        <div className="home-hero__actions">
          <Button size="lg" icon={primary.icon} data-nav-primary="" data-nav-entry-target="" disabled={primary.disabled} onClick={primary.run}>{primary.label}</Button>
          <Button size="lg" variant="secondary" icon={fav ? 'check' : 'star'} aria-pressed={fav} aria-label={t('vod.favourite')}
            onClick={() => toggleFavouriteTitle(item)}>{fav ? t('detail.inFavourites') : t('vod.favourite')}</Button>
          <Button size="lg" variant="secondary" icon="info" className="home-hero__details" aria-label={t('home.details')} onClick={() => onDetails(item)}>{t('home.details')}</Button>
          {extraActions?.(item)}
        </div>
      </div>
      {count > 1 && (
        <div className="home-hero__dots" role="group" aria-label={t('home.slidesPicker')} data-nav-entry="">
          {slides.map((s, n) => (
            <button key={s.id} type="button" className={`home-hero__dot${n === i ? ' is-active' : ''}`}
              aria-label={t('home.slide', { n: n + 1, total: count, title: s.title })} aria-current={n === i ? 'true' : undefined}
              data-nav-entry-target={n === i ? '' : undefined} onFocus={() => { setSwiped(undefined); setIndex(n); }} onClick={() => { setSwiped(undefined); setIndex(n); }}>
              <span className="home-hero__dot-mark" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
