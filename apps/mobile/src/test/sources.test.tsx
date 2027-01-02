import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { health } from '../state/health';
import { DEMO_CHANNELS } from '../data/demo';
import { LEGACY_DEDUPE_KEY, channelPrefs, hideDuplicatesOn, reloadLegacyDedupe } from '../state/channelPrefs';

const PLAYLIST = readFileSync(join(__dirname, '../../../../packages/core/fixtures/provider-playlist.m3u'), 'utf8');

function setup(path: string) {
  // No network in tests: every provider request fails like a CORS-blocked fetch.
  const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('Failed to fetch')), parseGuide: async (j) => runGuideJob(j) });
  const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
  return { manager, ...renderApp(path, repo) };
}

async function addPlaylistByPaste(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'M3U file' }));
  fireEvent.change(screen.getByLabelText('…or paste the playlist'), { target: { value: PLAYLIST } });
  await user.type(screen.getByLabelText('Name'), 'My playlist');
}

describe('Sources', () => {
  it('points first-time users to adding their own playlist from Live TV, and hides the prompt afterwards', async () => {
    const user = userEvent.setup();
    const { router } = setup('/live');
    await user.click(await screen.findByRole('button', { name: /Add your playlist/ }));
    expect(router.state.location.pathname).toBe('/sources/new');
    await addPlaylistByPaste(user);
    await user.click(screen.getByText(/I declare that I am authorised/));
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    // A successful import goes straight to Home (no completion step).
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    await act(() => router.navigate('/live'));
    await screen.findByRole('list', { name: 'Channels' });
    expect(screen.queryByRole('button', { name: /Add your playlist/ })).toBeNull();
  });

  it('adds a pasted M3U playlist, switches the fictional demo off once, and tags demo channels if it is turned back on', async () => {
    const user = userEvent.setup();
    const { router, manager } = setup('/sources/new');
    await addPlaylistByPaste(user);
    const submit = screen.getByRole('button', { name: 'Add source' });
    expect(submit).toBeDisabled(); // authorisation attestation required
    await user.click(screen.getByText(/I declare that I am authorised/));
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    await act(() => router.navigate('/live'));
    const list = await screen.findByRole('list', { name: 'Channels' });
    // The fixture lists it twice: "Hide duplicate channels" is on by default, so it is listed once.
    expect(await within(list).findAllByRole('button', { name: /^PT: RTP UM HD/ })).toHaveLength(1);
    // The user's own list replaced the demo…
    expect(within(list).queryByRole('button', { name: /^Aurora News/ })).toBeNull();
    expect((await manager.get('demo'))!.enabled).toBe(false);
    // …and turning the demo back on is respected (no second automatic switch-off).
    await manager.update('demo', { enabled: true });
    await manager.list();
    expect((await manager.get('demo'))!.enabled).toBe(true);
    // Fictional demo channels shown next to real ones are tagged individually.
    expect(await within(list).findByRole('button', { name: /^Aurora News \(Demo\)/ })).toBeInTheDocument();
    expect(within(list).getAllByRole('button', { name: /^PT: RTP UM HD(,|$)/ })).toHaveLength(1); // real channels: no tag
  });

  it('shows a user declaration as declared, never as verified rights', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    await manager.add({ type: 'm3u-url', name: 'Mine', url: 'http://provider.test/l.m3u', declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: /^Mine,/ }));
    const sheet = await screen.findByRole('main');
    expect(await within(sheet).findByRole('heading', { name: 'Mine' })).toBeInTheDocument();
    expect(within(sheet).getByText('Declared by you')).toBeInTheDocument();
    expect(within(sheet).getByText(/PIPO has not verified the broadcast rights/)).toBeInTheDocument();
    expect(within(sheet).queryByText('Rights verified')).not.toBeInTheDocument();
    expect(within(sheet).getByText(/Unencrypted \(http\)/)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Withdraw my declaration' }));
    expect((await within(sheet).findAllByText('Not verified')).length).toBeGreaterThan(0);
    expect(within(sheet).getByRole('button', { name: 'Update now' })).toBeDisabled();
  });

  it('labels the demo source as fictional with verified public test streams', async () => {
    const user = userEvent.setup();
    setup('/sources');
    await user.click(await screen.findByRole('button', { name: /^PIPO Demo \(fictional\),/ }));
    const sheet = await screen.findByRole('main');
    expect(await within(sheet).findByRole('heading', { name: 'PIPO Demo (fictional)' })).toBeInTheDocument();
    expect(within(sheet).getByText('Rights verified')).toBeInTheDocument();
    expect(within(sheet).getByText(/No provider, account or subscription is involved/)).toBeInTheDocument();
  });

  it('organises imported channels by country and canonical category', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/live');
    const s = await manager.add({ type: 'm3u-file', name: 'P', text: PLAYLIST, declaredAuthorized: true });
    await act(() => manager.sync(s.id));
    await screen.findByRole('button', { name: /^PT: SPORT TV 1 FHD/ });

    // The country chooser opens its own sheet (search + list); choosing a country closes it.
    await user.click(screen.getByRole('button', { name: 'Filter channels by country' }));
    const countrySearch = screen.getByRole('searchbox', { name: 'Search countries' });
    await user.type(countrySearch, 'Brazil');
    expect(screen.getByRole('radio', { name: /Brazil/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Portugal/ })).not.toBeInTheDocument();
    await user.clear(countrySearch);
    expect(screen.getByRole('radio', { name: /Portugal/ })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Portugal/ }));
    expect(screen.getByRole('button', { name: /Filter by Portugal/ })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Channels' });
    expect(within(list).queryByRole('button', { name: /^BBC News/ })).not.toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /^Aurora News/ })).not.toBeInTheDocument(); // demo channels have no country
    expect(within(list).getAllByRole('button', { name: /^PT: RTP UM HD/ }).length).toBeGreaterThan(0);

    await user.click(within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: 'Sports' }));
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('SPORT TV 1')]);
  });

  it('filters by language; duplicate channels are hidden by default and can be listed again', async () => {
    localStorage.removeItem(LEGACY_DEDUPE_KEY);
    reloadLegacyDedupe();
    const user = userEvent.setup();
    const { manager } = setup('/live');
    const s = await manager.add({ type: 'm3u-file', name: 'P', text: PLAYLIST, declaredAuthorized: true });
    await act(() => manager.sync(s.id));
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getAllByRole('button', { name: /^PT: RTP UM HD/ })).toHaveLength(1); // listed twice by the provider, shown once

    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByText(/matched by their country’s main language/)).toBeInTheDocument();
    const dedupe = screen.getByRole('switch', { name: 'Hide duplicate channels' });
    expect(dedupe).toBeChecked();
    expect(screen.getByText(/its other qualities \(SD, HD, FHD…\) are inside the channel/)).toBeInTheDocument();
    await user.click(dedupe);
    await user.click(screen.getByRole('radio', { name: /^English/ }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(within(list).queryByRole('button', { name: /^PT: RTP UM HD/ })).not.toBeInTheDocument();
    expect(within(list).getAllByRole('button', { name: /^BBC News/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('English');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(within(list).getAllByRole('button', { name: /^PT: RTP UM HD/ })).toHaveLength(2); // every version listed on request
    // One setting per source (the same as Manage channels), stored as an explicit choice.
    expect(channelPrefs.forSource(s.id).hideDuplicates).toBe(false);
  });

  it('keeps duplicates listed for a viewer who had turned the old app-wide switch off', async () => {
    localStorage.setItem(LEGACY_DEDUPE_KEY, '0');
    reloadLegacyDedupe();
    try {
      const { manager } = setup('/live');
      const s = await manager.add({ type: 'm3u-file', name: 'P', text: PLAYLIST, declaredAuthorized: true });
      await act(() => manager.sync(s.id));
      const list = await screen.findByRole('list', { name: 'Channels' });
      expect(await within(list).findAllByRole('button', { name: /^PT: RTP UM HD/ })).toHaveLength(2);
      expect(hideDuplicatesOn(channelPrefs.get(), s.id)).toBe(false);
    } finally {
      localStorage.removeItem(LEGACY_DEDUPE_KEY);
      reloadLegacyDedupe();
    }
  });

  it('lists sources with their status and toggles a source on and off', async () => {
    const user = userEvent.setup();
    setup('/sources');
    expect(await screen.findByRole('button', { name: /^PIPO Demo \(fictional\), Ready/ })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show PIPO Demo (fictional) in Live TV' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show PIPO Demo (fictional) in Live TV' })).toHaveAttribute('aria-checked', 'false'));

  });

  it('shows the empty state with an Add source action when no source is enabled', async () => {
    const { manager } = setup('/live');
    await manager.update('demo', { enabled: false });
    expect(await screen.findByText('No channels')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add source' })).toBeInTheDocument();
  });

  it('records a failed sync on the source and offers advice for browser-blocked providers', async () => {
    const user = userEvent.setup();
    setup('/sources/new');
    await user.click(screen.getByRole('tab', { name: 'M3U link' }));
    await user.type(screen.getByLabelText('Playlist address'), 'https://provider.test/get.php?username=u&password=p');
    await user.click(screen.getByText(/I declare that I am authorised/));
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/saved but couldn’t be synced/);
    expect(alert).toHaveTextContent(/import it as a file/);
    await user.click(within(alert).getByRole('button', { name: 'Go to sources' }));
    expect(await screen.findByRole('button', { name: /^provider\.test, Error/ })).toBeInTheDocument();
  });

  it('shows a clear error when syncing an existing source fails', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    const source = await manager.add({
      type: 'm3u-url',
      name: 'Provider',
      url: 'https://provider.test/playlist.m3u',
      declaredAuthorized: true,
    });

    await user.click(await screen.findByRole('button', { name: /^Provider,/ }));
    const sheet = await screen.findByRole('main');
    await user.click(await within(sheet).findByRole('button', { name: 'Update now' }));

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(/Failed to fetch|could not be reached/i);
    expect(await manager.get(source.id)).toMatchObject({ status: 'error' });
  });

  it('removes a source after confirmation', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    await manager.add({ type: 'm3u-file', name: 'Temp', text: PLAYLIST, declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: /^Temp,/ }));
    await user.click(await screen.findByRole('button', { name: 'Remove source' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Temp,/ })).not.toBeInTheDocument());
    expect((await manager.list()).map((s) => s.name)).toEqual(['PIPO Demo (fictional)']);
  });
});

