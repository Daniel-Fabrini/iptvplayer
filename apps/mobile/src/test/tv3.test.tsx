import { act, screen, waitFor } from '@testing-library/react';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';

/** Tests for the third TV audit (docs/tv-navigation.md, "Auditoria TV 3"). */

const own = (id = 'src1') => ({ id, name: 'Minha lista', type: 'xtream', enabled: true, status: 'ok', createdAt: 1 }) as unknown as SourceRecord;
const movie = (id: string, title: string): MediaItem => ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'src1' });

describe('start-up (#4): the error is never shown while a read is pending', () => {
  it('a reload queued during the first read (logo directory / start-up sync) is awaited: Home opens, no error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const listeners = new Set<() => void>();
    const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
    let channelReads = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const repo: ContentRepository = {
      channels: async () => {
        channelReads++;
        if (channelReads === 1) { await Promise.resolve(); listeners.forEach((l) => l()); } // something changed while the splash reads
        if (channelReads === 2) await gate; // the queued read is still running when the first one ends
        return [] as Channel[];
      },
      epg: async () => EpgIndex.EMPTY,
      media: async () => [movie('m1', 'Primeiro')],
      sources: { list: async () => [own()], subscribe, subscribeProgress: subscribe, mediaDetails: async () => ({}), loadEpisodes: async () => [], isSyncing: () => false } as unknown as SourceManager,
      subscribe,
    };
    const { router } = renderApp('/', repo);
    await act(() => vi.advanceTimersByTimeAsync(5000)); // past the splash's minimum duration
    expect(screen.queryByText("Couldn't load your lists")).toBeNull(); // the old splash failed here ("storage")
    expect(router.state.location.pathname).toBe('/');
    release();
    await act(() => vi.advanceTimersByTimeAsync(50));
    vi.useRealTimers();
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(channelReads).toBe(2);
  });
});
