import { screen, waitFor } from '@testing-library/react';
import { renderApp } from './renderApp';
import { DEMO_CHANNELS, DEMO_MEDIA } from '../data/demo';
import { seriesTracks } from '../state/playbackMemory';

describe('Android shell playback hand-off', () => {
  afterEach(() => { delete window.NexusAndroid; });
  const channel = DEMO_CHANNELS[0]!;
  const path = `/player/live/${encodeURIComponent(channel.key)}`;

  it('hands the stream and its neighbours to the native player, then leaves the web player', async () => {
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    const { router } = renderApp(path);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]);
    expect(req.live).toBe(true);
    expect(req.items[req.index].key).toBe(channel.key);
    expect(req.items.length).toBe(DEMO_CHANNELS.length);
    expect(document.querySelector('video')).toBeNull(); // the web engine is never mounted in the shell
    await waitFor(() => expect(router.state.location.pathname).not.toBe(path));
  });

  it('explains when the native player refuses the stream instead of failing silently', async () => {
    window.NexusAndroid = { play: () => false, version: () => 'test' };
    const { router } = renderApp(path);
    expect(await screen.findByText("Can't play this stream")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path);
  });
});

describe('playing from a filtered Live TV list', () => {
  afterEach(() => { delete window.NexusAndroid; });

  it('keeps zapping and the channel list inside the chosen filter, and remembers the filter', async () => {
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    const user = (await import('@testing-library/user-event')).default.setup();
    const { router } = renderApp('/live');
    await user.click((await import('@testing-library/react')).within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: 'Sports' }));
    const { within } = await import('@testing-library/react');
    const list = await screen.findByRole('list', { name: 'Channels' });
    const rows = within(list).getAllByRole('button', { name: /, now: / });
    // First tap previews the channel (no native preview in this shell: logo + guide only); the second opens it.
    await user.click(rows[0]!);
    expect(play).not.toHaveBeenCalled();
    await user.click(rows[0]!);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]) as { items: { key: string }[]; listName: string };
    const sports = DEMO_CHANNELS.filter((c) => c.group === 'Sports').map((c) => c.key);
    expect(req.listName).toBe('Sports');
    expect(req.items.length).toBeGreaterThan(0);
    expect(req.items.every((i) => sports.includes(i.key))).toBe(true);
    // Back in Live TV, the Sports filter is still selected.
    await waitFor(() => expect(router.state.location.pathname).toBe('/live'));
    const rail = await screen.findByRole('complementary', { name: 'Categories' });
    expect(within(rail).getByRole('button', { name: 'Sports', pressed: true })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Categories' })).getByRole('button', { name: 'Sports', pressed: true })).toBeInTheDocument();
  });
});

describe('episodes: per-series track memory', () => {
  afterEach(() => { delete window.NexusAndroid; seriesTracks.clear(); });

  it('sends the series and its remembered tracks with the episode list', async () => {
    const show = DEMO_MEDIA.find((m) => m.kind === 'series' && m.episodes?.some((e) => e.url))!;
    const ep = show.episodes!.find((e) => e.url)!;
    seriesTracks.remember(show.id, 'subtitle', { off: true });
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    renderApp(`/player/episode/${encodeURIComponent(ep.id)}`);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]);
    expect(req.live).toBe(false);
    expect(req.series).toEqual({ id: show.id, subtitle: { off: true } });
  });
});
