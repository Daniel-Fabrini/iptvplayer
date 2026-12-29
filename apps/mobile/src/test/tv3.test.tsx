import { act, screen, waitFor } from '@testing-library/react';
import { EpgIndex, SourceError, type Channel, type Episode, type MediaItem, type SourceRecord } from '@nexus/core';
import { within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { resetSeriesMemory } from '../screens/MediaDetail';
import { resetVodViewMemory } from '../screens/movies/moviesView';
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

const show = (id: string, title: string): MediaItem => ({ id, kind: 'series', title, year: 2021, genres: ['Drama'], synopsis: 'Uma série.', sourceId: 'src1' });
const ep = (id: string, season: number, episode: number, title: string): Episode => ({ id, season, episode, title, durationSec: 2700, url: `https://cdn.example/${id}.mp4`, synopsis: `Sinopse ${title}` });

function seriesRepo(loadEpisodes: (s: string, id: string) => Promise<Episode[]>, items: MediaItem[] = [show('xtseries:1', 'A Garota da Moto')]): ContentRepository {
  const subscribe = () => () => {};
  return {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => items,
    sources: { list: async () => [own()], subscribe, subscribeProgress: subscribe, mediaDetails: async () => ({}), loadEpisodes, isSyncing: () => false } as unknown as SourceManager,
    subscribe,
  };
}

describe('series detail (#5)', () => {
  beforeEach(() => { resetSeriesMemory(); resetVodViewMemory(); });

  it('opens at once with the list data while a slow source loads; "loading" is never shown as "no episodes"', async () => {
    let release!: (e: Episode[]) => void;
    renderApp('/series?item=xtseries%3A1', seriesRepo(() => new Promise((r) => { release = r; })));
    const page = await screen.findByRole('article', { name: 'A Garota da Moto' });
    expect(within(page).getByText('Uma série.')).toBeInTheDocument(); // list data, immediately
    expect(within(page).getByText('Loading episodes…')).toBeInTheDocument();
    expect(within(page).queryByText('The provider lists no episodes for this series.')).toBeNull();
    await act(async () => release([ep('e1', 1, 1, 'Piloto'), ep('e2', 2, 1, 'Regresso')]));
    expect(await within(page).findByText('E1 · Piloto')).toBeInTheDocument();
    expect(within(page).getByRole('tab', { name: /^Season 2,/ })).toBeInTheDocument();
    // Play was disabled while loading; once usable it takes focus (the viewer had not moved).
    expect(document.activeElement).toBe(within(page).getByRole('button', { name: 'Play · S1 E1' }));
  });

  it('a series the provider has no episodes for says so (truly empty), only after the answer', async () => {
    renderApp('/series?item=xtseries%3A1', seriesRepo(async () => []));
    const page = await screen.findByRole('article', { name: 'A Garota da Moto' });
    expect(await within(page).findByText('The provider lists no episodes for this series.')).toBeInTheDocument();
    expect(within(page).queryByText('Loading episodes…')).toBeNull();
  });

  it('source failure and invalid response are told apart, both with Retry', async () => {
    let n = 0;
    renderApp('/series?item=xtseries%3A1', seriesRepo(async () => {
      n++;
      if (n === 1) throw new SourceError('invalid', 'bad', undefined, { code: 'invalid-playlist', reason: 'unexpected-response' });
      if (n === 2) throw new TypeError('Failed to fetch');
      return [ep('e1', 1, 1, 'Piloto')];
    }));
    const page = await screen.findByRole('article', { name: 'A Garota da Moto' });
    expect(await within(page).findByText(/not with a list of episodes/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(page).getByRole('button', { name: 'Try again' }));
    expect(await within(page).findByText("Couldn't load the episodes from the provider.")).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: 'Try again' }));
    expect(await within(page).findByText('E1 · Piloto')).toBeInTheDocument();
  });

  // Titles that say more than the episode number ("Capítulo 3" alone is only a code since the device test of APK 6).
  it('a long season (120 episodes) is revealed in steps as focus moves down, with counts on the season tabs', async () => {
    const many = Array.from({ length: 120 }, (_, i) => ep(`e${i}`, 1, i + 1, `Noite ${i + 1}`)).concat([ep('s2', 2, 1, 'Outro')]);
    renderApp('/series?item=xtseries%3A1', seriesRepo(async () => many));
    const page = await screen.findByRole('article', { name: 'A Garota da Moto' });
    expect(await within(page).findByText('E1 · Noite 1')).toBeInTheDocument();
    const list = within(page).getByRole('list', { name: 'Season 1' });
    const rows = () => within(list).getAllByRole('listitem');
    expect(rows()).toHaveLength(24);
    // D-pad: focusing one of the last rows rendered reveals the next step before the end is reached.
    for (let step = 0; step < 6 && rows().length < 120; step++) {
      const last = rows().at(-3)!.querySelector<HTMLElement>('.series-ep')!;
      act(() => last.focus());
    }
    expect(rows()).toHaveLength(120);
    expect(within(page).getByText('E120 · Noite 120')).toBeInTheDocument();
    expect(within(page).getByRole('tab', { name: 'Season 1, 120 episodes' }).textContent).toContain('120');
  });
});
