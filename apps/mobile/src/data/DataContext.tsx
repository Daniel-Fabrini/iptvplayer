import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Channel, MediaItem, Programme } from '@nexus/core';
import type { ContentRepository } from './repository';
import { Resource, type ResourceState } from './resource';

interface Resources {
  channels: Resource<Channel[]>;
  epg: Resource<Programme[]>;
  media: Resource<MediaItem[]>;
}

const Ctx = createContext<Resources | null>(null);

export function DataProvider({ repository, children }: { repository: ContentRepository; children: ReactNode }) {
  const resources = useMemo<Resources>(() => ({
    channels: new Resource(() => repository.channels()),
    epg: new Resource(() => repository.epg()),
    media: new Resource(() => repository.media()),
  }), [repository]);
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

/** Preloads everything (used by the splash screen). Resolves true when all succeeded. */
export function usePreload() {
  const r = useResources();
  return async () => {
    await Promise.all([r.channels.load(true), r.epg.load(true), r.media.load(true)]);
    return [r.channels, r.epg, r.media].every((x) => x.getSnapshot().status === 'success');
  };
}
