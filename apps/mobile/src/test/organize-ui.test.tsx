import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { channelPrefs } from '../state/channelPrefs';
import { ORGANIZE_KEY, organize } from '../state/organize';

const PLAYLIST = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-chno="1" group-title="PT | Generalistas",RTP 1 SD', 'http://h/1.m3u8',
  '#EXTINF:-1 tvg-chno="2" group-title="PT | Generalistas",RTP 1 FHD', 'http://h/2.m3u8',
  '#EXTINF:-1 tvg-chno="3" group-title="PT | Desporto",Sport TV 1', 'http://h/3.m3u8',
  '#EXTINF:-1 tvg-chno="4" group-title="PT | Desporto",##### DESPORTO #####', 'http://h/4.m3u8',
].join('\n');

async function setup(path: string) {
  const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
  const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
  const s = await manager.add({ type: 'm3u-file', name: 'Mine', text: PLAYLIST, declaredAuthorized: true });
  await manager.sync(s.id);
  return { manager, repo, id: s.id, ...renderApp(path, repo) };
}

describe('Live TV channel versions', () => {
  it('lists each channel once (duplicates hidden by default), lets the user choose another version and split', async () => {
    const user = userEvent.setup();
    await setup('/live');
    await screen.findByText('RTP 1 FHD');
    expect(screen.queryByText('RTP 1 SD')).toBeNull();
    // TV / keyboard: the Menu key on the row opens its options (same sheet as a phone long-press).
    fireEvent.keyDown(screen.getByText('RTP 1 FHD').closest('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(within(await screen.findByRole('dialog', { name: 'RTP 1 FHD' })).getByRole('button', { name: 'Quality · FHD · 2 versions' }));
    const sheet = await screen.findByRole('dialog', { name: 'Quality · RTP 1 FHD' });
    expect(within(sheet).getByText('Preferred')).toBeInTheDocument();
    // Short readable labels, best quality first.
    expect(within(sheet).getAllByRole('button', { name: /^Play / }).map((b) => b.textContent)).toEqual(['FHD', 'SD']);
    await user.click(within(sheet).getByRole('button', { name: 'Prefer this version' }));
    expect(Object.values(organize.get().preferredVariant)[0]).toContain('rtp 1 sd');
    await user.click(within(sheet).getByRole('button', { name: 'Done' }));
    await screen.findByText('RTP 1 SD');
    expect(screen.queryByText('RTP 1 FHD')).toBeNull();
    // "Not the same channel": both are listed again, and the choice is persisted.
    fireEvent.keyDown(screen.getByText('RTP 1 SD').closest('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(within(await screen.findByRole('dialog', { name: 'RTP 1 SD' })).getByRole('button', { name: 'Quality · SD · 2 versions' }));
    const sheet2 = await screen.findByRole('dialog', { name: 'Quality · RTP 1 SD' });
    await user.click(within(sheet2).getAllByRole('button', { name: 'Not the same channel' })[0]!);
    await screen.findByText('RTP 1 FHD');
    expect(screen.getAllByText('RTP 1 SD').length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem(ORGANIZE_KEY)!).splitVariants).toHaveLength(1);
  });
});

describe('Live TV rows on a phone', () => {
  it('keeps the name and programme visible and moves versions, groups and lock into a long-press sheet', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 599px'), media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      await setup('/live');
      await screen.findByText('RTP 1 FHD');
      // Only the favourite star (and the guide icon when the channel has a guide) sit beside the name.
      expect(screen.queryByRole('button', { name: 'More options for RTP 1 FHD' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Versions of RTP 1 FHD/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add RTP 1 FHD to a group' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Lock RTP 1 FHD' })).toBeNull();
      // Long-press (contextmenu on Android WebView) opens the channel options.
      fireEvent.contextMenu(screen.getByText('RTP 1 FHD').closest('.live-channel-with-guide')!);
      const sheet = await screen.findByRole('dialog', { name: 'RTP 1 FHD' });
      expect(within(sheet).getByRole('button', { name: 'Add to a group' })).toBeInTheDocument();
      expect(within(sheet).getByRole('button', { name: 'Protect channel' })).toBeInTheDocument();
      expect(within(sheet).queryByRole('button', { name: 'Guide' })).toBeNull(); // no guide id in this playlist: no dead button
      await user.click(within(sheet).getByRole('button', { name: 'Quality · FHD · 2 versions' }));
      expect(await screen.findByRole('dialog', { name: 'Quality · RTP 1 FHD' })).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('Custom groups', () => {
  it('adds a channel to a new group from Live TV and filters by it', async () => {
    const user = userEvent.setup();
    await setup('/live');
    fireEvent.keyDown((await screen.findByText('Sport TV 1')).closest('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(within(await screen.findByRole('dialog', { name: 'Sport TV 1' })).getByRole('button', { name: 'Add to a group' }));
    const sheet = await screen.findByRole('dialog', { name: 'Groups for Sport TV 1' });
    await user.type(within(sheet).getByLabelText('New group name'), 'Bola');
    await user.click(within(sheet).getByRole('button', { name: 'Create group' }));
    expect(within(sheet).getByLabelText('Bola')).toBeChecked();
    await user.click(within(sheet).getByRole('button', { name: 'Done' }));
    const chips = screen.getAllByRole('button', { name: 'Bola' });
    await user.click(chips[0]!);
    await waitFor(() => expect(screen.queryByText('RTP 1 FHD')).toBeNull());
    expect(screen.getByText('Sport TV 1')).toBeInTheDocument();
  });

  it('creates, renames, deletes (with confirmation) and restores a group', async () => {
    const user = userEvent.setup();
    const { router } = await setup('/settings/organize');
    await user.click(await screen.findByRole('button', { name: /Custom groups/ }));
    await user.type(await screen.findByLabelText('New group name'), 'Noticias');
    await user.click(screen.getByRole('button', { name: 'Create group' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Noticias' }));
    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Info');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(organize.get().groups[0]!.name).toBe('Info');
    await act(() => router.navigate(-1));
    await user.click(await screen.findByRole('button', { name: 'Delete group: Info' }));
    expect(organize.get().groups).toHaveLength(1); // nothing deleted before confirming
    await user.click(screen.getByRole('button', { name: 'Delete group' }));
    expect(organize.get().groups).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(organize.get().groups.map((g) => g.name)).toEqual(['Info']);
  });
});

describe('Automatic rules', () => {
  it('adds a suggestion disabled, then enabling it fills the group', async () => {
    const user = userEvent.setup();
    await setup('/settings/organize/rules');
    await user.click((await screen.findAllByRole('button', { name: /^Add suggestion: Name contains/ }))[0]!);
    const rule = organize.get().rules[0]!;
    expect(rule.enabled).toBe(false);
    expect(organize.get().groups[0]!.name).toBe('Sport');
    await user.click(screen.getByRole('switch', { name: `Enable ${rule.name}` }));
    expect(organize.get().rules[0]!.enabled).toBe(true);
    expect(await screen.findByText(/Sport · [1-9]\d* channels? match/)).toBeInTheDocument();
  });

  it('device test: an added suggestion leaves the list; summaries drop the form hint; a rule named after its condition does not repeat it', async () => {
    const user = userEvent.setup();
    await setup('/settings/organize/rules');
    expect(await screen.findByRole('button', { name: 'Add suggestion: Country is: PT' })).toBeInTheDocument(); // not "Country is (code, e.g. PT): PT"
    await user.click(screen.getByRole('button', { name: /^Add suggestion: Name contains/ }));
    expect(screen.queryByRole('button', { name: /^Add suggestion: Name contains/ })).toBeNull(); // offered once
    const row = screen.getByRole('button', { name: /^Edit rule: Name contains: sport/ }).closest('li')!;
    expect(within(row).getAllByText(/Name contains: sport/)).toHaveLength(1); // the name says it; no second line
    // Every suggestion added: the section goes away.
    for (const b of screen.getAllByRole('button', { name: /^Add suggestion:/ })) await user.click(b);
    expect(screen.queryByRole('heading', { name: 'Suggestions' })).toBeNull();
  });
});

describe('List cleanup', () => {
  it('hides invalid entries after confirmation and can undo', async () => {
    const user = userEvent.setup();
    const { id, repo } = await setup('/settings/organize/cleanup');
    const row = (await screen.findByText('Empty or invalid names')).closest('li')!;
    await waitFor(() => expect(within(row).getByText('1')).toBeInTheDocument());
    await user.click(within(row).getByRole('button', { name: 'Review' }));
    const sheet = await screen.findByRole('dialog', { name: 'Empty or invalid names' });
    await user.click(within(sheet).getByRole('button', { name: 'Hide 1 channel' }));
    expect(channelPrefs.forSource(id).hiddenChannels ?? []).toEqual([]);
    await user.click(within(sheet).getByRole('button', { name: 'Confirm' }));
    expect(channelPrefs.forSource(id).hiddenChannels).toHaveLength(1);
    expect((await repo.channels()).some((c) => c.name.startsWith('#####'))).toBe(false);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(channelPrefs.forSource(id).hiddenChannels).toEqual([]);
  });
});
