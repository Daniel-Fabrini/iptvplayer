import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Artwork loading for long grids and lists on TV boxes.
 *
 * `loading="lazy"` alone starts loading every image within ~1250–2500 px of the viewport (Chromium's
 * threshold), so holding Down in a poster grid fetched and decoded hundreds of full-size posters at
 * once and the D-pad stalled. Here an image gets its `src` only when its card is within MARGIN of the
 * viewport, and at most MAX_ACTIVE images load at a time; while waiting, the newest request goes first
 * (the cards the viewer just reached), and requests for cards that scrolled away are dropped.
 */
const MAX_ACTIVE = 6;
const MARGIN = '240px';
/**
 * A slot is given back after this long even if the image never fired load/error: a few provider image
 * requests that hang (slow artwork servers) otherwise held all MAX_ACTIVE slots forever and every image after
 * them — e.g. episodes 13+ in a series sheet — stayed a placeholder. The image keeps loading in the background.
 */
export const SLOT_TIMEOUT_MS = 6000;
/** Small images (channel logos, cast photos) are a few KB: one that takes longer than this is on a dead host. */
export const SMALL_SLOT_TIMEOUT_MS = 2500;
/**
 * At most this many slots per host while images from other hosts wait (a grid of posters from one host
 * still uses every slot). IPTV playlists point logos at dozens of hosts, many of them dead (the
 * connection opens and nothing ever comes back): without a cap, the logos of one dead host took all
 * MAX_ACTIVE slots and every other logo on screen waited for the slot timeout, screen after screen.
 */
export const MAX_PER_HOST = 4;
/** Up to this many URLs are remembered as loaded (render at once on remount) or failed (never retried). */
const MEMORY = 3000;

type Job = { start: () => void; cancelled: boolean; host: string; inView: boolean };
let active = 0;
const waiting: Job[] = [];
const perHost = new Map<string, number>();
/**
 * Hosts with a request that timed out this session. Their images still load (a slow host may answer), one
 * at a time and outside the shared slots, so they never hold back images from other hosts again.
 */
const slowHosts = new Set<string>();
const loaded = new Set<string>();
const failed = new Set<string>();

function remember(set: Set<string>, url: string) {
  set.delete(url);
  set.add(url);
  if (set.size > MEMORY) set.delete(set.values().next().value as string);
}
/** This session already loaded `url`: it is in the memory / HTTP cache and is shown without waiting. */
export const isImageLoaded = (url: string | undefined): boolean => !!url && loaded.has(url);
/** `url` failed (every retry included) this session: show the placeholder, do not request it again. */
export const isImageFailed = (url: string | undefined): boolean => !!url && failed.has(url);
export function markImageFailed(url: string | undefined) { if (url) { loaded.delete(url); remember(failed, url); } }

export function hostOf(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url);
  return m ? m[1]!.toLowerCase() : '';
}

let scheduled = false;
/** Requests reported together (one observer callback) are queued first, then the newest start. */
function schedulePump() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => { scheduled = false; pump(); });
}
const usesSharedSlot = (host: string) => !slowHosts.has(host);
/** `strict`: the per-host cap applies; otherwise (nothing from another host is waiting) one host may use every slot. */
function eligible(job: Job, strict: boolean) {
  const cap = slowHosts.has(job.host) ? 1 : strict ? MAX_PER_HOST : MAX_ACTIVE;
  if ((perHost.get(job.host) ?? 0) >= cap) return false;
  return !usesSharedSlot(job.host) || active < MAX_ACTIVE;
}
function pump() {
  for (;;) {
    // Images on screen before the ones in the look-ahead margin; newest first within each (the cards the
    // viewer just reached). Jobs whose host is busy wait without blocking the others.
    let pick = -1;
    for (const strict of [true, false]) {
      for (let i = waiting.length - 1; i >= 0; i--) {
        const job = waiting[i]!;
        if (job.cancelled) { waiting.splice(i, 1); continue; }
        if (!eligible(job, strict)) continue;
        if (job.inView) { pick = i; break; }
        if (pick < 0) pick = i;
      }
      if (pick >= 0) break;
    }
    if (pick < 0) return;
    const job = waiting.splice(pick, 1)[0]!;
    perHost.set(job.host, (perHost.get(job.host) ?? 0) + 1);
    if (usesSharedSlot(job.host)) active++;
    job.start();
  }
}
function release(host: string, shared: boolean) {
  const n = (perHost.get(host) ?? 1) - 1;
  if (n > 0) perHost.set(host, n); else perHost.delete(host);
  if (shared) active = Math.max(0, active - 1);
  pump();
}

