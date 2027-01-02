import trivelaHtml from '../../../../packages/core/test/fixtures/trivela-today.html?raw';
import ondedaHtml from '../../../../packages/core/test/fixtures/ondeda.html?raw';
import { receiveListing } from '../native/listings';
import {
  BACKOFF_MAX_MS, LISTINGS_CACHE_KEY, LISTINGS_EVERY_MS, LISTINGS_SETTING_KEY, _resetListings, backoffMs, listingDue, listingsSnapshot, refreshListings,
  setListingsEnabled,
} from './listings';

/**
 * The TV listings' fetch policy: at most once per source every 3 h, backoff after failures (30 min … 6 h), the last
 * known games shown at once from the cache, nothing at all when the setting is off or the app is hidden.
 */
const MIN = 60_000, H = 60 * MIN;
const T0 = Date.parse('2027-01-02T12:40:00Z');
let now = T0;
type Answer = Record<string, unknown>;
let answer: (source: string) => Answer;
const requests: string[] = [];

function installBridge() {
  window.NexusAndroid = {
    play: () => false, version: () => 'test', listingsAvailable: () => true,
    listingsRequest: (json: string) => {
      const { id, source } = JSON.parse(json) as { id: string; source: string };
      requests.push(source);
      setTimeout(() => receiveListing(JSON.stringify({ id, source, ...answer(source) })), 0);
      return true;
    },
  };
}
const page = (source: string): Answer => ({ ok: true, body: source === 'trivela' ? trivelaHtml : ondedaHtml });

describe('TV listings: fetch policy', () => {
  beforeEach(() => {
    localStorage.removeItem(LISTINGS_CACHE_KEY);
    localStorage.removeItem(LISTINGS_SETTING_KEY);
    requests.length = 0;
    now = T0;
    answer = page;
    installBridge();
    _resetListings({ now: () => now });
  });
  afterEach(() => { delete window.NexusAndroid; _resetListings(); });

  it('backoff: 30 min, 1 h, 2 h, 4 h, then 6 h; due every 3 h after a success', () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([30 * MIN, H, 2 * H, 4 * H, BACKOFF_MAX_MS, BACKOFF_MAX_MS]);
    expect(BACKOFF_MAX_MS).toBe(6 * H);
    expect(listingDue(undefined, T0)).toBe(true);
    expect(listingDue({ at: T0, rows: [] }, T0 + LISTINGS_EVERY_MS - 1)).toBe(false);
    expect(listingDue({ at: T0, rows: [] }, T0 + 3 * H)).toBe(true);
    expect(listingDue({ at: T0, rows: [], failures: 1, failedAt: T0 + H }, T0 + H + 29 * MIN)).toBe(false);
    expect(listingDue({ at: T0, rows: [], failures: 1, failedAt: T0 + H }, T0 + H + 30 * MIN)).toBe(true);
  });

  it('asks each page once, keeps its games with their time, and not again for 3 hours', async () => {
    await refreshListings();
    expect(requests).toEqual(['trivela', 'ondeda']);
    const s = listingsSnapshot();
    expect(s.rows).toHaveLength(18);
    expect(s.rows.find((r) => r.home === 'Brighton')).toMatchObject({ source: 'trivela', broadcasters: ['ESPN', 'Disney+'] });
    const cached = JSON.parse(localStorage.getItem(LISTINGS_CACHE_KEY)!);
    expect(cached.trivela.at).toBe(T0);
    expect(cached.ondeda.rows).toHaveLength(8);
    // Only facts: no HTML, no article text in the cache.
    expect(localStorage.getItem(LISTINGS_CACHE_KEY)).not.toMatch(/<|href|jogos neste/);
    now = T0 + 3 * H - MIN;
    await refreshListings();
    expect(requests).toHaveLength(2);
    now = T0 + 3 * H;
    await refreshListings();
    expect(requests).toEqual(['trivela', 'ondeda', 'trivela', 'ondeda']);
  });

  it('the cached games show at once after a restart, without a request', async () => {
    await refreshListings();
    _resetListings({ now: () => now + H });
    expect(listingsSnapshot().rows).toHaveLength(18);
    await refreshListings();
    expect(requests).toHaveLength(2);
  });

  it('failures back off (30 min, then 1 h) and keep the last games; a changed page gives nothing for 3 h', async () => {
    await refreshListings();
    now = T0 + 3 * H;
    answer = () => ({ ok: false, error: 'network' });
    await refreshListings();
    expect(requests).toHaveLength(4);
    expect(listingsSnapshot().rows).toHaveLength(18); // the last known games stay
    now += 29 * MIN;
    await refreshListings();
    expect(requests).toHaveLength(4);
    now += MIN;
    await refreshListings();
    expect(requests).toHaveLength(6);
    now += 59 * MIN;
    await refreshListings();
    expect(requests).toHaveLength(6); // second failure: 1 h
    answer = (source) => (source === 'trivela' ? { ok: false, error: 'format' } : page(source));
    now += MIN;
    await refreshListings();
    expect(requests).toHaveLength(8);
    const s = listingsSnapshot();
    expect(s.sources.trivela).toMatchObject({ at: now, rows: [] });
    expect(s.sources.trivela!.failures).toBeUndefined();
    expect(s.rows.every((r) => r.source === 'ondeda')).toBe(true);
    now += 2 * H;
    await refreshListings();
    expect(requests).toHaveLength(8);
  });

  it('setting off: no request, nothing shown, the cache forgotten; back on: asked again', async () => {
    await refreshListings();
    setListingsEnabled(false);
    expect(localStorage.getItem(LISTINGS_CACHE_KEY)).toBeNull();
    expect(listingsSnapshot().rows).toEqual([]);
    now = T0 + 10 * H;
    await refreshListings();
    expect(requests).toHaveLength(2);
    _resetListings({ now: () => now });
    expect(listingsSnapshot().enabled).toBe(false);
    await refreshListings();
    expect(requests).toHaveLength(2);
    setListingsEnabled(true);
    await refreshListings();
    expect(requests).toHaveLength(4);
  });

  it('nothing while the app is hidden, nor without the shell', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await refreshListings();
    expect(requests).toEqual([]);
    hidden.mockRestore();
    delete window.NexusAndroid;
    _resetListings({ now: () => now });
    expect(listingsSnapshot().available).toBe(false);
    await refreshListings();
    expect(requests).toEqual([]);
  });
});
