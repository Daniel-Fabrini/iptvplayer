import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { reminders } from '../state/reminders';
import { catchupErrorKey } from '../player/PlayerScreen';

const H = 3_600_000;
const now = Date.now();
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const futureStart = Math.floor((now + 3 * H) / 60_000) * 60_000;
const pastStart = Math.floor((now - 5 * H) / 60_000) * 60_000;
const PLAYLIST = '#EXTM3U url-tvg="https://epg.test/g.xml"\n'
  + '#EXTINF:-1 tvg-id="arch.pt" catchup="shift" catchup-days="2",Archive One\nhttp://h/1.m3u8\n'
  + '#EXTINF:-1 tvg-id="plain.pt",Plain Two\nhttp://h/2.m3u8\n';
const XMLTV = `<?xml version="1.0"?><tv>
<channel id="arch.pt"><display-name>Archive One</display-name></channel>
<channel id="plain.pt"><display-name>Plain Two</display-name></channel>
<programme start="${stamp(pastStart)}" stop="${stamp(pastStart + H)}" channel="plain.pt"><title>Old News</title></programme>
<programme start="${stamp(now - H)}" stop="${stamp(futureStart)}" channel="plain.pt"><title>Now Show</title></programme>
<programme start="${stamp(futureStart)}" stop="${stamp(futureStart + H)}" channel="plain.pt"><title>Late Movie</title></programme>
</tv>`;

async function setup() {
  const fetch: FetchLike = async (url) => new Response(url.includes('epg.test') ? XMLTV : PLAYLIST);
  const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
  const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
  await manager.sync(s.id);
  return new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
}

describe('programme reminders and guide states', () => {
  afterEach(() => { delete window.NexusAndroid; });

  it('creates a reminder from the channel guide, asks for notifications once (shell), edits and cancels it', async () => {
    const remindersSchedule = vi.fn((_j: string) => true);
    const requestNotifications = vi.fn(() => { setTimeout(() => window.__nexusNotifications?.('granted'), 0); return true; });
    window.NexusAndroid = { play: vi.fn(() => true), version: () => 'test', remindersSchedule, notificationStatus: () => 'default', requestNotifications, exactAlarms: () => true };
    const user = userEvent.setup();
    const repo = await setup();
    const { router } = renderApp('/live', repo);
    // Catch-up is shown only for the channel whose provider declares it.
    expect(await screen.findByText('Catch-up 2 d')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Guide for Plain Two' }));
    let guide = await screen.findByRole('dialog', { name: /Plain Two/ });
    // Earlier programmes are one step away (not only now/next).
    expect(within(guide).queryByText('Old News')).toBeNull();
    await user.click(within(guide).getByRole('button', { name: 'Earlier programmes' }));
    guide = screen.getByRole('dialog', { name: /Plain Two/ });
    await user.click(await within(guide).findByRole('button', { name: /Old News/ }));
    let sheet = await screen.findByRole('dialog', { name: 'Old News' });
    expect(within(sheet).getByText('Not available to replay')).toBeInTheDocument();
    expect(within(sheet).getByText(/no archive from your provider/)).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Remind me' })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));

    await user.click(within(guide).getByRole('button', { name: /Late Movie/ }));
    sheet = await screen.findByRole('dialog', { name: 'Late Movie' });
    expect(within(sheet).getByText(/^Up next/)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Remind me' }));
    await user.click(within(sheet).getByRole('radio', { name: '10 min before' }));
    expect(await within(sheet).findByText('Reminder set · 10 min before')).toBeInTheDocument();
    await waitFor(() => expect(requestNotifications).toHaveBeenCalledTimes(1));
    const alarms = JSON.parse(remindersSchedule.mock.calls.at(-1)![0]) as { at: number; title: string }[];
    expect(alarms).toEqual([expect.objectContaining({ title: 'Late Movie', at: futureStart - 10 * 60_000 })]);
    expect(within(sheet).getByText(/even when the app is closed/)).toBeInTheDocument();

    // Reminders screen: change lead time, cancel only after confirming.
    await router.navigate('/settings/reminders');
    expect(await screen.findByText('Late Movie')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change when to remind you for Late Movie' }));
    await user.click(screen.getByRole('radio', { name: '30 min before' }));
    expect(reminders.list()[0]!.leadMinutes).toBe(30);
    await user.click(screen.getByRole('button', { name: 'Cancel reminder' }));
    const confirm = screen.getByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Keep it' }));
    expect(reminders.list()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Cancel reminder' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel reminder' }));
    expect(await screen.findByText('No reminders')).toBeInTheDocument();
    expect(requestNotifications).toHaveBeenCalledTimes(1);
  });

  it('in a browser says reminders work only while the app is open', async () => {
    const user = userEvent.setup();
    const repo = await setup();
    renderApp('/live', repo);
    await user.click(await screen.findByRole('button', { name: 'Guide for Plain Two' }));
    await user.click(await screen.findByRole('button', { name: /Late Movie/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Late Movie' });
    expect(within(sheet).getByText(/only work while NEXUS is open/)).toBeInTheDocument();
  });

  it('explains catch-up failures specifically', () => {
    expect(catchupErrorKey('access-denied')).toBe('player.catchup.access-denied');
    expect(catchupErrorKey('not-found')).toBe('player.catchup.not-found');
    expect(catchupErrorKey('slow-start')).toBe('player.catchup.timeout');
    expect(catchupErrorKey('server')).toBe('player.catchup.server');
    expect(catchupErrorKey('decoder')).toBeUndefined();
  });
});
