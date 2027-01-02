/**
 * The bundled crests' name index (public/crests/index.json, built by scripts/build-crests.py from the owner's game
 * data and the NBA logos they supplied): fetched once, only when the Sports hub or Home's sports rail builds its data —
 * never at start-up — and kept for the session. Works offline (a file of the app). The crest images themselves are loaded by URL when shown;
 * `preloadImages` decodes the first visible ones before the hub reveals its cards, so they appear with their crests.
 */
import { buildCrestIndex, CRESTS_BASE, type CrestIndex, type CrestIndexData } from '../screens/sports/sportsCrestIndex';

let loading: Promise<CrestIndex | undefined> | undefined;
let override: CrestIndex | null | undefined;

/** The crest index, or undefined when it cannot be read (it is then asked again on the next build). */
export function loadCrestIndex(fetchImpl: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined): Promise<CrestIndex | undefined> {
  if (override !== undefined) return Promise.resolve(override ?? undefined);
  // Unit tests never reach the network unless they give the index (setCrestIndexForTests) or a fetch to read it with.
  if (import.meta.env.MODE === 'test' && arguments.length === 0) return Promise.resolve(undefined);
  if (loading) return loading;
  if (!fetchImpl) return Promise.resolve(undefined);
  const p = fetchImpl(`${CRESTS_BASE}index.json`)
    .then((r) => (r.ok ? r.json() as Promise<CrestIndexData> : undefined))
    .then((data) => (data && Array.isArray(data.teams) ? buildCrestIndex(data) : undefined))
    .catch(() => undefined);
  loading = p;
  void p.then((index) => { if (!index && loading === p) loading = undefined; }); // a failure is retried next time
  return p;
}

/** Resolves with `value` once `p` settles or after `ms`, whichever comes first (a slow device never blocks on it). */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); });
  });
}

const decoded = new Set<string>();
/**
 * Loads and decodes images (the first visible crests) so they paint at once when the cards appear; at most `capMs`
 * (the cards are shown anyway after that; late images fade in). Never throws.
 */
export function preloadImages(urls: readonly string[], capMs = 400): Promise<void> {
  const todo = [...new Set(urls)].filter((u) => !decoded.has(u));
  if (!todo.length || typeof Image === 'undefined') return Promise.resolve();
  const all = Promise.all(todo.map((u) => new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const done = () => { decoded.add(u); resolve(); };
    img.onload = () => { if (typeof img.decode === 'function') img.decode().then(done, done); else done(); };
    img.onerror = () => resolve();
    img.src = u;
  }))).then(() => undefined);
  return within(all, capMs, undefined);
}

/** Whether an image was already loaded and decoded by preloadImages (it can paint at once, without a fade). */
export const isDecoded = (url: string): boolean => decoded.has(url);

/** Tests: the index to use (null: none), or back to fetching (undefined). */
export function setCrestIndexForTests(index: CrestIndex | null | undefined): void { override = index; loading = undefined; decoded.clear(); }
