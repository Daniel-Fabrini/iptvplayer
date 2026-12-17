import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { playbackList, setPlaybackList } from '../state/liveContext';
import { setChannelLocked } from '../state/parentalPin';

const own = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'x1', ...extra });
const channel = (key: string, name: string, extra: Partial<Channel> = {}): Channel =>
  ({ key, name, epgId: '', group: 'News', url: `https://cdn.example/${key}.m3u8`, sourceId: 'x1', ...extra });

const source = (id: string, type: SourceRecord['type'], enabled: boolean) =>
  ({ id, name: id, type, enabled, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 }) as unknown as SourceRecord;

/** A user with their own Xtream source; the demo catalogue is still (wrongly) present in the data. */
function repoWithOwnSource(media: MediaItem[], channels: Channel[]): ContentRepository {
  return {
    channels: async () => channels, epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: { list: async () => [source('x1', 'xtream', true), source('demo', 'demo', false)], subscribe: () => () => {} } as unknown as SourceManager,
  };
}

describe('Home', () => {
  it('never presents demo content as the user\'s once they have their own source', async () => {
    const demoMovie: MediaItem = { id: 'mv-demo', kind: 'movie', title: 'Fictional Demo Film', year: 2025, genres: ['Drama'], synopsis: '', url: 'https://x/demo.m3u8' };
    const demoSeries: MediaItem = { id: 'sr-demo', kind: 'series', title: 'Fictional Demo Series', year: 2025, genres: ['Drama'], synopsis: '', episodes: [] };
    renderApp('/home', repoWithOwnSource(
      [demoMovie, own('xtvod:1', 'Real Film One', { poster: 'https://img.example/1.jpg' }), own('xtvod:2', 'Real Film Two'), demoSeries, own('xtseries:3', 'Real Series', { kind: 'series', url: undefined })],
      [channel('demo:aurora', 'Demo Aurora', { sourceId: undefined }), channel('x1:rtp', 'RTP 1')],
    ));
    expect(await screen.findByRole('heading', { name: 'Real Film One' })).toBeInTheDocument();
    expect(screen.getByText('From your library')).toBeInTheDocument();
    expect(screen.queryByText('Fictional Demo Film')).toBeNull();
    expect(screen.queryByText('Fictional Demo Series')).toBeNull();
    expect(screen.queryByText('Demo Aurora')).toBeNull();
    expect(screen.queryByText('Demo data')).toBeNull();
    expect(screen.queryByText(/Demo titles are fictional/)).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Movies' })).getByRole('button', { name: /^Real Film Two/ })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Series' })).getByRole('button', { name: /^Real Series/ })).toBeInTheDocument();
    // Home shows favourite channels, not every live channel: none favourited yet, so the hint.
    expect(await screen.findByText(/No favourite channels yet/)).toBeInTheDocument();
    // No "add your playlist" prompt for someone who already has one.
    expect(screen.queryByRole('button', { name: /Add your playlist/ })).toBeNull();
  });

  it('labels the demo hero as fictional and offers to add a playlist when the demo is the only source', async () => {
    renderApp('/home');
    expect(await screen.findByRole('heading', { name: 'The Gilded Hour' })).toBeInTheDocument();
    expect(screen.getByText('Fictional demo title')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Add your playlist/ })).toBeInTheDocument();
  });

  it('continues in-progress titles with progress, excludes finished ones and removes items on request', async () => {
    const user = userEvent.setup();
    library.saveProgress('xtvod:1', 600, 6000);
    library.saveProgress('xtep:7', 300, 2400);
    library.saveProgress('xtvod:2', 5900, 6000); // finished
    const { router } = renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Film One'), own('xtvod:2', 'Film Two'),
      own('xtseries:9', 'Show Nine', { kind: 'series', url: undefined, episodes: [{ id: 'xtep:7', season: 2, episode: 3, title: 'Third', durationSec: 2400, url: 'https://cdn.example/7.mp4' }] }),
    ], []));
    const rail = await screen.findByRole('list', { name: 'Continue watching' });
    const items = within(rail).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(rail).getByRole('button', { name: /^Show Nine, S2 · E3 · 35:00 left/ })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /^Film One, 1:30:00 left/ })).toBeInTheDocument();
    expect(within(rail).getAllByRole('progressbar', { name: 'Viewing progress' })).toHaveLength(2);
    expect(within(rail).queryByText('Film Two')).toBeNull();

    await user.click(within(rail).getByRole('button', { name: 'Remove Film One from Continue watching' }));
    expect(library.get().progress['xtvod:1']).toBeUndefined();
    expect(within(screen.getByRole('list', { name: 'Continue watching' })).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(screen.getByRole('list', { name: 'Continue watching' })).getByRole('button', { name: /^Show Nine/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/xtep%3A7'));
  });

  it('shows favourite channels, hides adult and PIN-locked channels and adult films, and plays outside any list scope', async () => {
    const user = userEvent.setup();
    library.toggleFavoriteChannel('x1:news');
    library.toggleFavoriteChannel('x1:locked');
    setChannelLocked('x1:locked', true);
    setPlaybackList({ keys: ['x1:other'], label: 'Brazil' });
    const { router } = renderApp('/home', repoWithOwnSource(
      [own('xtvod:1', 'Film One'), own('xtvod:2', 'Film Two'), own('xtvod:3', 'Night Film', { genres: ['XXX Adults'] })],
      [channel('x1:news', 'News 24'), channel('x1:locked', 'Locked One'), channel('x1:adult', 'Late Channel', { group: 'XXX Adult' })],
    ));
    const favs = await screen.findByRole('list', { name: 'Favourite channels' });
    expect(within(favs).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Locked One')).toBeNull();
    expect(screen.queryByText('Late Channel')).toBeNull();
    expect(screen.queryByText('Night Film')).toBeNull();
    await user.click(within(favs).getByRole('button', { name: /^News 24/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/x1%3Anews'));
    expect(playbackList()).toBeNull();
  });
});
