import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { channelPrefs } from '../state/channelPrefs';

afterEach(() => channelPrefs.reload());

const PLAYLIST = '#EXTM3U url-tvg="https://epg.test/g.xml"\n#EXTINF:-1 tvg-id="one.pt",One\nhttp://h/1.m3u8\n#EXTINF:-1,Second Channel\nhttp://h/2.m3u8\n';
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const now = Date.now();
const XMLTV = `<?xml version="1.0"?><tv>
<channel id="one.pt"><display-name>One</display-name></channel>
<channel id="dois.pt"><display-name>Canal Dois</display-name></channel>
<programme start="${stamp(now - 3600_000)}" stop="${stamp(now + 3600_000)}" channel="one.pt"><title>Now on One</title></programme>
<programme start="${stamp(now - 3600_000)}" stop="${stamp(now + 3600_000)}" channel="dois.pt"><title>Now on Dois</title></programme>
</tv>`;

describe('Guide mapping (/sources/:id/epg)', () => {
  it('lists channels with their guide channel, filters unmatched ones, and a manual choice wins after a guide update', async () => {
    const user = userEvent.setup();
    const fetch: FetchLike = async (url) => new Response(url.includes('epg.test') ? XMLTV : PLAYLIST);
    const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j), manualGuideIds: (id) => channelPrefs.manualGuideIds(id) });
    const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await manager.sync(s.id);
    renderApp(`/sources/${s.id}/epg`, repo);

    expect(await screen.findByText('1 of 2 channels have a guide')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Channels' });
    expect(within(list).getByRole('button', { name: 'Choose guide channel for One: One' })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Unmatched only' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);

    await user.click(within(list).getByRole('button', { name: 'Choose guide channel for Second Channel: No guide' }));
    const sheet = screen.getByRole('dialog');
    await user.type(within(sheet).getByRole('searchbox', { name: 'Search guide channels' }), 'dois');
    await user.click(await within(sheet).findByRole('button', { name: /Canal Dois/ }));
    const key = (await manager.channels(s.id)).find((c) => c.name === 'Second Channel')!.key;
    expect(channelPrefs.forSource(s.id).epgMap).toEqual({ [key]: 'dois.pt' });
    // The guide stored at the last update only kept matched channels: an update is suggested.
    expect(await screen.findByRole('note')).toHaveTextContent(/Update the guide/);

    await manager.syncGuide(s.id);
    await waitFor(() => expect(screen.queryByRole('note')).not.toBeInTheDocument());
    expect(screen.getByText('2 of 2 channels have a guide')).toBeInTheDocument();
    const second = (await repo.channels()).find((c) => c.name === 'Second Channel')!;
    expect(second.epgId).toBe('dois.pt');
    expect((await repo.epg()).programmeAt('dois.pt', now)?.title).toBe('Now on Dois');

    // Back to automatic.
    await user.click(screen.getByRole('switch', { name: 'Unmatched only' }));
    await user.click(screen.getByRole('button', { name: /^Choose guide channel for Second Channel/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back to automatic' }));
    expect(channelPrefs.forSource(s.id).epgMap ?? {}).toEqual({});
  });

  it('a choice made for one version of a channel applies to all its versions (device test: ESPN FHD / FHD² / HD…)', async () => {
    const user = userEvent.setup();
    const list3 = '#EXTM3U url-tvg="https://epg.test/g.xml"\n#EXTINF:-1 tvg-id="one.pt",ESPN FHD\nhttp://h/1.m3u8\n#EXTINF:-1 tvg-id="one.pt",ESPN FHD²\nhttp://h/2.m3u8\n#EXTINF:-1 tvg-id="one.pt",ESPN HD\nhttp://h/3.m3u8\n';
    const fetch: FetchLike = async (url) => new Response(url.includes('epg.test') ? XMLTV : list3);
    const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j), manualGuideIds: (id) => channelPrefs.manualGuideIds(id) });
    const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await manager.sync(s.id);
    renderApp(`/sources/${s.id}/epg`, repo);
    const list = await screen.findByRole('list', { name: 'Channels' });
    await user.click(await within(list).findByRole('button', { name: /^Choose guide channel for ESPN HD/ }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByText('Applies to the 3 versions of this channel.')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'No guide for this channel' }));
    const map = channelPrefs.forSource(s.id).epgMap ?? {};
    expect(Object.keys(map)).toHaveLength(3);
    expect(Object.values(map).every((v) => v === null)).toBe(true);
  });
});

