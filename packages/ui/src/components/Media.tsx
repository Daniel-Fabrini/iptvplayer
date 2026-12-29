import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { isImageFailed, sizedArtwork, useLazySrc } from './lazyImage';

export { sizedArtwork, useLazySrc, isImageLoaded, isImageFailed, markImageFailed } from './lazyImage';

let imageRetry: ((src: string) => readonly string[]) | undefined;
/**
 * Second chance for artwork that fails to load directly (e.g. an http:// logo the WebView upgrades to
 * https, or a server that rejects the WebView). The app sets this to route through the native shell.
 */
export function setImageRetry(fn: ((src: string) => readonly string[]) | undefined) { imageRetry = fn; }

let imagePrimary: ((src: string) => string) | undefined;
/**
 * First URL actually requested for remote artwork (lazyImage stays keyed by the original URL). The Android
 * app maps http:// art to the native shell so the WebView never tries its slow mixed-content https upgrade.
 */
export function setImagePrimary(fn: ((src: string) => string) | undefined) { imagePrimary = fn; }
/** URL to put in <img src> for the original artwork URL `src`. */
export const primaryImageSrc = (src: string): string => imagePrimary?.(src) ?? src;

/** Next URL to try after `img` failed, or undefined when every alternative was tried. */
function nextCandidate(img: HTMLImageElement, original: string): string | undefined {
  const list = imageRetry?.(original) ?? [];
  const i = Number(img.dataset.attempt ?? 0);
  if (i >= list.length) return undefined;
  img.dataset.attempt = String(i + 1);
  return list[i];
}

/** onError handler: retry once through `imageRetry`, then hide the image (the monogram shows). */
function retryOrHide(e: { currentTarget: HTMLImageElement }) {
  const img = e.currentTarget;
  const alt = nextCandidate(img, img.dataset.original ?? img.getAttribute('src') ?? '');
  if (alt) img.src = alt; else img.hidden = true;
}
import { useUiStrings } from './Strings';
import { ProgressBar, Badge } from './Feedback';

/** Deterministic hash for generated artwork. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Placeholder tones: the design system's Carbon (elevated #1C1C1C / #242424 down to Obsidian), a touch
// warmer or cooler per title so a rail of placeholders is not one flat block. Champagne initials sit on top.
const TONES = [
  ['#242424', '#0E0E0E'], ['#22201C', '#0D0C0B'], ['#1C1C1C', '#0B0B0B'], ['#25221D', '#0F0E0C'],
  ['#1F1F1F', '#0C0C0C'], ['#211F1B', '#0E0D0C'],
] as const;

export interface ArtworkProps {
  seed: string;
  title: string;
  shape?: 'poster' | 'landscape' | 'square' | 'round';
  showTitle?: boolean;
  className?: string;
  /** Provider artwork; the generated PIPO artwork stays underneath as placeholder and fallback. */
  /** `image` is a logo: shown whole, centred on the artwork, not cropped to fill. */
  logo?: boolean;
  image?: string;
  /** Draws the title's initials as the placeholder (used when the title is already shown next to the art). */
  monogram?: boolean;
  /** Shown (dimmed, `nx-art--fallback`) when `image` is missing or fails after the retry chain. */
  fallbackImage?: string;
}

/** Country prefix of an IPTV name ("PT:", "PT |", "[PT]", "|PT|", "PT ▎", "PT - "): upper-case codes only ("Up: …" is a title). */
const NAME_PREFIX = /^\s*[[(|]?\s*[A-Z]{2,3}\s*(?:[\])|:▎•]|\s[|\-–])\s*/;
/** Country suffix ("Canal+ Sport (FR)", "RTP 1 [PT]"). */
const NAME_SUFFIX = /\s*[([]\s*[A-Z]{2,3}\s*[)\]]\s*$/;
/** Quality, codec and copy tags that are not part of a name ("HD", "FHD", "4K", "H265", "1080p", "VIP"…). */
const NAME_TAG = /^(?:4k|8k|uhd|fhd|fullhd|hd|sd|hq|lq|hevc|h26[45]|x26[45]|2160p?|1080[pi]?|720p?|576[pi]?|480p?|50fps|60fps|hdr|hdr10|backup|alt|raw|vip|multi|multiaudio)$/i;
const ARTICLE = /^(the|a|an|o|os|as|um|uma|le|la|les|el|los|las|der|die|das)$/i;
const nameWords = (s: string) => s
  .replace(/[¹²³⁰-⁹]+/g, ' ').replace(/\bh\.(26[45])\b/gi, 'h$1').replace(/\bfull\s+hd\b/gi, 'fullhd')
  .replace(/[^\p{L}\p{N} ]+/gu, ' ').trim().split(/\s+/).filter(Boolean);

