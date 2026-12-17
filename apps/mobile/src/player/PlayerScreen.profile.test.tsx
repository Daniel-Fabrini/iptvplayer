import { screen, waitFor } from '@testing-library/react';
import type { Channel } from '@nexus/core';
import { renderApp } from '../test/renderApp';
import { DEMO_CHANNELS } from '../data/demo';

const [first, second] = DEMO_CHANNELS as [Channel, Channel];

// Viewer profiles add `blocked(c)` to the parental snapshot; stand it in here until that lands.
vi.mock('../state/parentalPin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../state/parentalPin')>();
  const withProfile = () => ({ ...actual.useParental(), blocked: (c: Channel) => c.key === first.key });
  return { ...actual, useParental: withProfile };
});

afterEach(() => { delete window.NexusAndroid; });

describe('viewer profile blocks', () => {
  it('shows "Not available in this profile" with Back and never offers the PIN', async () => {
    renderApp(`/player/live/${encodeURIComponent(first.key)}`);
    expect(await screen.findByText('Not available in this profile')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Protected channel' })).toBeNull();
    expect(screen.queryByLabelText('Six-digit PIN')).toBeNull();
    expect(document.querySelector('video')).toBeNull();
  });

  it('never hands a blocked channel to the native player, nor puts it in the zapping list', async () => {
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    renderApp(`/player/live/${encodeURIComponent(first.key)}`);
    expect(await screen.findByText('Not available in this profile')).toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();

    renderApp(`/player/live/${encodeURIComponent(second.key)}`);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const keys = (JSON.parse(play.mock.calls[0]![0]) as { items: { key: string }[] }).items.map((i) => i.key);
    expect(keys).toContain(second.key);
    expect(keys).not.toContain(first.key);
  });
});
