import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Channel, EpgIndex, MediaItem } from '@nexus/core';
import type { ContentRepository } from './repository';
import { Resource, type ResourceState } from './resource';

interface Resources {
  repository: ContentRepository;
  channels: Resource<Channel[]>;
  epg: Resource<EpgIndex>;
  media: Resource<MediaItem[]>;
}

const Ctx = createContext<Resources | null>(null);

export function DataProvider({ repository, children }: { repository: ContentRepository; children: ReactNode }) {
  const resources = useMemo<Resources>(() => ({
    repository,
    channels: new Resource(() => repository.channels()),
    epg: new Resource(() => repository.epg()),
    media: new Resource(() => repository.media()),
  }), [repository]);
  // Sources changed (added, synced, toggled, removed): refresh what screens show.
  useEffect(() => repository.subscribe?.(() => {
    if (resources.channels.getSnapshot().status !== 'idle') void resources.channels.load(true);
    if (resources.epg.getSnapshot().status !== 'idle') void resources.epg.load(true);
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
export const useMedia = () => useResource(useResources().media);
/** The source manager, or undefined when this build serves demo data only. */
export const useSourceManager = () => useResources().repository.sources;

/** Preloads everything (used by the splash screen). Resolves true when all succeeded. */
export function usePreload() {
  const r = useResources();
  return async () => {
    await Promise.all([r.channels.load(true), r.epg.load(true), r.media.load(true)]);
    return [r.channels, r.epg, r.media].every((x) => x.getSnapshot().status === 'success');
  };
}
