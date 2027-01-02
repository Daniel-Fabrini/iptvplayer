import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { setChannelLocked, setParentalPin } from '../state/parentalPin';

const H = 3_600_000;
const now = Date.now();
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
// Ends 1.5 h ago: after "Earlier" the guide shows from (now floored to the half hour) − 2 h, so the programme is
// visible whatever minute the test runs (ending exactly 2 h ago hid it when a half hour began during the test).
const pastStart = Math.floor((now - 2.5 * H) / 60_000) * 60_000;
const pastStop = pastStart + H;
const PLAYLIST = '#EXTM3U url-tvg="https://epg.test/g.xml"\n'
  + '#EXTINF:-1 tvg-id="arch.pt" catchup="shift" catchup-days="2",Archive One\nhttp://h/1.m3u8\n'
  + '#EXTINF:-1 tvg-id="plain.pt",Plain Two\nhttp://h/2.m3u8\n';
const XMLTV = `<?xml version="1.0"?><tv>
<channel id="arch.pt"><display-name>Archive One</display-name></channel>
<channel id="plain.pt"><display-name>Plain Two</display-name></channel>
<programme start="${stamp(pastStart)}" stop="${stamp(pastStop)}" channel="arch.pt"><title>Old Match</title></programme>
<programme start="${stamp(pastStart)}" stop="${stamp(pastStop)}" channel="plain.pt"><title>Old News</title></programme>
<programme start="${stamp(now - H)}" stop="${stamp(now + H)}" channel="arch.pt"><title>Live Match</title></programme>
</tv>`;

async function setup() {
  const fetch: FetchLike = async (url) => new Response(url.includes('epg.test') ? XMLTV : PLAYLIST);
  const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
  const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
  await manager.sync(s.id);
  const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
  const channels = await repo.channels();
  return { repo, arch: channels.find((c) => c.name === 'Archive One')!, plain: channels.find((c) => c.name === 'Plain Two')! };
}

describe('catch-up (archive replay)', () => {
  afterEach(() => { delete window.NexusAndroid; });

  it('keeps past programmes for archive channels and offers replay only where the provider declares it', async () => {
    const play = vi.fn((_r: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    const user = userEvent.setup();
    const { repo } = await setup();
    expect((await repo.epg()).programmeAt('arch.pt', pastStart + 1)?.title).toBe('Old Match');
    const { router } = renderApp('/live', repo);
    await screen.findByRole('list', { name: 'Channels' });
    await user.click(screen.getByRole('button', { name: 'TV Guide' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/guide'));
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    // The channel with an archive says so; the guide opens at now with the past hours (kept for catch-up) just left of it.
    expect(within(grid).getByRole('button', { name: /^Watch Archive One.*Archive 2 d/ })).toBeInTheDocument();
    expect(within(grid).getByRole('button', { name: /^Watch Plain Two/ }).getAttribute('aria-label')).not.toMatch(/Archive/);

    // Channel without archive: past programme explains why it can't be replayed (only "Watch channel now").
    await user.click(await within(grid).findByRole('button', { name: /^Old News,.*ended/ }));
    let sheet = await screen.findByRole('dialog', { name: 'Old News' });
    expect(within(sheet).getByText(/no archive from your provider/)).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: /archive/i })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Watch channel now' })).toBeInTheDocument();
    await user.click(within(sheet).getAllByRole('button', { name: 'Close' })[0]!);

    await user.click(await within(grid).findByRole('button', { name: /^Old Match,.*in the archive/ }));
    sheet = await screen.findByRole('dialog', { name: 'Old Match' });
    await user.click(within(sheet).getByRole('button', { name: 'Watch (archive)' }));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const req = JSON.parse(play.mock.calls[0]![0]) as { live: boolean; items: { url: string; title: string }[]; index: number };
    expect(req.live).toBe(false);
    expect(req.items).toHaveLength(1); // no zapping out of an archive programme
    expect(req.items[0]!.title).toContain('Old Match');
    expect(req.items[0]!.url).toMatch(new RegExp(`^http://h/1\\.m3u8\\?utc=${pastStart / 1000}&lutc=\\d+$`));
    await waitFor(() => expect(router.state.location.pathname).not.toMatch(/catchup/));
  });

  it('refuses an archive route for a channel without catch-up', async () => {
    const play = vi.fn((_r: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    const { repo, plain } = await setup();
    renderApp(`/player/catchup/${encodeURIComponent(plain.key)}?start=${pastStart}&stop=${pastStop}`, repo);
    expect(await screen.findByText(/not found|isn't available|not available/i)).toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();
  });

  it('a locked archive channel plays its past programme after the PIN (the pass is for the channel)', async () => {
    const play = vi.fn((_r: string) => true);
    window.NexusAndroid = { play, version: () => 'test' };
    const user = userEvent.setup();
    const { repo, arch } = await setup();
    await setParentalPin('135790');
    setChannelLocked(arch.key, true);
    renderApp(`/player/catchup/${encodeURIComponent(arch.key)}?start=${pastStart}&stop=${pastStop}`, repo);
    const gate = await screen.findByRole('dialog', { name: 'Protected channel' });
    expect(play).not.toHaveBeenCalled();
    await user.type(within(gate).getByLabelText('Six-digit PIN'), '135790');
    await user.click(within(gate).getByRole('button', { name: 'Unlock & watch' }));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    setChannelLocked(arch.key, false);
  });
});
