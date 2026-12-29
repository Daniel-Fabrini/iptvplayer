import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { channelPrefs } from '../state/channelPrefs';
import { library } from '../state/library';

afterEach(() => channelPrefs.reload());

const PLAYLIST = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-chno="1" group-title="News",Alpha News', 'http://h/1.m3u8',
  '#EXTINF:-1 tvg-chno="2" group-title="News",Beta News', 'http://h/2.m3u8',
  '#EXTINF:-1 tvg-chno="3" group-title="Kids",Gamma Kids', 'http://h/3.m3u8',
  '#EXTINF:-1 tvg-chno="4" group-title="Kids",Gamma Kids', 'http://h/3b.m3u8',
].join('\n');

async function setup(text = PLAYLIST, path?: (id: string) => string) {
  const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
  const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
  const s = await manager.add({ type: 'm3u-file', name: 'Mine', text, declaredAuthorized: true });
  await manager.sync(s.id);
  return { manager, repo, id: s.id, ...renderApp(path ? path(s.id) : `/sources/${s.id}/manage`, repo) };
}

describe('Manage channels (/sources/:id/manage)', () => {
  it('is reachable from the source page and from Settings', async () => {
    const user = userEvent.setup();
    const { router, id } = await setup(PLAYLIST, (x) => `/sources/${x}`);
    await user.click(await screen.findByRole('button', { name: 'Manage channels & groups' }));
    expect(router.state.location.pathname).toBe(`/sources/${id}/manage`);
    await act(() => router.navigate('/settings'));
    await user.click(await screen.findByRole('button', { name: /Manage channels/ }));
    await user.click(await screen.findByRole('button', { name: /^Mine/ }));
    expect(router.state.location.pathname).toBe(`/sources/${id}/manage`);
  });

  it('hides a channel everywhere, applied in the repository', async () => {
    const user = userEvent.setup();
    const { repo } = await setup();
    const list = await screen.findByRole('list', { name: 'Channels' });
    await user.click(within(list).getByRole('button', { name: 'Hide Beta News' }));
    expect(within(list).getByRole('button', { name: 'Show Beta News' })).toHaveAttribute('aria-pressed', 'true');
    expect((await repo.channels()).some((c) => c.name === 'Beta News')).toBe(false);
    await user.click(within(list).getByRole('button', { name: 'Show Beta News' }));
    expect((await repo.channels()).some((c) => c.name === 'Beta News')).toBe(true);
  });

  it('reorders channels within a group and favourites a channel', async () => {
    const user = userEvent.setup();
    const { repo } = await setup();
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getByRole('button', { name: 'Move Alpha News up' })).toBeDisabled();
    await user.click(within(list).getByRole('button', { name: 'Move Beta News up' }));
    expect((await repo.channels()).filter((c) => c.group === 'News').map((c) => c.name)).toEqual(['Beta News', 'Alpha News']);
    await user.click(within(list).getByRole('button', { name: 'Favourite Alpha News' }));
    expect(library.get().favoriteChannels).toHaveLength(1);
  });

  it('favourites, hides and moves groups', async () => {
    const user = userEvent.setup();
    const { repo, id } = await setup();
    await user.click(await screen.findByRole('tab', { name: 'Groups' }));
    await user.click(await screen.findByRole('button', { name: 'Move Kids to the top' }));
    expect(channelPrefs.forSource(id).groupOrder).toEqual(['Kids', 'News']);
    await user.click(screen.getByRole('button', { name: 'Hide Kids' }));
    expect((await repo.channels()).some((c) => c.group === 'Kids')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Favourite group News' }));
    expect(channelPrefs.forSource(id).favoriteGroups).toEqual(['News']);
  });

  it('validates channel numbers (range and conflicts); duplicates are hidden unless turned off', async () => {
    const user = userEvent.setup();
    const { repo, id } = await setup();
    const list = await screen.findByRole('list', { name: 'Channels' });
    await user.click(within(list).getByRole('button', { name: 'Channel number for Beta News' }));
    const field = await screen.findByLabelText('Number');
    await user.clear(field);
    await user.type(field, '1');
    await user.click(screen.getByRole('button', { name: 'Set number' }));
    expect(await screen.findByText('Number 1 is already used by Alpha News.')).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '0');
    await user.click(screen.getByRole('button', { name: 'Set number' }));
    expect(await screen.findByText('Use a number from 1 to 99999.')).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '42');
    await user.click(screen.getByRole('button', { name: 'Set number' }));
    await waitFor(async () => expect((await repo.channels()).find((c) => c.name === 'Beta News')!.number).toBe(42));

    // "Hide duplicate channels" is on unless turned off: the copy is listed inside its channel, never removed.
    const dedupe = screen.getByRole('switch', { name: 'Hide duplicate channels in this source' });
    expect(dedupe).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/1 extra version \(SD, HD, FHD…\) is listed inside its channel/)).toBeInTheDocument();
    expect(within(list).getByText('Other version')).toBeInTheDocument();
    expect((await repo.channels()).filter((c) => c.name === 'Gamma Kids')).toHaveLength(2);
    await user.click(dedupe);
    expect(channelPrefs.forSource(id).hideDuplicates).toBe(false);
    expect(dedupe).toHaveAttribute('aria-checked', 'false');
    expect(within(list).queryByText('Other version')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Restore original order and visibility' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(channelPrefs.forSource(id)).toEqual({});
  });

  it('renders only a window of rows for 20 000 channels, and debounces search', async () => {
    const lines = ['#EXTM3U'];
    for (let i = 0; i < 20_000; i++) lines.push(`#EXTINF:-1 group-title="G${i % 50}",Channel ${String(i).padStart(5, '0')}`, `http://h/${i}.ts`);
    lines.push('#EXTINF:-1 group-title="G1",Zeta Unique', 'http://h/zeta.ts');
    const user = userEvent.setup();
    await setup(lines.join('\n'));
    const list = await screen.findByRole('list', { name: 'Channels' }, { timeout: 10_000 });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(100);
    expect(rows[0]).toHaveAttribute('aria-setsize', '20001');

    await user.type(screen.getByRole('searchbox', { name: 'Search channels' }), 'zeta');
    // Not filtered on every keystroke: the list is unchanged right after typing…
    expect(within(list).getAllByRole('listitem')[0]).toHaveAttribute('aria-setsize', '20001');
    // …and filtered once typing pauses (200 ms).
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Channels' })).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent('1 channel');
  }, 30_000);
});
