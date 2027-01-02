import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type Programme } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { guideMemory, setGuideScope } from '../screens/guide/guideScope';

/**
 * TV guide screen (Module 5): states, what OK / Menu / a tap do on each kind of cell, reminders through the existing
 * store, Live TV's way in, the channel filter and the days offered. A small repository: two channels with a guide (one
 * with a 2-day archive), one without; programmes from yesterday to tomorrow 02:00 (fictional).
 */
const H = 3_600_000;
const NOW = new Date(2026, 5, 15, 12, 10).getTime();
const at = (h: number, m = 0, day = 0) => new Date(2026, 5, 15 + day, h, m).getTime();
const ch = (key: string, name: string, epgId: string, number: number, extra: Partial<Channel> = {}): Channel =>
  ({ key, name, epgId, number, group: 'News', url: `http://h/${key}.m3u8`, country: 'PT', ...extra });
const CHANNELS: Channel[] = [
  ch('t:one', 'Test One', 'one', 1, { catchup: { type: 'shift', days: 2 } }),
  ch('t:two', 'Test Two', 'two', 2),
  ch('t:none', 'Test Without Guide', '', 3),
];
function listings(id: string, from: number, to: number): Programme[] {
  const out: Programme[] = [];
  for (let t = from, i = 0; t < to; t += H, i++) out.push({ channelId: id, start: t, stop: t + H, title: `${id} show ${new Date(t).getDate()}-${new Date(t).getHours()}`, description: `Fictional listing ${i}.`, category: 'Talk' });
  return out;
}
class Repo implements ContentRepository {
  constructor(private readonly programmes: Programme[], private readonly chans: Channel[] = CHANNELS) {}
  async channels() { return this.chans; }
  async epg() { return new EpgIndex(this.programmes); }
  async media(): Promise<MediaItem[]> { return []; }
}
const full = () => new Repo([...listings('one', at(0, 0, -1), at(2, 0, 1)), ...listings('two', at(10), at(2, 0, 1))]);

