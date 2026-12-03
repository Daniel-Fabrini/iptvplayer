import { screen, waitFor } from '@testing-library/react';
import { renderApp } from './renderApp';
import { DEMO_CHANNELS } from '../data/demo';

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
