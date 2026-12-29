import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type Programme } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository, type ContentRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { setPlaybackList } from '../state/liveContext';
import { organize } from '../state/organize';
import { library } from '../state/library';
import { channelPrefs } from '../state/channelPrefs';
import { receiveVariantChoice, sessionVariants } from '../state/variantChoice';
import { VARIANT_AUTO_SWITCH_MS } from '@nexus/core';
import { setIncognito } from '../state/incognito';
import { resetParentalSession, setChannelLocked, setParentalPin } from '../state/parentalPin';
import { installNativeHooks } from '../native/bridge';
import { guideMemory, setGuideScope } from '../screens/guide/guideScope';

/**
 * "Hide duplicate channels" (ON by default) and the versions of a channel: listed once everywhere (Live TV, the TV
 * guide, Home, the players' channel lists), every version reachable inside the channel ("Quality"), the choice
 * remembered, and parental locks never leaking a version. Fictional channels.
 */
const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel =>
  ({ key, name, epgId: 'espn.br', group: 'BR | Esportes', country: 'BR', url: `http://h/${key}.m3u8`, ...extra });
const CHANNELS: Channel[] = [
  ch('espn-fhd', 'ESPN FHD', { number: 1 }),
  ch('espn-fhd2', 'ESPN FHD²', { number: 2 }),
  ch('espn-hd', 'ESPN HD', { number: 3 }),
  ch('espn-sd', 'ESPN SD', { number: 4 }),
  ch('cnn', 'CNN Brasil', { number: 5, epgId: 'cnn.br', group: 'BR | Notícias' }),
];
const GROUP = 'BR|espn';

function repo(chans: Channel[] = CHANNELS): ContentRepository {
  const at = Date.now();
  const programmes: Programme[] = [];
  for (const id of ['espn.br', 'cnn.br']) for (let i = -1; i < 8; i++) programmes.push({ channelId: id, title: `[Mock] ${id} ${i}`, start: at + i * 3_600_000, stop: at + (i + 1) * 3_600_000 });
  return { channels: async () => chans, epg: async () => new EpgIndex(programmes), media: async (): Promise<MediaItem[]> => [] };
}

beforeEach(() => { setPlaybackList(null); resetParentalSession(); sessionVariants.reset(); });
afterEach(() => { delete window.NexusAndroid; setPlaybackList(null); });

