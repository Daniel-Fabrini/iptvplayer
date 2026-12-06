/**
 * Fills in channel logos from the public iptv-org database (see packages/core/src/logoDirectory.ts).
 * Downloaded once (≈14 MB, through the native shell when available), reduced to a compact index kept in
 * IndexedDB and refreshed after 30 days. Only real playlists use it (never the demo).
 */
import { buildLogoIndex, detectCountry, lookupLogo, LOGO_DIRECTORY_URLS, type Channel, type LogoIndex } from '@nexus/core';
import { idb } from '../storage/idb';

const KEY = 'logoDirectory.v1';
const MAX_AGE = 30 * 24 * 3600_000;

let index: LogoIndex | undefined;
let loading: Promise<LogoIndex | undefined> | undefined;
/** Playlist logo URL → directory logo, for logos that fail to load. */
const fallback = new Map<string, string>();

type Fetch = (url: string) => Promise<Response>;

/** Loads the index (cache first, then network if old/missing). Resolves undefined on failure. */
/**
 * `beforeNetwork`: awaited before the ≈14 MB download (never before the cached index is used), so a
 * first start or a reinstall does not download it while the first screen's channel logos are loading.
 * `onCached`: called with a stale cached index straight away, before the download replaces it.
 */
export function loadLogoDirectory(fetchFn: Fetch, now = Date.now(), opts: { beforeNetwork?: () => Promise<void>; onCached?: (ix: LogoIndex) => void } = {}): Promise<LogoIndex | undefined> {
  return (loading ??= (async () => {
    const cached = await idb.get<LogoIndex>('meta', KEY).catch(() => undefined);
    if (cached?.version === 1) index = cached;
    if (cached && now - cached.builtAt < MAX_AGE) return cached;
    if (index) opts.onCached?.(index);
    try {
      await opts.beforeNetwork?.();
      const get = async (u: string) => { const r = await fetchFn(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<unknown>; };
      const [channels, logos] = await Promise.all([get(LOGO_DIRECTORY_URLS.channels), get(LOGO_DIRECTORY_URLS.logos)]);
      const built = buildLogoIndex(channels, logos, now);
      if (Object.keys(built.byId).length < 1000) throw new Error('Directory looks incomplete');
      index = built;
      await idb.set('meta', KEY, built).catch(() => undefined);
    } catch { /* offline or blocked: keep the cached index, if any */ }
    return index;
  })());
}

/** Channels with a missing logo get the directory's; existing logos get it as a fallback. */
export function withDirectoryLogos(list: Channel[]): Channel[] {
  // Country detection improves between versions: channels stored without a country get another try
  // with the current rules (before the next sync re-organises them).
  const channels = list.map((c) => {
    if (c.country) return c;
    const country = detectCountry({ name: c.name, group: c.group, epgId: c.epgId, attrs: c.attrs });
    return country ? { ...c, country } : c;
  });
  if (!index) return channels;
  return channels.map((c) => {
    const dir = lookupLogo(index, c);
    if (!dir) return c;
    if (c.logo) { if (c.logo !== dir) fallback.set(c.logo, dir); return c; }
    return { ...c, logo: dir };
  });
}

export const directoryFallback = (src: string): string | undefined => fallback.get(src);

/** Tests. */
export function _resetLogoDirectory() { index = undefined; loading = undefined; fallback.clear(); }