describe('Channel numbering across sources', () => {
  it('keeps provider numbers for user sources and renumbers colliding demo channels', async () => {
    const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
    const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
    const s = await manager.add({ type: 'm3u-file', name: 'P', text: '#EXTM3U\n#EXTINF:-1 tvg-chno="1",Mine One\nhttp://a/1.m3u8\n#EXTINF:-1 tvg-chno="2",Mine Two\nhttp://a/2.m3u8\n', declaredAuthorized: true });
    await manager.sync(s.id);
    await manager.update('demo', { enabled: true }); // the user turned the demo back on
    const channels = await repo.channels();
    const numbers = channels.map((c) => c.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(channels.slice(0, 2).map((c) => [c.name, c.number])).toEqual([['Mine One', 1], ['Mine Two', 2]]);
    expect(channels.find((c) => c.name === 'Aurora News')!.number).toBeGreaterThan(99);
  });
});

describe('Channel health and zapping', () => {
  it('marks channels that failed recently as unavailable', async () => {
    const offline = DEMO_CHANNELS.find((c) => c.name.includes('offline'))!;
    health.reportFailure(offline.key, 'network');
    setup('/live');
    expect(await screen.findByRole('button', { name: new RegExp(`^${offline.name.replace(/[()]/g, '\\$&')}, unavailable last time`) })).toBeInTheDocument();
  });

  it('tunes by typing a channel number in the player', async () => {
    const [first, , third] = DEMO_CHANNELS;
    const user = userEvent.setup();
    const { router } = setup(`/player/live/${encodeURIComponent(first!.key)}`);
    await screen.findByLabelText(`${first!.name} video`);
    await user.keyboard(String(third!.number));
    expect(screen.getByRole('status', { name: `Channel ${third!.number}` })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/player/live/${encodeURIComponent(third!.key)}`), { timeout: 3000 });
    // "Last channel" returns to where we were.
    await user.click(await screen.findByRole('button', { name: 'Last channel' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/player/live/${encodeURIComponent(first!.key)}`));
  });
});