describe('Live TV: each channel once, its versions inside it', () => {
  it('lists ESPN once (FHD² by default) and plays another version from "Quality", remembering it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live', repo());
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getAllByRole('button', { name: /^ESPN/ })).toHaveLength(1);
    expect(within(list).getByText('ESPN FHD²')).toBeInTheDocument();
    expect(within(list).queryByText('ESPN HD')).toBeNull();
    fireEvent.keyDown(within(list).getByText('ESPN FHD²').closest('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(within(await screen.findByRole('dialog', { name: 'ESPN FHD²' })).getByRole('button', { name: 'Quality · FHD² · 4 versions' }));
    const sheet = await screen.findByRole('dialog', { name: 'Quality · ESPN FHD²' });
    // Best quality first in the list; FHD² is the one marked preferred until the viewer chooses.
    expect(within(sheet).getAllByRole('button', { name: /^Play / }).map((b) => b.textContent)).toEqual(['FHD', 'FHD²', 'HD', 'SD']);
    expect(within(sheet).getByText('ESPN FHD² · BR | Esportes').closest('.live-variant')).toHaveTextContent('Preferred');
    await user.click(within(sheet).getByRole('button', { name: 'Play ESPN HD' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/espn-hd'));
    expect(organize.get().preferredVariant[GROUP]).toBe('espn-hd');
  });

  it('a remembered choice wins over the default', async () => {
    organize.setPreferredVariant(GROUP, 'espn-sd');
    renderApp('/live', repo());
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getByText('ESPN SD')).toBeInTheDocument();
    expect(within(list).queryByText('ESPN FHD²')).toBeNull();
  });

  it('opens FHD when the channel has no FHD², and HD² before HD when it has no FHD', async () => {
    const x = { epgId: 'xis.br' }, y = { epgId: 'ypsilon.br' };
    renderApp('/live', repo([ch('x-fhd', 'Xis FHD', x), ch('x-hd2', 'Xis HD²', x), ch('y-hd', 'Ypsilon HD', y), ch('y-hd2', 'Ypsilon HD²', y), ch('y-4k', 'Ypsilon 4K', y)]));
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getByText('Xis FHD')).toBeInTheDocument();
    expect(within(list).getByText('Ypsilon HD²')).toBeInTheDocument();
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('protects every version of a channel at once, and a protected version says so in "Quality"', async () => {
    await setParentalPin('123456');
    setChannelLocked('espn-sd', true); // an older lock on one version only
    const user = userEvent.setup();
    renderApp('/live', repo());
    const list = await screen.findByRole('list', { name: 'Channels' });
    fireEvent.keyDown(within(list).getByText('ESPN FHD²').closest('.live-channel-with-guide')!, { key: 'ContextMenu' });
    const options = await screen.findByRole('dialog', { name: 'ESPN FHD²' });
    // Shown as protected while any version is; choosing "Quality" shows which one.
    expect(within(options).getByRole('button', { name: 'Unlock channel' })).toBeInTheDocument();
    await user.click(within(options).getByRole('button', { name: /^Quality · FHD²/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Quality · ESPN FHD²' });
    const sd = within(sheet).getByText('ESPN SD · BR | Esportes').closest('.live-variant')!;
    expect(within(sd as HTMLElement).getByText('Protected')).toBeInTheDocument();
  });

  it('favourites: a channel favourited in another version shows as favourite once', async () => {
    library.toggleFavoriteChannel('espn-sd');
    const user = userEvent.setup();
    renderApp('/live', repo());
    await screen.findByRole('list', { name: 'Channels' });
    await user.click(within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: /^Favorites/ }));
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText('ESPN FHD²')).toBeInTheDocument();
  });

  it('with "Hide duplicate channels" turned off, every version is listed again', async () => {
    channelPrefs.setHideDuplicates('demo', false);
    renderApp('/live', repo());
    const list = await screen.findByRole('list', { name: 'Channels' });
    for (const name of ['ESPN FHD', 'ESPN FHD²', 'ESPN HD', 'ESPN SD']) expect(within(list).getByText(name)).toBeInTheDocument();
  });
});

describe('TV guide and Home: each channel once', () => {
  beforeEach(() => { guideMemory.current = null; setGuideScope(null); localStorage.removeItem('nexus.guide.filter.v1'); });

  it('the guide has one row per channel, the remembered version', async () => {
    organize.setPreferredVariant(GROUP, 'espn-fhd');
    renderApp('/guide', repo());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    await waitFor(() => expect(within(grid).getAllByText('ESPN FHD').length).toBeGreaterThan(0));
    expect(within(grid).queryByText('ESPN HD')).toBeNull();
    expect(within(grid).queryByText('ESPN SD')).toBeNull();
    expect(within(grid).getAllByText('CNN Brasil').length).toBeGreaterThan(0);
  });

  it('Home lists a channel favourited in two versions once', async () => {
    library.toggleFavoriteChannel('espn-sd');
    library.toggleFavoriteChannel('espn-hd');
    library.toggleFavoriteChannel('cnn');
    renderApp('/home', repo());
    const rail = await screen.findByRole('list', { name: 'Favourite channels' });
    await waitFor(() => expect(within(rail).getAllByRole('listitem')).toHaveLength(2));
    expect(within(rail).getByText('ESPN FHD²')).toBeInTheDocument();
  });
});

describe('web player: "Quality"', () => {
  it('shows the version played, lists the others, and switches to one (remembered); the channel list has the channel once', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/player/live/espn-fhd', repo());
    await screen.findByLabelText('ESPN FHD video');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await user.click(screen.getByRole('button', { name: 'Channel quality: FHD' }));
    const sheet = await screen.findByRole('dialog', { name: 'Channel quality' });
    expect(within(sheet).getAllByRole('radio').map((r) => r.textContent)).toEqual([
      expect.stringContaining('FHD'), expect.stringContaining('FHD²'), expect.stringContaining('HD'), expect.stringContaining('SD'),
    ]);
    await user.click(within(sheet).getByRole('radio', { name: /^SD/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/espn-sd'));
    expect(organize.get().preferredVariant[GROUP]).toBe('espn-sd');
    await user.click(await screen.findByRole('button', { name: 'Channel quality: SD' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Channel quality' })).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Channel list' }));
    const channels = await screen.findByRole('dialog', { name: 'Channels' });
    expect(within(channels).getAllByText(/^ESPN/)).toHaveLength(1);
    expect(within(channels).getByText('ESPN SD')).toBeInTheDocument();
  });
});

describe('native player: one item per channel with its versions', () => {
  it('sends each channel once with its versions (never a protected one) and remembers a choice made in the player', async () => {
    await setParentalPin('123456');
    setChannelLocked('espn-fhd2', true);
    const play = vi.fn((_request: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    renderApp('/player/live/espn-hd', repo());
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]) as { index: number; items: { key: string; variants?: { key: string; label: string; title: string; url: string }[]; variantGroup?: string }[] };
    expect(req.items.map((i) => i.key)).toEqual(['espn-hd', 'cnn']);
    expect(req.items[req.index]!.key).toBe('espn-hd');
    const espn = req.items[0]!;
    expect(espn.variantGroup).toBe(GROUP);
    expect(espn.variants!.map((v) => [v.key, v.label])).toEqual([['espn-fhd', 'FHD'], ['espn-hd', 'HD'], ['espn-sd', 'SD']]);
    expect(espn.variants!.find((v) => v.key === 'espn-hd')).toEqual({ key: 'espn-hd', title: 'ESPN HD', url: 'http://h/espn-hd.m3u8', label: 'HD' });
    expect(req.items[1]!.variants).toBeUndefined();

    // The order versions are tried in when one does not start: FHD, HD, SD (FHD² is protected, so not sent).
    expect((espn as { variantOrder?: string[] }).variantOrder).toEqual(['espn-fhd', 'espn-hd', 'espn-sd']);

    installNativeHooks();
    // A version that opened by itself is kept for this session only…
    window.__nexusVariantChoice!(JSON.stringify({ group: GROUP, channel: 'espn-fhd', auto: true }));
    expect(sessionVariants.get()[GROUP]).toBe('espn-fhd');
    expect(organize.get().preferredVariant[GROUP]).toBeUndefined();
    // …a choice made in "Quality" is remembered and replaces it.
    window.__nexusVariantChoice!(JSON.stringify({ group: GROUP, channel: 'espn-sd' }));
    expect(organize.get().preferredVariant[GROUP]).toBe('espn-sd');
    expect(sessionVariants.get()[GROUP]).toBeUndefined();
  });

  it('ignores invalid choices and remembers nothing while incognito', () => {
    expect(receiveVariantChoice('nope')).toBe(false);
    expect(receiveVariantChoice(JSON.stringify({ group: GROUP }))).toBe(false);
    setIncognito(true);
    expect(receiveVariantChoice(JSON.stringify({ group: GROUP, channel: 'espn-sd' }))).toBe(true);
    expect(organize.get().preferredVariant[GROUP]).toBeUndefined();
  });
});

describe('List cleanup: what it is for, and actionable versions', () => {
  it('explains itself, says "Nothing to fix" per clean check, and shows the versions with the switch in place', async () => {
    const user = userEvent.setup();
    renderApp('/settings/organize/cleanup', repo());
    expect(await screen.findByText(/This page checks your channel lists/)).toBeInTheDocument();
    await screen.findByText('Empty or invalid names');
    expect(screen.getByRole('status')).toHaveTextContent('Your list is clean.');
    expect(screen.getAllByText('Nothing to fix').length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull(); // no disabled buttons for clean checks
    const dedupe = screen.getByRole('switch', { name: 'Hide duplicate channels' });
    expect(dedupe).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('1 channel has several versions')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /See versions/ }));
    const versions = await screen.findByRole('dialog', { name: 'Channels with several versions' });
    await user.click(within(versions).getByRole('button', { name: /ESPN FHD².*FHD · FHD² · HD · SD/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Quality · ESPN FHD²' });
    await user.click(within(sheet).getAllByRole('button', { name: 'Prefer this version' })[0]!);
    expect(organize.get().preferredVariant[GROUP]).toBe('espn-fhd');
    // Turning the switch off lists every version: the page then has something to tidy.
    await user.click(within(sheet).getByRole('button', { name: 'Done' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Channels with several versions' })).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('switch', { name: 'Hide duplicate channels' }));
    expect(channelPrefs.forSource('demo').hideDuplicates).toBe(false);
    expect(screen.queryByText('Your list is clean.')).toBeNull();
  });

  it('a check with something to fix shows its count and one action', async () => {
    const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
    const sources = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
    const s = await manager.add({ type: 'm3u-file', name: 'Mine', text: '#EXTM3U\n#EXTINF:-1 group-title="PT",RTP 1 HD\nhttp://h/1.m3u8\n#EXTINF:-1 group-title="PT",##### DESPORTO #####\nhttp://h/2.m3u8', declaredAuthorized: true });
    await manager.sync(s.id);
    renderApp('/settings/organize/cleanup', sources);
    const row = (await screen.findByText('Empty or invalid names')).closest('li')!;
    await waitFor(() => expect(within(row).getByText('1')).toBeInTheDocument());
    expect(within(row).getByRole('button', { name: 'Review' })).toBeEnabled();
    expect(screen.queryByText('Your list is clean.')).toBeNull();
  });
});

describe('web player: a version that does not start gives way to the next one', () => {
  afterEach(() => { vi.useRealTimers(); });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  async function open(key: string) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const utils = renderApp(`/player/live/${key}`, repo());
    await screen.findByLabelText(/ESPN .* video/);
    await wait(0);
    return utils;
  }
  const video = () => document.querySelector('video')!;

  it(`switches after ${VARIANT_AUTO_SWITCH_MS / 1000} s to the next version (FHD², FHD, HD, SD), each once, then stops`, async () => {
    const { router } = await open('espn-fhd2');
    await wait(VARIANT_AUTO_SWITCH_MS - 500);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd2');
    await wait(600);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
    expect(screen.getByRole('alert')).toHaveTextContent('Opening in FHD…');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-hd');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-sd');
    await wait(VARIANT_AUTO_SWITCH_MS * 2);
    expect(router.state.location.pathname).toBe('/player/live/espn-sd'); // every version tried: no more switching
    expect(organize.get().preferredVariant[GROUP]).toBeUndefined();
    expect(sessionVariants.get()[GROUP]).toBeUndefined();
  });

  it('from another version the order goes on from it and wraps round (HD → SD → FHD² → FHD)', async () => {
    const { router } = await open('espn-hd');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-sd');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd2');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
  });

  it('a version that starts in time stays; one that opened by itself is kept for the session only', async () => {
    const { router } = await open('espn-fhd2');
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
    await act(async () => { fireEvent(video(), new Event('playing')); });
    await wait(VARIANT_AUTO_SWITCH_MS * 2);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
    expect(sessionVariants.get()[GROUP]).toBe('espn-fhd');
    expect(organize.get().preferredVariant[GROUP]).toBeUndefined();
  });

  it('a version still loading at the deadline gets more time; it gives way only once it is stuck (device test)', async () => {
    const { router } = await open('espn-fhd2');
    let end = 0;
    Object.defineProperty(video(), 'buffered', { configurable: true, get: () => ({ length: end > 0 ? 1 : 0, start: () => 0, end: () => end }) });
    const arrive = (s: number) => act(async () => { end = s; fireEvent(video(), new Event('progress')); });
    await arrive(1);
    await wait(VARIANT_AUTO_SWITCH_MS + 100);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd2'); // data arriving: not switched
    await arrive(2);
    await wait(5_000);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd2');
    // Nothing more arrives: stuck, so the next version opens at the following check.
    await wait(5_100);
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
  });

  it('a version that keeps loading without starting gives way after 30 s at most', async () => {
    const { router } = await open('espn-fhd2');
    let end = 0;
    Object.defineProperty(video(), 'buffered', { configurable: true, get: () => ({ length: end > 0 ? 1 : 0, start: () => 0, end: () => end }) });
    for (let s = 1; s <= 5; s++) { // checks at 10, 15, 20 and 25 s: still loading, more time
      await act(async () => { end = s; fireEvent(video(), new Event('progress')); });
      await wait(5_000);
    }
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd2');
    await act(async () => { end = 6; fireEvent(video(), new Event('progress')); });
    await wait(5_100); // the check at 30 s: the maximum, so the next version opens even though data still arrives
    expect(router.state.location.pathname).toBe('/player/live/espn-fhd');
  });

  it('a choice in "Quality" cancels the countdown of the version it replaces', async () => {
    const { router } = await open('espn-hd');
    await wait(VARIANT_AUTO_SWITCH_MS / 2);
    fireEvent.click(screen.getByRole('button', { name: 'Channel quality: HD' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Channel quality' })).getByRole('radio', { name: /^SD/ }));
    await wait(0);
    expect(router.state.location.pathname).toBe('/player/live/espn-sd');
    await wait(VARIANT_AUTO_SWITCH_MS / 2 + 1000); // past the first version's deadline
    expect(router.state.location.pathname).toBe('/player/live/espn-sd');
    expect(organize.get().preferredVariant[GROUP]).toBe('espn-sd');
  });
});
