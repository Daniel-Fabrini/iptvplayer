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
  it('adds a pasted M3U playlist and shows its channels in Live TV next to the demo', async () => {
    const user = userEvent.setup();
    const { router } = setup('/sources/new');
    await addPlaylistByPaste(user);
    const submit = screen.getByRole('button', { name: 'Add source' });
    expect(submit).toBeDisabled(); // authorisation attestation required
    await user.click(screen.getByText(/I confirm I am authorised/));
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(router.state.location.pathname).toBe('/live'));
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(await within(list).findAllByRole('button', { name: /^PT: RTP UM HD/ })).toHaveLength(2); // the fixture lists it twice
    expect(within(list).getByRole('button', { name: /^Aurora News/ })).toBeInTheDocument();
  });

  it('organises imported channels by country and canonical category', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/live');
    const s = await manager.add({ type: 'm3u-file', name: 'P', text: PLAYLIST, authorized: true });
    await act(() => manager.sync(s.id));
    await screen.findByRole('button', { name: /^PT: SPORT TV 1 FHD/ });

    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(screen.getByRole('radio', { name: /^Portugal/ }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    const list = screen.getByRole('list', { name: 'Channels' });
    expect(within(list).queryByRole('button', { name: /^BBC News/ })).not.toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /^Aurora News/ })).not.toBeInTheDocument(); // demo channels have no country
    expect(within(list).getAllByRole('button', { name: /^PT: RTP UM HD/ }).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Sports' }));
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('SPORT TV 1')]);
  });

  it('lists sources with their status and toggles a source on and off', async () => {
    const user = userEvent.setup();
    setup('/sources');
    expect(await screen.findByRole('button', { name: /^NEXUS Demo, Ready/ })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show NEXUS Demo in Live TV' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Show NEXUS Demo in Live TV' })).toHaveAttribute('aria-checked', 'false'));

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
    await user.click(screen.getByText(/I confirm I am authorised/));
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/saved but couldn’t be synced/);
    expect(alert).toHaveTextContent(/import it as a file/);
    await user.click(within(alert).getByRole('button', { name: 'Go to sources' }));
    expect(await screen.findByRole('button', { name: /^provider\.test, Error/ })).toBeInTheDocument();
  });

  it('removes a source after confirmation', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    await manager.add({ type: 'm3u-file', name: 'Temp', text: PLAYLIST, authorized: true });
    await user.click(await screen.findByRole('button', { name: /^Temp,/ }));
    await user.click(screen.getByRole('button', { name: 'Remove source' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Temp,/ })).not.toBeInTheDocument());
    expect((await manager.list()).map((s) => s.name)).toEqual(['NEXUS Demo']);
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