/**
 * "The Gilded Hour" → "GH"; up to two letters/digits, articles skipped when there are more words. IPTV names
 * lose their country prefix / suffix and quality tags first: "PT: Mock Aurora Generalistas 1 HD" → "MA",
 * "PT | RTP 1 FHD" → "R1", "[PT] SIC Notícias HD" → "SN". A name made only of such parts keeps them.
 */
export function initials(title: string): string {
  const bare = title.replace(NAME_PREFIX, '').replace(NAME_SUFFIX, '');
  const all = nameWords(bare.trim() ? bare : title);
  const named = all.filter((w) => !NAME_TAG.test(w));
  const words = named.length ? named : all;
  const main = words.length > 2 ? words.filter((w) => !ARTICLE.test(w)) : words;
  return (main.length ? main : words).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
}

/**
 * Generated placeholder artwork. Real artwork comes from source metadata (tvg-logo, Xtream cover)
 * or licensed metadata providers — the demo deliberately ships no third-party images.
 */
export function Artwork({ seed, title, shape = 'poster', showTitle = true, className = '', image, monogram = false, logo = false, fallbackImage }: ArtworkProps) {
  const h = hashString(seed);
  const [a, b] = TONES[h % TONES.length]!;
  const angle = 120 + (h % 90);
  const variant = (h >> 4) % 3;
  const size = (u: string | undefined) => (u && /^https?:\/\//i.test(u) ? sizedArtwork(u, logo ? 'logo' : shape === 'landscape' ? 'backdrop' : 'poster') : undefined);
  const own = size(image);
  const fallback = size(fallbackImage);
  const [failedOwn, setFailedOwn] = useState<string | undefined>();
  const usingFallback = !!fallback && (!own || failedOwn === own || isImageFailed(own)) && fallback !== own;
  const remote = usingFallback ? fallback : own;
  const lazy = useLazySrc<HTMLDivElement>(remote, { small: logo });
  return (
    <div ref={lazy.ref} className={`nx-art nx-art--${shape} nx-art--v${variant}${usingFallback ? ' nx-art--fallback' : ''} ${className}`} style={{ background: `linear-gradient(${angle}deg, ${a}, ${b})` }} aria-hidden="true">
      <span className="nx-art__geo" />
      {showTitle && <span className="nx-art__title">{title}</span>}
      {!showTitle && monogram && <span className="nx-art__mono">{initials(title)}</span>}
      {logo && lazy.src && (
        <img className="nx-art__logo-bg" src={primaryImageSrc(lazy.src)} data-original={lazy.src} alt="" decoding="async" referrerPolicy="no-referrer" onError={retryOrHide} />
      )}
      {lazy.src && (
        <img key={lazy.src} className={logo ? 'nx-art__img nx-art__img--logo' : 'nx-art__img'} src={primaryImageSrc(lazy.src)} data-original={lazy.src} alt="" decoding="async" referrerPolicy="no-referrer"
          onLoad={lazy.done} onError={(e) => {
            retryOrHide(e);
            if (!e.currentTarget.hidden) return;
            lazy.fail();
            if (!usingFallback && fallback && own) { e.currentTarget.hidden = false; setFailedOwn(own); }
          }} />
      )}
    </div>
  );
}

export interface PosterCardProps {
  id: string;
  title: string;
  meta?: string;
  progress?: number;
  /** 'live': the progress is a programme on air now (discreet red); default Champagne (watch progress). */
  progressTone?: 'default' | 'live';
  /** poster 2:3 · landscape 16:9 · round (people, profiles). */
  shape?: 'poster' | 'landscape' | 'round';
  badge?: ReactNode;
  onSelect?: () => void;
  /** `image` is a channel logo (see Artwork). */
  logo?: boolean;
  image?: string;
  /** Accessible name of the progress bar (translated by the app). */
  progressLabel?: string;
  /** Shows a watched tick on the artwork; `watchedLabel` is its accessible text. */
  watched?: boolean;
  watchedLabel?: string;
  /** The provider's score out of 10 ("7.4"): a gold star and the score in the artwork's top-right corner. */
  rating?: string;
  /** Overrides the button's accessible name (default: "title, meta"). */
  ariaLabel?: string;
}

/**
 * Poster / landscape card. The title is drawn once, under the artwork; the placeholder behind
 * missing or failed provider artwork shows the title's initials, never a fake poster.
 */
export function PosterCard({ id, title, meta, progress, progressTone, shape = 'poster', badge, onSelect, image, logo, progressLabel, watched, watchedLabel, ariaLabel, rating }: PosterCardProps) {
  const strings = useUiStrings();
  return (
    <button type="button" className={`nx-card nx-card--${shape}`} onClick={onSelect} aria-label={ariaLabel ?? (meta ? `${title}, ${meta}` : title)}>
      <span className="nx-card__media">
        <Artwork seed={id} title={title} shape={shape} image={image} logo={logo} showTitle={false} monogram />
        {badge && <span className="nx-card__badge">{badge}</span>}
        {(watched || rating) && (
          <span className="nx-card__corner">
            {watched && <span className="nx-card__watched" role="img" aria-label={watchedLabel ?? strings.watched}><Icon name="check" size={14} /></span>}
            {/* Decorative: the score is part of the card's accessible name (the app adds it to ariaLabel). */}
            {rating && <span className="nx-card__rating" aria-hidden="true"><Icon name="star" size={12} filled />{rating}</span>}
          </span>
        )}
        {progress !== undefined && progress > 0 && <ProgressBar value={progress} label={progressLabel ?? strings.watched} className="nx-card__progress" tone={progressTone} />}
      </span>
      <span className="nx-card__title">{title}</span>
      {meta && <span className="nx-card__meta">{meta}</span>}
    </button>
  );
}

export function ChannelLogo({ name, src, size = 44 }: { name: string; src?: string; size?: number }) {
  const mono = initials(name);
  // A logo URL that fails to load shows the initials, never the browser's broken-image icon. Failures are
  // remembered for the session (lazyImage), so a dead logo is not requested again on every scroll.
  // The initials are drawn while the logo loads (no empty tile while waiting) and whenever it fails; once it has
  // loaded they are hidden, so a logo with transparent parts never shows them through it (plates that are
  // themselves translucent, e.g. over Sports artwork).
  const [, setFailed] = useState<string | undefined>();
  const [shown, setShown] = useState<string | undefined>();
  const lazy = useLazySrc<HTMLSpanElement>(src, { small: true });
  const covered = !!src && !lazy.failed && !!lazy.src && shown === lazy.src;
  return (
    <span ref={lazy.ref} className="nx-logo" style={{ width: size, height: size }} aria-hidden="true">
      <span className={covered ? 'nx-logo__mono is-covered' : 'nx-logo__mono'}>{mono}</span>
      {src && !lazy.failed && lazy.src && (
        <img key={lazy.src} className={shown === lazy.src ? 'is-loaded' : undefined} src={primaryImageSrc(lazy.src)} alt="" width={size} height={size} decoding="async" referrerPolicy="no-referrer"
          onLoad={() => { lazy.done(); setShown(lazy.src); }}
          onError={(e) => { const alt = nextCandidate(e.currentTarget, src); if (alt) e.currentTarget.src = alt; else { lazy.fail(); setFailed(src); } }} />
      )}
    </span>
  );
}

export interface ChannelRowProps {
  number?: number;
  name: string;
  logo?: string;
  nowTitle?: string;
  nextTitle?: string;
  timeRange?: string;
  progress?: number;
  favorite?: boolean;
  active?: boolean;
  /** The stream failed the last time it was played (channel health). */
  unavailable?: boolean;
  /** Short provenance tag, e.g. "Demo" for fictional channels shown next to real ones. */
  tag?: string;
  onSelect?: () => void;
  onToggleFavorite?: () => void;
  locked?: boolean;
  onToggleLock?: () => void;
}

export function ChannelRow({ number, name, logo, nowTitle, nextTitle, timeRange, progress, favorite, active, unavailable, tag, onSelect, onToggleFavorite, locked, onToggleLock }: ChannelRowProps) {
  const strings = useUiStrings();
  return (
    <div className={`nx-channel${active ? ' is-active' : ''}${unavailable ? ' is-unavailable' : ''}`}>
      <button type="button" className="nx-channel__main" onClick={onSelect} aria-label={`${name}${tag ? ` (${tag})` : ''}${unavailable ? `, ${strings.unavailableLastTime}` : ''}${nowTitle ? `, ${strings.nowPlaying(nowTitle)}` : ''}`}>
        {number !== undefined && <span className="nx-channel__num">{number}</span>}
        <ChannelLogo name={name} src={logo} />
        <span className="nx-channel__text">
          <span className="nx-channel__name">{name}{tag && <span className="nx-channel__tag">{tag}</span>}{unavailable && <span className="nx-channel__warn"><Icon name="signalOff" size={14} /> {strings.unavailable}</span>}</span>
          {nowTitle && <span className="nx-channel__now">{nowTitle}{timeRange && <em> · {timeRange}</em>}</span>}
          {progress !== undefined && <ProgressBar value={progress} label={strings.programmeProgress} className="nx-channel__progress" tone="live" />}
          {nextTitle && <span className="nx-channel__next">{strings.upNext(nextTitle)}</span>}
        </span>
      </button>
      {onToggleLock && (
        <button type="button" className={`nx-channel__fav${locked ? ' is-active' : ''}`} aria-pressed={!!locked}
          aria-label={locked ? strings.unlock(name) : strings.lock(name)} onClick={onToggleLock}>
          <Icon name={locked ? "lock" : "lockOpen"} size={18} />
        </button>
      )}
      {onToggleFavorite && (
        <button type="button" className={`nx-channel__fav${favorite ? ' is-active' : ''}`} aria-pressed={favorite}
          aria-label={favorite ? strings.removeFavorite(name) : strings.addFavorite(name)} onClick={onToggleFavorite}>
          <Icon name="star" size={20} filled={favorite} />
        </button>
      )}
    </div>
  );
}

/** First letter (or digit) of a name, upper-cased in the given locale; '?' when there is none. */
export function avatarInitial(name: string, locale?: string): string {
  const m = name.match(/[\p{L}\p{N}]/u);
  return m ? m[0].toLocaleUpperCase(locale) : '?';
}

export interface AvatarProps {
  name: string;
  size?: number;
  /** Optional picture; the initial shows underneath until it loads (and if it fails). */
  image?: string;
  /** Champagne ring: the active profile. */
  ring?: boolean;
  className?: string;
}

/**
 * Round profile avatar: the name's initial on Carbon (decorative: the control around it carries the name).
 * A picture covers the initial once it has loaded; while it loads, and if it fails, the initial shows.
 */
export function Avatar({ name, size = 36, image, ring, className = '' }: AvatarProps) {
  const [shown, setShown] = useState<string | undefined>();
  return (
    <span className={`nx-avatar${ring ? ' nx-avatar--ring' : ''} ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.44) }} aria-hidden="true">
      <span className="nx-avatar__initial">{avatarInitial(name)}</span>
      {image && <img key={image} src={primaryImageSrc(image)} alt="" referrerPolicy="no-referrer" className={shown === image ? 'is-loaded' : undefined}
        onLoad={() => setShown(image)} onError={(e) => { e.currentTarget.hidden = true; }} />}
    </span>
  );
}

export function SectionHeader({ title, action, overline }: { title: string; overline?: string; action?: ReactNode }) {
  return (
    <div className="nx-section-header">
      <div>
        {overline && <p className="nx-overline">{overline}</p>}
        <h2 className="nx-title2">{title}</h2>
      </div>
      {action}
    </div>
  );
}

/** Horizontal, snap-scrolling content rail. */
export function Rail({ children, label }: { children: ReactNode; label: string }) {
  return <div className="nx-rail" data-nav-zone="rail" role="list" aria-label={label}>{children}</div>;
}

export interface HeroProps {
  id: string;
  overline?: string;
  title: string;
  meta?: string;
  synopsis?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  /** Provider artwork (cover/backdrop); generated artwork otherwise. */
  image?: string;
}

export function Hero({ id, overline, title, meta, synopsis, badge, actions, image }: HeroProps) {
  return (
    <section className="nx-hero" aria-label={title}>
      <Artwork seed={id} title={title} shape="landscape" showTitle={false} monogram className="nx-hero__art" image={image} />
      <div className="nx-hero__scrim" />
      <div className="nx-hero__body">
        {badge}
        {overline && <p className="nx-overline">{overline}</p>}
        <h1 className="nx-display">{title}</h1>
        {meta && <p className="nx-hero__meta">{meta}</p>}
        {synopsis && <p className="nx-hero__synopsis">{synopsis}</p>}
        {actions && <div className="nx-hero__actions">{actions}</div>}
      </div>
    </section>
  );
}

export { Badge };
