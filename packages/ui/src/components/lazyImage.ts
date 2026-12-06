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

type Job = { start: () => void; cancelled: boolean };
let active = 0;
const waiting: Job[] = [];

let scheduled = false;
/** Requests reported together (one observer callback) are queued first, then the newest start. */
function schedulePump() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => { scheduled = false; pump(); });
}
function pump() {
  while (active < MAX_ACTIVE && waiting.length) {
    const job = waiting.pop()!; // newest first
    if (job.cancelled) continue;
    active++;
    job.start();
  }
}
function release() { active = Math.max(0, active - 1); pump(); }

const watchers = new WeakMap<Element, (near: boolean) => void>();
let observer: IntersectionObserver | null | undefined;
function sharedObserver(): IntersectionObserver | null {
  if (observer !== undefined) return observer;
  observer = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => { for (const e of entries) watchers.get(e.target)?.(e.isIntersecting); }, { rootMargin: `${MARGIN} ${MARGIN}` })
    : null;
  return observer;
}

/**
 * `src` for an image inside the element `ref` points at, once it is near the viewport and a loading slot
 * is free. Call `done` from the image's load/error handlers. Without IntersectionObserver (tests, old
 * WebViews) the image loads straight away.
 */
export function useLazySrc<E extends Element>(src: string | undefined): { ref: RefObject<E | null>; src: string | undefined; done: () => void } {
  const ref = useRef<E | null>(null);
  const [granted, setGranted] = useState<string | undefined>(() => (sharedObserver() ? undefined : src));
  const slot = useRef<{ job?: Job; holding: boolean; granted?: string; timer?: ReturnType<typeof setTimeout> }>({ holding: false });

  useEffect(() => {
    const io = sharedObserver();
    const el = ref.current;
    if (!src) { setGranted(undefined); return; }
    if (!io || !el) { setGranted(src); return; }
    const state = slot.current;
    const cancel = () => { if (state.job) { state.job.cancelled = true; state.job = undefined; } };
    watchers.set(el, (near) => {
      if (!near) { cancel(); return; }
      if (state.job || state.holding || state.granted === src) return;
      const job: Job = { cancelled: false, start: () => {
        state.job = undefined; state.holding = true; state.granted = src; setGranted(src);
        state.timer = setTimeout(() => { state.timer = undefined; if (state.holding) { state.holding = false; release(); } }, SLOT_TIMEOUT_MS);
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
      if (state.timer) { clearTimeout(state.timer); state.timer = undefined; }
      if (state.holding) { state.holding = false; release(); }
    };
  }, [src]);

  const done = () => {
    const state = slot.current;
    if (state.timer) { clearTimeout(state.timer); state.timer = undefined; }
    if (state.holding) { state.holding = false; release(); }
  };
  return { ref, src: granted === src ? granted : undefined, done };
}

/**
 * Smaller artwork when the URL names its own size (TMDB-style `/t/p/original/…` or `/t/p/w780/…`):
 * cards never show posters wider than ~240 px, so decoding 600–2000 px images was wasted work.
 * Other URLs are returned unchanged (we never guess a provider's resizing API).
 */
export function sizedArtwork(url: string | undefined, kind: 'poster' | 'logo' | 'backdrop' = 'poster'): string | undefined {
  if (!url) return url;
  const width = kind === 'poster' ? 'w342' : kind === 'logo' ? 'w185' : 'w780';
  return url.replace(/(\/t\/p\/)(original|w\d{3,4})(\/[^/?#]+\.(?:jpe?g|png|webp)(?:[?#].*)?)$/i, (m, pre: string, size: string, rest: string) => {
    if (size.toLowerCase() === 'original') return `${pre}${width}${rest}`;
    return Number(size.slice(1)) > Number(width.slice(1)) ? `${pre}${width}${rest}` : m;
  });
}
