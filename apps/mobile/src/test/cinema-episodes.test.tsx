import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';

describe('Series — Xtream episodes loaded on demand', () => {
  it('offers a retry when episodes fail to load, then lists them', async () => {
    let media: MediaItem[] = [{ id: 'xtseries:77', kind: 'series', title: 'Hidden Show', year: 2021, genres: ['Drama'], synopsis: '', sourceId: 'src1' }];
    const listeners = new Set<() => void>();
    const loadEpisodes = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(async () => {
        const episodes = [{ id: 'xtep:1', season: 1, episode: 1, title: 'Pilot', durationSec: 2400, url: 'http://p/series/u/p/1.mp4' }];
        media = [{ ...media[0]!, episodes }];
        listeners.forEach((l) => l());
        return episodes;
      });
    const repo: ContentRepository = {
      channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
      sources: { loadEpisodes, list: async () => [], subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); } } as unknown as SourceManager,
      subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
    };
    const user = userEvent.setup();
    renderApp('/series?item=xtseries%3A77', repo);
    const sheet = await screen.findByRole('dialog', { name: 'Hidden Show' });
    expect(await within(sheet).findByText("Couldn't load the episodes from the provider.")).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Play' })).toBeDisabled();
    await user.click(within(sheet).getByRole('button', { name: 'Try again' }));
    expect(await within(sheet).findByText('Pilot')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Play S1 E1' })).toBeEnabled();
    expect(within(sheet).getByText('40m')).toBeInTheDocument();
    expect(loadEpisodes).toHaveBeenCalledTimes(2);
    expect(loadEpisodes).toHaveBeenCalledWith('src1', 'xtseries:77');
  });
});
