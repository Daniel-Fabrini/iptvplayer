import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type Programme } from '@nexus/core';
import { renderApp } from '../test/renderApp';
import type { ContentRepository } from '../data/repository';
import { setPlaybackList } from '../state/liveContext';
import { playerPrefs } from '../state/playerPrefs';
import { resetParentalSession } from '../state/parentalPin';
import { ZAP_DEBOUNCE_MS } from './PlayerScreen';

const ch = (n: number, extra: Partial<Channel> = {}): Channel => ({
  key: `c${n}`, epgId: `e${n}`, name: `Channel ${n} TV`, number: n, group: 'News', url: `https://example.test/${n}.m3u8`,
  logo: `https://example.test/${n}.png`, ...extra,
});
const CHANNELS: Channel[] = [
  ch(1), ch(2), ch(3, { epgId: 'no-guide' }), ch(4, { name: 'Late Night XXX', group: 'Adult', category: 'adult' }), ch(5), ch(6, { group: 'Sports' }),
];

function repo(): ContentRepository {
  const at = Date.now();
  const programmes: Programme[] = [];
  for (const id of ['e1', 'e2', 'e4', 'e5', 'e6']) {
    for (let i = -1; i < 10; i++) programmes.push({ channelId: id, title: `${id} show ${i}`, start: at + i * 3_600_000, stop: at + (i + 1) * 3_600_000 });
  }
  return {
    channels: async () => CHANNELS,
    epg: async () => new EpgIndex(programmes),
    media: async (): Promise<MediaItem[]> => [],
  };
}

const path = (c: Channel) => `/player/live/${encodeURIComponent(c.key)}`;
const key = (k: string, target: Element | Window = window) => fireEvent.keyDown(target, { key: k });

beforeEach(() => { setPlaybackList(null); resetParentalSession(); playerPrefs.reset(); });
afterEach(() => { delete window.NexusAndroid; setPlaybackList(null); playerPrefs.reset(); });

async function openWebPlayer(c: Channel) {
  const utils = renderApp(path(c), repo());
  await screen.findByLabelText(`${c.name} video`);
  // The engine attaches right after the <video> mounts; keys are ignored until then.
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return utils;
}

describe('web player: numeric channel entry', () => {
  it('tunes to a typed number on Enter and explains numbers that are not in the list', async () => {
    const { router } = await openWebPlayer(CHANNELS[0]!);
    key('9'); key('9'); key('9');
    expect(screen.getByRole('status', { name: 'Channel 999' })).toBeInTheDocument();
    key('Enter');
    expect(await screen.findByRole('alert')).toHaveTextContent('Channel 999 isn’t in this list');
    expect(router.state.location.pathname).toBe(path(CHANNELS[0]!));

    key('5'); key('2'); key('Backspace');
    expect(screen.getByRole('status', { name: 'Channel 5' })).toBeInTheDocument();
    key('Enter');
    await waitFor(() => expect(router.state.location.pathname).toBe(path(CHANNELS[4]!)));
  });

  it('commits after the timeout from Settings, Player', async () => {
    playerPrefs.update({ numberTimeoutMs: 1000 });
    const { router } = await openWebPlayer(CHANNELS[0]!);
    key('2');
    await waitFor(() => expect(router.state.location.pathname).toBe(path(CHANNELS[1]!)), { timeout: 2000 });
  });

  it('ignores digits typed into a text field', async () => {
    await openWebPlayer(CHANNELS[0]!);
    const input = document.createElement('input');
    document.body.appendChild(input);
    key('5', input);
    expect(screen.queryByRole('status', { name: 'Channel 5' })).toBeNull();
    input.remove();
  });

  it('never tunes to a parental-hidden channel by number', async () => {
    const { router } = await openWebPlayer(CHANNELS[0]!);
    key('4'); key('Enter');
    expect(await screen.findByRole('alert')).toHaveTextContent('Channel 4 isn’t in this list');
    expect(router.state.location.pathname).toBe(path(CHANNELS[0]!));
  });
});

describe('web player: zapping', () => {
  it('debounces rapid channel changes into one navigation, skipping hidden channels', async () => {
    const { router } = await openWebPlayer(CHANNELS[1]!);
    const seen: string[] = [];
    const stop = router.subscribe((s) => seen.push(s.location.pathname));
    key('ArrowDown'); key('ArrowDown'); key('ArrowDown');
    // c2 → c3 → (c4 hidden) c5 → c6, shown while the presses continue.
    expect(screen.getByText('Switching to Channel 6 TV')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(path(CHANNELS[1]!));
    await waitFor(() => expect(router.state.location.pathname).toBe(path(CHANNELS[5]!)), { timeout: ZAP_DEBOUNCE_MS * 5 });
    expect(seen).toEqual([path(CHANNELS[5]!)]);
    stop();
  });

  it('stays inside the list chosen in Live TV', async () => {
    setPlaybackList({ keys: ['c1', 'c2'], label: 'Mine' });
    const { router } = await openWebPlayer(CHANNELS[1]!);
    key('ArrowDown');
    await waitFor(() => expect(router.state.location.pathname).toBe(path(CHANNELS[0]!)), { timeout: ZAP_DEBOUNCE_MS * 5 });
  });
});

describe('web player: mini-guide', () => {
  it('shows now and next for the channel', async () => {
    const user = userEvent.setup();
    await openWebPlayer(CHANNELS[0]!);
    await user.click(screen.getByRole('button', { name: 'TV guide' }));
    const sheet = await screen.findByRole('dialog', { name: 'TV guide' });
    const list = await within(sheet).findByRole('list', { name: 'TV guide' });
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(1);
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(/^Now/);
  });

  it('says so when the channel has no guide', async () => {
    await openWebPlayer(CHANNELS[2]!);
    key('g');
    const sheet = await screen.findByRole('dialog', { name: 'TV guide' });
    expect(within(sheet).getByText('No guide for this channel')).toBeInTheDocument();
  });
});

describe('native play request', () => {
  it('carries logo, programmes, prefs and locale for the scoped, parental-filtered list only', async () => {
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    playerPrefs.update({ userAgent: 'NexusTest/1', live: { bufferProfile: 'stable' } });
    setPlaybackList({ keys: ['c1', 'c2', 'c3', 'c4', 'c5'], label: 'News' });
    renderApp(path(CHANNELS[1]!), repo());
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]);
    expect(req.items.map((i: { key: string }) => i.key)).toEqual(['c1', 'c2', 'c3', 'c5']); // no hidden c4, no out-of-scope c6
    expect(req.items[req.index].key).toBe('c2');
    expect(req.items[1].logo).toBe('https://example.test/2.png');
    expect(req.items[1].programmes.length).toBeGreaterThan(0);
    expect(req.items[1].programmes.length).toBeLessThanOrEqual(6);
    expect(req.items[1].programmes[0]).toEqual({ title: 'e2 show 0', start: expect.any(Number), stop: expect.any(Number) });
    expect(req.items[2].programmes).toBeUndefined();
    expect(req).toMatchObject({ live: true, listName: 'News', locale: 'en', prefs: { userAgent: 'NexusTest/1', buffer: { minMs: 4000 } } });
  });
});
