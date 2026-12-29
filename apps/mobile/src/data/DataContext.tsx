import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Channel, EpgIndex, MediaItem } from '@nexus/core';
import { normalizeMediaYears } from '@nexus/core';
import type { ContentRepository } from './repository';
import { Resource, type ResourceState } from './resource';
import { RefreshScheduler } from '../state/refresh';
import { registerSourceBackupParts } from '../state/backupSources';
import { loadLogoDirectory, withDirectoryLogos } from './logoDirectory';
import { whenIdle } from '../state/playbackGate';
import { parental, useParental } from '../state/parentalPin';
import { profileCatalogue } from '../state/mediaFilter';

const DIRECTORY_DOWNLOAD_DELAY_MS = 8000;

interface Resources {
  repository: ContentRepository;
  /** Automatic/manual source updates (undefined in demo-only builds). */
  refresh?: RefreshScheduler;
  channels: Resource<Channel[]>;
  epg: Resource<EpgIndex>;
  media: Resource<MediaItem[]>;
}

const Ctx = createContext<Resources | null>(null);

/** Each read is recorded as a User Timing measure ("nexus:channels"…): visible in DevTools / perf runs, no cost otherwise. */
function timed<T>(name: string, load: () => Promise<T>): () => Promise<T> {
  return async () => {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    try { return await load(); } finally {
      try { performance.measure(`nexus:${name}`, { start, end: performance.now() }); } catch { /* no User Timing */ }
    }
  };
}

/**
 * `autoRefresh`: start automatic source updates (on start/resume and every few minutes while open).
 * Off by default under Vitest so app tests never sync in the background.
 */
export function DataProvider({ repository, children, autoRefresh = import.meta.env.MODE !== 'test', logoFetch }: { repository: ContentRepository; children: ReactNode; autoRefresh?: boolean; logoFetch?: (url: string) => Promise<Response> }) {
  const resources = useMemo<Resources>(() => ({
    repository,
    refresh: repository.sources ? new RefreshScheduler(repository.sources) : undefined,
    channels: new Resource(timed('channels', async () => { const list = await repository.channels(); return repository.sources ? withDirectoryLogos(list) : list; })),
    epg: new Resource(timed('epg', () => repository.epg())),
    media: new Resource(timed('media', async () => normalizeMediaYears(await repository.media()))),
  }), [repository]);
  // Backup/restore of sources and their per-source settings needs this repository's manager.
  useEffect(() => { if (repository.sources) registerSourceBackupParts(repository.sources); }, [repository]);
  // Sources changed (added, synced, toggled, removed): refresh what screens show.
  useEffect(() => repository.subscribe?.(() => {
    if (resources.channels.getSnapshot().status !== 'idle') void resources.channels.load(true);
    if (resources.epg.getSnapshot().status !== 'idle') void resources.epg.load(true);
    if (resources.media.getSnapshot().status !== 'idle') void resources.media.load(true);
  }), [repository, resources]);
  useEffect(() => {
    if (!autoRefresh || !resources.refresh) return;
    resources.refresh.start();
    return () => resources.refresh?.stop();
  }, [autoRefresh, resources]);
  // Logo directory: once loaded (cache or network), re-apply it to the channel list.
  useEffect(() => {
    if (!autoRefresh || !repository.sources || !logoFetch) return;
    let live = true;
    const reapply = () => { if (live && resources.channels.getSnapshot().status !== 'idle') void resources.channels.load(true); };
    // The download (first start, reinstall, every 30 days) waits until the first screen and its logos had
    // time to load, then for an idle moment: it never competes with them for the connection.
    const beforeNetwork = () => new Promise<void>((r) => setTimeout(r, DIRECTORY_DOWNLOAD_DELAY_MS)).then(() => whenIdle());
    void loadLogoDirectory(logoFetch, Date.now(), { beforeNetwork, onCached: reapply }).then((ix) => { if (ix) reapply(); });
    return () => { live = false; };
  }, [autoRefresh, repository, resources, logoFetch]);
  // Only the catalogue changed (a series' episodes arrived): channels and guide are not read again.
  useEffect(() => repository.subscribeMedia?.(() => {
    if (resources.media.getSnapshot().status !== 'idle') void resources.media.load(true);
  }), [repository, resources]);
  // Channel customisation changed (hide, reorder, numbers, guide mapping): only the channel list changes.
  useEffect(() => repository.subscribeChannelPrefs?.(() => {
    if (resources.channels.getSnapshot().status !== 'idle') void resources.channels.load(true);
  }), [repository, resources]);
  return <Ctx.Provider value={resources}>{children}</Ctx.Provider>;
}