describe('TV guide screen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    localStorage.removeItem('nexus.guide.filter.v1');
    localStorage.removeItem('nexus.guide.country.v1');
    localStorage.removeItem('nexus.reminders.v1');
    // Memory only (Back from the player): a test's place in the grid must not carry into the next one.
    guideMemory.current = null;
    setGuideScope(null);
  });
  afterEach(() => vi.useRealTimers());

  it('without any guide data: says so, with the way to the sources, and draws no grid', async () => {
    renderApp('/guide', new Repo([]));
    expect(await screen.findByRole('heading', { name: 'No TV guide yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /TV guide/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Today,/ })).toBeNull();
  });

  it('a channel without guide is one focusable "no programme information" cell; OK plays the channel', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/guide', full());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    const row = within(grid).getByRole('group', { name: 'Test Without Guide' });
    const cells = row.querySelectorAll('.guide-cell');
    expect(cells).toHaveLength(1);
    expect(cells[0]).toHaveAccessibleName(/^Test Without Guide: no programme information/);
    expect(cells[0]!.textContent).toBe('No programme information');
    (cells[0] as HTMLElement).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/t%3Anone'));
  });

  it('OK on the programme on air plays the channel; Back returns to the same programme', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/guide', full());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    const live = await within(grid).findByRole('button', { name: /^one show 15-12, .*on now/ });
    live.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/t%3Aone'));
    await router.navigate(-1);
    const back = await screen.findByRole('region', { name: /TV guide/ });
    await waitFor(() => expect(back.querySelector('[data-nav-primary]')).toHaveAccessibleName(/^one show 15-12, /));
  });

  it('a tap, hold OK or Menu opens a programme\'s details; past programmes offer the archive only where catch-up allows it', async () => {
    const user = userEvent.setup();
    renderApp('/guide', full());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    // A tap on the programme on air: its details (Watch now, from the start in the archive), not the player.
    await user.click(await within(grid).findByRole('button', { name: /^one show 15-12, / }));
    let sheet = await screen.findByRole('dialog', { name: 'one show 15-12' });
    expect(within(sheet).getByRole('button', { name: 'Watch now' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Watch from the start (archive)' })).toBeInTheDocument();
    await user.click(within(sheet).getAllByRole('button', { name: 'Close' }).at(-1)!);
    // Menu on a past programme of the archive channel: Watch (archive).
    const past = within(grid).getByRole('button', { name: /^one show 15-11, .*ended, in the archive/ });
    past.focus();
    await user.keyboard('{ContextMenu}');
    sheet = await screen.findByRole('dialog', { name: 'one show 15-11' });
    expect(within(sheet).getByRole('button', { name: 'Watch (archive)' })).toBeInTheDocument();
    expect(within(sheet).getByText('Ended')).toBeInTheDocument();
    await user.click(within(sheet).getAllByRole('button', { name: 'Close' }).at(-1)!);
    // A past programme of a channel without archive: the reason, and only "Watch channel now".
    await user.click(within(grid).getByRole('button', { name: /^two show 15-11, .*ended$/ }));
    sheet = await screen.findByRole('dialog', { name: 'two show 15-11' });
    expect(within(sheet).getByText(/no archive from your provider/)).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: /archive/i })).toBeNull();
    expect(within(sheet).getByRole('button', { name: 'Watch channel now' })).toBeInTheDocument();
  });

  it('Left from the earliest programme in view goes to the channel; Left there goes back in time; Right enters at that time', async () => {
    const user = userEvent.setup();
    renderApp('/guide', full());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    // The window opens at 11:30 (now 12:10); the programme on air started at 12:00, the one before it at 11:00.
    (await within(grid).findByRole('button', { name: /^one show 15-12, / })).focus();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toHaveAccessibleName(/^one show 15-11, /); // still partly in view: focused (the window shows it)
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toHaveAccessibleName(/^Watch Test One, Channel 1, Archive 2 d/); // 10:00–11:00 is out of view: the channel
    await user.keyboard('{ArrowLeft}{ArrowLeft}'); // two hours back in time, focus stays on the channel
    expect(document.activeElement).toHaveAccessibleName(/^Watch Test One/);
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAccessibleName(/^one show 15-9, .*ended, in the archive/);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveAccessibleName(/^Test Two: no programme information/); // Test Two's guide starts at 10:00
  });

  it('Remind me on a future programme uses the reminders store; the programme then shows it', async () => {
    const user = userEvent.setup();
    renderApp('/guide', full());
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    const future = await within(grid).findByRole('button', { name: /^two show 15-13, / });
    future.focus();
    await user.keyboard('{Enter}');
    const sheet = await screen.findByRole('dialog', { name: 'two show 15-13' });
    await user.click(within(sheet).getByRole('button', { name: 'Remind me' }));
    await user.click(within(sheet).getByRole('radio', { name: '5 min before' }));
    expect(within(sheet).getByText('Reminder set · 5 min before')).toBeInTheDocument();
    const saved = JSON.parse(localStorage.getItem('nexus.reminders.v1')!) as { channelKey: string; start: number; leadMinutes: number }[];
    expect(saved).toEqual([expect.objectContaining({ channelKey: 't:two', start: at(13), leadMinutes: 5 })]);
    await user.click(within(sheet).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(within(grid).getByRole('button', { name: /^two show 15-13, .*reminder set/ })).toBeInTheDocument();
  });

  it('days: today and tomorrow while the guide has programmes; yesterday only with catch-up and data', async () => {
    const user = userEvent.setup();
    renderApp('/guide', full());
    await screen.findByRole('region', { name: /TV guide/ });
    const days = within(screen.getByRole('group', { name: 'Days' })).getAllByRole('button').map((b) => b.textContent);
    expect(days).toEqual(['Yesterday', 'Today', 'Tomorrow']);
    await user.click(screen.getByRole('button', { name: /^Tomorrow,/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Tomorrow,/ })).toHaveAttribute('aria-pressed', 'true'));
    await user.click(screen.getByRole('button', { name: 'Back to now' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Today,/ })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('no catch-up in the list: no past day', async () => {
    renderApp('/guide', new Repo(listings('two', at(10), at(2, 0, 1)), [CHANNELS[1]!, CHANNELS[2]!]));
    await screen.findByRole('region', { name: /TV guide/ });
    expect(within(screen.getByRole('group', { name: 'Days' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Today', 'Tomorrow']);
  });

  it('favourites only: an empty filter says so and shows the way back', async () => {
    const user = userEvent.setup();
    renderApp('/guide', full());
    await screen.findByRole('region', { name: /TV guide/ });
    await user.click(screen.getByRole('button', { name: 'Show favourite channels only' }));
    expect(await screen.findByText('No channels here')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all channels' }));
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    expect(within(grid).getAllByRole('group')).toHaveLength(3);
  });

  it('Live TV\'s channel guide opens the TV guide on that channel, at now', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live', full());
    await user.click(await screen.findByRole('button', { name: 'Guide for Test Two' }));
    const sheet = await screen.findByRole('dialog', { name: /Test Two/ });
    await user.click(within(sheet).getByRole('button', { name: 'Open in the TV guide' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/guide'));
    expect(router.state.location.search).toContain('channel=t%3Atwo');
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    await waitFor(() => expect(grid.querySelector('[data-nav-primary]')).toHaveAccessibleName(/^two show 15-12, .*on now/));
  });
});
