import { nativeBridge, type NexusAndroidBridge } from './bridge';

/**
 * Official football data (football-data.org) through the Android shell. The shell holds the API key and makes every
 * request (FootballDataClient.kt) from an allow-list: fixtures for a date range, a competition's teams, its standings
 * and its top scorers. The page asks with `footballDataRequest` and gets the answer back through
 * window.__nexusFootballData({id, ok, body | error, available?, reset?}) — never the key. In a browser without the shell
 * (or a shell built without a key) `footballDataAvailable()` is false and the feature is hidden.
 *
 * Errors, as the shell reports them: rate (the minute's requests are used up; `reset` says in how many seconds the count
 * resets), auth / forbidden (the key or the plan), not-found, bad-request, network, server, refused, unavailable.
 */
export type FootballDataError = 'rate' | 'auth' | 'forbidden' | 'not-found' | 'bad-request' | 'network' | 'server' | 'refused' | 'unavailable';
export type FootballDataAnswer =
  | { ok: true; body: unknown; available?: number; reset?: number }
  | { ok: false; error: FootballDataError; available?: number; reset?: number };

/** How long the page waits for the shell (a request is ~10 s at most there). */
export const FOOTBALL_DATA_TIMEOUT_MS = 30_000;
const ERRORS: readonly FootballDataError[] = ['rate', 'auth', 'forbidden', 'not-found', 'bad-request', 'network', 'server', 'refused', 'unavailable'];
const pending = new Map<string, (answer: Record<string, unknown>) => void>();
let seq = 0;

/** True when the shell can ask football-data.org (built with an API key). */
export function footballDataAvailable(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.footballDataAvailable?.() === true; } catch { return false; }
}

/** The shell's answer to one request (window.__nexusFootballData). False when it matches no pending request. */
export function receiveFootballData(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!o || typeof o !== 'object') return false;
  const id = (o as Record<string, unknown>).id;
  const done = typeof id === 'string' ? pending.get(id) : undefined;
  if (!done) return false;
  done(o as Record<string, unknown>);
  return true;
}

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);

/** One request (`path` under /v4, e.g. "/matches"; the shell refuses anything off its allow-list). Never throws. */
export function requestFootballData(path: string, query: Record<string, string> = {}, bridge: NexusAndroidBridge | undefined = nativeBridge()): Promise<FootballDataAnswer> {
  return new Promise((resolve) => {
    const fn = bridge?.footballDataRequest;
    if (!bridge || typeof fn !== 'function') { resolve({ ok: false, error: 'unavailable' }); return; }
    const id = `fd${++seq}`;
    const finish = (o: Record<string, unknown>) => {
      const rate = { ...(count(o.available) !== undefined ? { available: count(o.available)! } : {}), ...(count(o.reset) !== undefined ? { reset: count(o.reset)! } : {}) };
      if (o.ok === true && typeof o.body === 'string') {
        try { resolve({ ok: true, body: JSON.parse(o.body), ...rate }); return; } catch { resolve({ ok: false, error: 'server', ...rate }); return; }
      }
      const error = ERRORS.includes(o.error as FootballDataError) ? o.error as FootballDataError : 'server';
      resolve({ ok: false, error, ...rate });
    };
    const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'network' }); }, FOOTBALL_DATA_TIMEOUT_MS);
    pending.set(id, (answer) => { clearTimeout(timer); pending.delete(id); finish(answer); });
    let accepted = false;
    try { accepted = fn.call(bridge, JSON.stringify({ id, path, ...(Object.keys(query).length ? { query } : {}) })) === true; } catch { accepted = false; }
    if (!accepted && pending.has(id)) { clearTimeout(timer); pending.delete(id); resolve({ ok: false, error: 'refused' }); }
  });
}