const watchers = new WeakMap<Element, (near: boolean, inView: boolean) => void>();
let observer: IntersectionObserver | null | undefined;
function sharedObserver(): IntersectionObserver | null {
  if (observer !== undefined) return observer;
  observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        const r = e.boundingClientRect;
        const inView = !!r && typeof innerHeight === 'number' && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
        watchers.get(e.target)?.(e.isIntersecting, inView);
      }
    }, { rootMargin: `${MARGIN} ${MARGIN}` })
    : null;
  return observer;
}

export interface LazySrc<E extends Element> {
  ref: RefObject<E | null>;
  src: string | undefined;
  /** The image loaded (call from onLoad): its slot is freed and the URL is remembered as cached. */
  done: () => void;
  /** The image failed for good (after any retries): its slot is freed and the URL is not requested again. */
  fail: () => void;
  /** The URL already failed this session (show the placeholder). */
  failed: boolean;
}

/**
 * `src` for an image inside the element `ref` points at, once it is near the viewport and a loading slot
 * is free. Call `done` from the image's load handler and `fail` once it failed for good. Without
 * IntersectionObserver (tests, old WebViews) the image loads straight away. URLs that already loaded this
 * session are given at once (cache), URLs that failed are never given again.
 * `small`: a logo-sized image, whose slot is given back sooner (SMALL_SLOT_TIMEOUT_MS).
 */
export function useLazySrc<E extends Element>(src: string | undefined, opts: { small?: boolean } = {}): LazySrc<E> {
  const ref = useRef<E | null>(null);
  const usable = src && !failed.has(src) ? src : undefined;
  const [granted, setGranted] = useState<string | undefined>(() => (!sharedObserver() || loaded.has(usable ?? '') ? usable : undefined));
  const slot = useRef<{ job?: Job; holding?: { host: string; shared: boolean }; granted?: string; timer?: ReturnType<typeof setTimeout> }>({});
  const timeout = opts.small ? SMALL_SLOT_TIMEOUT_MS : SLOT_TIMEOUT_MS;

  const free = () => {
    const state = slot.current;
    if (state.timer) { clearTimeout(state.timer); state.timer = undefined; }
    if (state.holding) { const h = state.holding; state.holding = undefined; release(h.host, h.shared); }
  };

  useEffect(() => {
    const io = sharedObserver();
    const el = ref.current;
    if (!usable) { setGranted(undefined); return; }
    if (!io || !el || loaded.has(usable)) { setGranted(usable); return; }
    const state = slot.current;
    const host = hostOf(usable);
    const cancel = () => { if (state.job) { state.job.cancelled = true; state.job = undefined; } };
    watchers.set(el, (near, inView) => {
      if (!near) { cancel(); return; }
      if (state.job) { state.job.inView = inView; return; }
      if (state.holding || state.granted === usable) return;
      const job: Job = { cancelled: false, host, inView, start: () => {
        state.job = undefined; state.holding = { host, shared: usesSharedSlot(host) }; state.granted = usable; setGranted(usable);
        state.timer = setTimeout(() => {
          state.timer = undefined;
          if (!state.holding) return;
          slowHosts.add(host);
          const h = state.holding; state.holding = undefined; release(h.host, h.shared);
        }, timeout);
      } };
      state.job = job;
      waiting.push(job);
      schedulePump();
    });
    io.observe(el);
    return () => {
      io.unobserve(el);
      watchers.delete(el);
      cancel();
      free();
    };
  }, [usable, timeout]);

  const done = () => { if (usable) { remember(loaded, usable); slowHosts.delete(hostOf(usable)); } free(); };
  const fail = () => { markImageFailed(usable); free(); };
  return { ref, src: usable && granted === usable ? granted : undefined, done, fail, failed: !!src && !usable };
}

/** Tests. */
export function _resetLazyImages() { active = 0; waiting.length = 0; perHost.clear(); slowHosts.clear(); loaded.clear(); failed.clear(); }

/**
 * Smaller artwork when the URL names its own size (TMDB-style `/t/p/original/…` or `/t/p/w780/…`):
 * cards never show posters wider than ~240 px, so decoding 600–2000 px images was wasted work.
 * Other URLs are returned unchanged (we never guess a provider's resizing API).
 */
export function sizedArtwork(url: string | undefined, kind: 'poster' | 'logo' | 'backdrop' | 'hero' = 'poster'): string | undefined {
  if (!url) return url;
  // 'hero': the full-width Home backdrop (1280 px is sharp on a 1080p TV; `original` can be a 4K decode).
  const width = kind === 'poster' ? 'w342' : kind === 'logo' ? 'w185' : kind === 'hero' ? 'w1280' : 'w780';
  return url.replace(/(\/t\/p\/)(original|w\d{3,4})(\/[^/?#]+\.(?:jpe?g|png|webp)(?:[?#].*)?)$/i, (m, pre: string, size: string, rest: string) => {
    if (size.toLowerCase() === 'original') return `${pre}${width}${rest}`;
    return Number(size.slice(1)) > Number(width.slice(1)) ? `${pre}${width}${rest}` : m;
  });
}
