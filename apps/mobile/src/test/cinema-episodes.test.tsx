import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, SourceError, type MediaItem } from '@nexus/core';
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
    const page = await screen.findByRole('article', { name: 'Hidden Show' });
    expect(await within(page).findByText("Couldn't load the episodes from the provider.")).toBeInTheDocument();
    // Nothing to play: no Play button until the episodes are known.
    expect(within(page).queryByRole('button', { name: /^Play/ })).toBeNull();
    await user.click(within(page).getByRole('button', { name: 'Try again' }));
    expect(await within(page).findByText('E1 · Pilot')).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Play · S1 E1' })).toBeEnabled();
    expect(within(page).getByText('40m')).toBeInTheDocument();
    expect(loadEpisodes).toHaveBeenCalledTimes(2);
    expect(loadEpisodes).toHaveBeenCalledWith('src1', 'xtseries:77');
  });

  function repoWith(loadEpisodes: () => Promise<unknown>): ContentRepository {
    const media: MediaItem[] = [{ id: 'xtseries:77', kind: 'series', title: 'Hidden Show', year: 2021, genres: ['Drama'], synopsis: '', sourceId: 'src1' }];
    return {
      channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
      sources: { loadEpisodes, list: async () => [], subscribe: () => () => {} } as unknown as SourceManager,
      subscribe: () => () => {},
    };
  }

  it('an expired account names the account (with the date) and offers Try again and the sources, not "no episodes"', async () => {
    const date = Date.UTC(2026, 11, 1);
    renderApp('/series?item=xtseries%3A77', repoWith(async () => { throw new SourceError('expired', 'expired', undefined, { reason: 'account-expired', params: { date } }); }));
    const page = await screen.findByRole('article', { name: 'Hidden Show' });
    expect(await within(page).findByText(/account expired on/)).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
    expect(within(page).queryByText('The provider lists no episodes for this series.')).toBeNull();
  });

  it('only a real empty answer shows the "no episodes" message', async () => {
    renderApp('/series?item=xtseries%3A77', repoWith(async () => []));
    const page = await screen.findByRole('article', { name: 'Hidden Show' });
    expect(await within(page).findByText('The provider lists no episodes for this series.')).toBeInTheDocument();
    expect(within(page).getByText('No episodes available')).toBeInTheDocument();
    expect(within(page).queryByRole('alert')).toBeNull();
    // No fake rows and nothing to play.
    expect(within(page).queryByRole('list', { name: /^Season/ })).toBeNull();
    expect(within(page).queryByRole('button', { name: /^Play/ })).toBeNull();
  });
});