function useResources(): Resources {
  const r = useContext(Ctx);
  if (!r) throw new Error('DataProvider missing');
  return r;
}

export type Loaded<T> = ResourceState<T> & { retry: () => void };

function useResource<T>(res: Resource<T>): Loaded<T> {
  const state = useSyncExternalStore(res.subscribe, res.getSnapshot);
  useEffect(() => { void res.load(); }, [res]);
  return { ...state, retry: () => void res.load(true) };
}

export const useChannels = () => useResource(useResources().channels);
export const useEpg = () => useResource(useResources().epg);
/** Every film and series, whatever the active profile (the player checks the profile itself). */
export const useAllMedia = () => useResource(useResources().media);
/**
 * Films and series of the active viewer profile: titles a child profile may not see (adult, blocked
 * categories / groups) are removed here, so every screen (Home rails, Cinema, Séries, search, details,
 * continue watching, a player deep link) gets the same list.
 */
export function useMedia(): Loaded<MediaItem[]> {
  const r = useAllMedia();
  const par = useParental();
  // One array per catalogue snapshot and profile (state/mediaFilter): what screens derive from it is computed once.
  const data = r.data ? profileCatalogue(r.data, par) : r.data;
  return data === r.data ? r : { ...r, data } as Loaded<MediaItem[]>;
}
/** The refresh scheduler (Update now / Update all / progress / cancel), or undefined in demo-only builds. */
export const useRefreshScheduler = () => useResources().refresh;
/** The source manager, or undefined when this build serves demo data only. */
export const useSourceManager = () => useResources().repository.sources;

export interface PreloadResult {
  ok: boolean;
  /** The first load error, when one failed. */
  error?: unknown;
  /** Something to show: at least one channel or title loaded. */
  content: boolean;
}

export interface PreloadOptions {
  /**
   * Work on the profile's catalogue (useMedia's list) once it is loaded, while the rest still loads; awaited before
   * the preload resolves (the splash gathers the catalogue's titles there, so Home opens with them ready).
   */
  prepareCatalogue?: (catalogue: MediaItem[]) => Promise<void>;
}

/** Preloads everything (used by the splash screen). */
export function usePreload() {
  const r = useResources();
  return async (opts: PreloadOptions = {}): Promise<PreloadResult> => {
    const catalogue = () => { const d = r.media.getSnapshot().data; return d ? profileCatalogue(d, parental()) : undefined; };
    const prepare = async () => { const c = catalogue(); if (c && opts.prepareCatalogue) await opts.prepareCatalogue(c).catch(() => undefined); };
    const media = r.media.load(true);
    const prepared = opts.prepareCatalogue ? media.then(prepare) : undefined;
    await Promise.all([r.channels.load(true), r.epg.load(true), media]);
    // A source change during the first read queues another read: judge only the final result.
    await Promise.all([r.channels.settled(), r.epg.settled(), r.media.settled()]);
    if (prepared) { await prepared; await prepare(); } // the final catalogue (nothing to do when it is the one prepared)
    const snaps = [r.channels, r.epg, r.media].map((x) => x.getSnapshot());
    const failed = snaps.find((x) => x.status === 'error');
    const content = !!r.channels.getSnapshot().data?.length || !!r.media.getSnapshot().data?.length;
    return { ok: snaps.every((x) => x.status === 'success'), error: failed && 'error' in failed ? failed.error : undefined, content };
  };
}
