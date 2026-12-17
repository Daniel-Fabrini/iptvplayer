import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';

const source = { id: 'src1', name: 'src1', type: 'xtream', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 } as unknown as SourceRecord;
const ch = (key: string, name: string): Channel => ({ key, name, epgId: '', group: 'G', url: `https://x/${key}`, sourceId: 'src1' });
const mv = (id: string, title: string, kind: MediaItem['kind'] = 'movie'): MediaItem =>
  ({ id, kind, title, year: 2020, genres: ['Drama'], synopsis: '', url: kind === 'movie' ? `https://x/${id}.mp4` : undefined, episodes: kind === 'series' ? [] : undefined, sourceId: 'src1' });
const repo = (): ContentRepository => ({
  channels: async () => [ch('c1', 'Star Channel'), ch('c2', 'Star Life'), ch('c3', 'Star Crime'), ch('c4', 'Star Kids'), ch('c5', 'Star Movies'), ch('c6', 'Star Comedy'), ch('c7', 'News')],
  epg: async () => EpgIndex.EMPTY,
  media: async () => [mv('m1', 'Star Wars'), mv('s1', 'Stargate', 'series')],
  sources: { list: async () => [source], subscribe: () => () => {} } as unknown as SourceManager,
});

describe('search: live suggestions under the field (TV keyboard covers the bottom half)', () => {
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { delete window.NexusAndroid; });

  it('Home: typing shows up to six mixed suggestions with their type; Enter shows every result', async () => {
    const user = userEvent.setup();
    renderApp('/home', repo());
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    const box = screen.getByRole('searchbox', { name: 'Search' });
    await user.click(box); // OK arms the field
    await user.type(box, 'star');
    const sugg = await screen.findByRole('region', { name: 'Suggestions' });
    const items = within(sugg).getAllByRole('button');
    expect(items).toHaveLength(6);
    expect(items.slice(0, 3).map((b) => b.querySelector('.search-suggest__type')!.textContent)).toEqual(['Channel', 'Film', 'Series']);
    expect(items.map((b) => b.querySelector('.search-suggest__title')!.textContent)).toEqual(expect.arrayContaining(['Star Wars', 'Stargate']));
    // The suggestions come straight after the field, before anything else in the sheet.
    expect(box.closest('.nx-search')!.nextElementSibling).toBe(sugg);
    expect(screen.queryByRole('region', { name: 'Channels' })).toBeNull(); // full results wait for Enter
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('region', { name: 'Channels' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Suggestions' })).toBeNull();
  });

  it('a suggestion plays the channel / opens the film', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home', repo());
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'star w');
    await user.click(within(await screen.findByRole('region', { name: 'Suggestions' })).getByRole('button', { name: /Star Wars/ }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/cinema?item=m1'));
  });

  it('per-screen search (Live TV) suggests that screen\'s kind only', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live', repo());
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search channels' }), 'star');
    const sugg = await screen.findByRole('region', { name: 'Suggestions' });
    expect(within(sugg).queryByText('Star Wars')).toBeNull();
    await user.click(within(sugg).getByRole('button', { name: /Star Life/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/c2'));
  });
});
