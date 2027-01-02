import type { ListingSource } from '@nexus/core';
import { nativeBridge, type NexusAndroidBridge } from './bridge';

/**
 * The Sports hub's two TV listings (Trivela, Onde Dá?: which channels show a football game) through the Android shell.
 * These sites send no CORS headers, so the shell fetches them (ListingsClient.kt): the page names a source, never a URL;
 * the shell fetches its one allow-listed page, trims it (the day's table / the JSON-LD) and answers through
 * window.__nexusListings({id, source, ok, body | error, status?}). Parsing happens in core (listings.ts). In a browser
 * without the shell `listingsAvailable()` is false and the feature is hidden.
 *
 * Errors: network (unreachable, timeout, too large), http (the site answered an error), format (the page no longer has
 * what is read: the feature quietly hides), redirect (to another host: refused), rate (the shell's own 10-minute gate),
 * refused (not on the allow-list), unavailable (no shell).
 */
export type ListingsError = 'network' | 'http' | 'format' | 'redirect' | 'rate' | 'refused' | 'unavailable';
export type ListingsAnswer = { ok: true; body: string } | { ok: false; error: ListingsError; status?: number };

/** How long the page waits for the shell (10 s per hop there, at most three hops). */
export const LISTINGS_TIMEOUT_MS = 45_000;
const ERRORS: readonly ListingsError[] = ['network', 'http', 'format', 'redirect', 'rate', 'refused', 'unavailable'];
const pending = new Map<string, (answer: Record<string, unknown>) => void>();
let seq = 0;

/** True when the shell can fetch the listings. */
export function listingsAvailable(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.listingsAvailable?.() === true; } catch { return false; }
}

/** The shell's answer to one request (window.__nexusListings). False when it matches no pending request. */
export function receiveListing(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!o || typeof o !== 'object') return false;
  const id = (o as Record<string, unknown>).id;
  const done = typeof id === 'string' ? pending.get(id) : undefined;
  if (!done) return false;
  done(o as Record<string, unknown>);
  return true;
}

/** One listing page, trimmed by the shell. Never throws. */
export function requestListing(source: ListingSource, bridge: NexusAndroidBridge | undefined = nativeBridge()): Promise<ListingsAnswer> {
  return new Promise((resolve) => {
    const fn = bridge?.listingsRequest;
    if (!bridge || typeof fn !== 'function') { resolve({ ok: false, error: 'unavailable' }); return; }
    const id = `ls${++seq}`;
    const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'network' }); }, LISTINGS_TIMEOUT_MS);
    pending.set(id, (o) => {
      clearTimeout(timer);
      pending.delete(id);
      if (o.ok === true && typeof o.body === 'string') { resolve({ ok: true, body: o.body }); return; }
      const status = typeof o.status === 'number' && Number.isFinite(o.status) ? o.status : undefined;
      resolve({ ok: false, error: ERRORS.includes(o.error as ListingsError) ? o.error as ListingsError : 'network', ...(status !== undefined ? { status } : {}) });
    });
    let accepted = false;
    try { accepted = fn.call(bridge, JSON.stringify({ id, source })) === true; } catch { accepted = false; }
    if (!accepted && pending.has(id)) { clearTimeout(timer); pending.delete(id); resolve({ ok: false, error: 'refused' }); }
  });
}

/** Opens a listing's page in the browser; false when the shell cannot (no browser on many TVs: show the address). */
export function openListingSource(source: ListingSource, bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.openListingSource?.(source) === true; } catch { return false; }
}