describe('Provenance in the player', () => {
  it('never labels a user source as a demo stream, even with the same public test URL', async () => {
    const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
    const url = DEMO_CHANNELS[0]!.url;
    const s = await manager.add({ type: 'm3u-file', name: 'Mine', text: `#EXTM3U\n#EXTINF:-1,Same URL as demo\n${url}\n`, declaredAuthorized: true });
    await manager.sync(s.id);
    const [mine] = await manager.channels(s.id);
    renderApp(`/player/live/${encodeURIComponent(mine!.key)}`, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false })));
    await screen.findByLabelText('Same URL as demo video', undefined, { timeout: 4000 });
    expect(screen.queryByText(/^Demo stream:/)).not.toBeInTheDocument();
  });

  it('still credits the demo catalogue’s public test streams', async () => {
    const demo = DEMO_CHANNELS[0]!;
    setup(`/player/live/${encodeURIComponent(demo.key)}`);
    await screen.findByLabelText(`${demo.name} video`, undefined, { timeout: 4000 });
    expect(screen.getByText(/^Demo stream:/)).toBeInTheDocument();
  });
});

describe('Adding a source from the link the provider sent', () => {
  const LINK = 'http://tv.example:8080/get.php?username=ana&password=s3cret&type=m3u_plus&output=ts';

  it('pasting the full link into the Xtream server field fills server, username and password', async () => {
    setup('/sources/new');
    fireEvent.change(screen.getByLabelText('Server'), { target: { value: LINK } });
    expect(screen.getByLabelText('Server')).toHaveValue('http://tv.example:8080');
    expect(screen.getByLabelText('Username')).toHaveValue('ana');
    expect(screen.getByLabelText('Password')).toHaveValue('s3cret');
    expect(screen.getByRole('status')).toHaveTextContent(/taken from the link/);
  });

  it('an Xtream link in the M3U tab offers to switch to Xtream Codes', async () => {
    const user = userEvent.setup();
    setup('/sources/new');
    await user.click(screen.getByRole('tab', { name: 'M3U link' }));
    fireEvent.change(screen.getByLabelText('Playlist address'), { target: { value: LINK } });
    await user.click(screen.getByRole('button', { name: 'Use as Xtream Codes' }));
    expect(screen.getByRole('tab', { name: 'Xtream Codes', selected: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveValue('ana');
  });
});
