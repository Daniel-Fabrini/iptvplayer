import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { matchdaySettings, MATCHDAY_SETTINGS_KEY } from '../matchday/settings';
import { matchdayStore } from '../matchday/store';
import { inbox } from '../matchday/inbox';
import { timeZoneStore } from '../matchday/timezone';
import { fdMatch, jsonResponse } from '../matchday/fixtures';
import { notificationPermission } from '../matchday/permissions';

const NOW = Date.UTC(2026, 11, 5, 15, 0);
const iso = (ms: number) => new Date(ms).toISOString().replace('.000', '');
const LIVE = fdMatch(11, iso(NOW - 30 * 60_000), 'IN_PLAY', { minute: 31 });
const NEXT = fdMatch(12, iso(NOW + 3 * 3_600_000), 'TIMED', {
  competition: { id: 2021, name: 'Premier League', code: 'PL' }, area: { name: 'England', code: 'ENG' },
  homeTeam: { id: 57, name: 'Arsenal FC', shortName: 'Arsenal', tla: 'ARS' }, awayTeam: { id: 61, name: 'Chelsea FC', shortName: 'Chelsea', tla: 'CHE' },
});
const DONE = fdMatch(13, iso(NOW - 4 * 3_600_000), 'FINISHED', { homeTeam: { id: 503, name: 'FC Porto', shortName: 'Porto', tla: 'FCP' }, awayTeam: { id: 5613, name: 'SC Braga', shortName: 'Braga', tla: 'BRA' } });

function stubApi() {
  const fetchFn = vi.fn(async (url: string) => {
    if (/\/matches\/12$/.test(url)) return jsonResponse(NEXT);
    if (/\/matches\/11$/.test(url)) return jsonResponse(LIVE);
    if (/\/matches\?/.test(url)) return jsonResponse({ matches: [LIVE, NEXT, DONE] });
    return new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchFn);
  return fetchFn;
}

const channel = (key: string, name: string, epgId: string): Channel => ({ key, name, epgId, group: 'Sport', url: `https://cdn.example/${key}.m3u8`, sourceId: 'x1' });
function repo(): ContentRepository {
  const guide = new EpgIndex([
    { channelId: 'arena.uk', title: 'Live: Arsenal v Chelsea', start: NOW + 2.75 * 3_600_000, stop: NOW + 5 * 3_600_000 },
    { channelId: 'sport1.pt', title: 'Futebol: Liga', start: NOW + 2.75 * 3_600_000, stop: NOW + 5 * 3_600_000 },
  ]);
  return { channels: async () => [channel('x1:arena', 'Arena Sports', 'arena.uk'), channel('x1:sport1', 'Sport TV 1', 'sport1.pt'), channel('x1:news', 'News 24', '')], epg: async () => guide, media: async () => [] };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); timeZoneStore.set('UTC'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete window.NexusAndroid; });

describe('Matchday without a data source', () => {
  it('explains what is needed on Home and the screen, links to settings, never shows fixtures', async () => {
    const fetchFn = stubApi();
    const user = userEvent.setup();
    const { router } = renderApp('/home', repo());
    const section = await screen.findByRole('region', { name: 'Matchday' });
    expect(within(section).getByText('Set up Matchday')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Open Matchday settings' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/matchday'));
    expect(screen.getByText(/can only be stored in the NEXUS Android app/)).toBeInTheDocument();
    await router.navigate('/matchday');
    expect(await screen.findByText('Set up Matchday')).toBeInTheDocument();
    expect(screen.queryByText(/Sporting/)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('Matchday with a relay', () => {
  beforeEach(() => { matchdaySettings.update({ source: 'relay', relayUrl: 'https://relay.example' }); });

  it('Home shows counters, matches, the attribution and the delayed label; counters open the filtered list', async () => {
    const fetchFn = stubApi();
    const user = userEvent.setup();
    const { router } = renderApp('/home', repo());
    const section = await screen.findByRole('region', { name: 'Matchday' });
    expect(await within(section).findByRole('button', { name: 'Live: 1' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Upcoming: 1' })).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Finished: 1' })).toBeInTheDocument();
    expect(within(section).getByText('Football data provided by the Football-Data.org API')).toBeInTheDocument();
    expect(within(section).getByText('Delayed scores')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: /^Sporting Clube de Portugal, 1 – 0, Sport Lisboa e Benfica, 31'/ })).toBeInTheDocument();
    expect(fetchFn.mock.calls[0]![0]).toMatch(/^https:\/\/relay\.example\/v4\/matches\?dateFrom=2026-12-05&dateTo=2026-12-06$/);
    await user.click(within(section).getByRole('button', { name: 'Live: 1' }));
    await waitFor(() => expect(router.state.location.search).toBe('?group=live'));
    const list = await screen.findByRole('list', { name: 'Matches · Today' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('filters by status, competition, search and favourites, and hides the delayed label for live plans', async () => {
    stubApi();
    matchdaySettings.update({ livePlan: true });
    const user = userEvent.setup();
    renderApp('/matchday', repo());
    const list = await screen.findByRole('list', { name: 'Matches · Today' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByText('Delayed scores')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Finished' }));
    expect(within(screen.getByRole('list', { name: 'Matches · Today' })).getByRole('button', { name: /^FC Porto/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Competition' }), 'Premier League');
    expect(within(screen.getByRole('list', { name: 'Matches · Today' })).getAllByRole('listitem')).toHaveLength(1);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Competition' }), '');
    await user.type(screen.getByRole('searchbox', { name: 'Search teams or competitions' }), 'braga');
    expect(within(screen.getByRole('list', { name: 'Matches · Today' })).getAllByRole('listitem')).toHaveLength(1);
    await user.clear(screen.getByRole('searchbox', { name: 'Search teams or competitions' }));
    matchdayStore.toggleTeam({ id: '57', name: 'Arsenal' });
    await user.click(screen.getByRole('switch', { name: 'Only favourites' }));
    expect(within(screen.getByRole('list', { name: 'Matches · Today' })).getByRole('button', { name: /^Arsenal FC/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }));
    // The relay answers with the same three matches, none of which starts tomorrow: trimmed locally.
    expect(await screen.findByText(/No matches on Tomorrow/)).toBeInTheDocument();
  });

  it('detail: follow with reminders, broadcast from the guide only, manual link, favourites', async () => {
    stubApi();
    const user = userEvent.setup();
    const { router } = renderApp('/matchday/fd%3A12', repo());
    expect(await screen.findByRole('heading', { name: 'Arsenal FC – Chelsea FC' })).toBeInTheDocument();
    // Guide evidence links Arena Sports; "Sport TV 1" has no programme naming both teams.
    const watch = screen.getByRole('region', { name: 'Where to watch' });
    expect(await within(watch).findByRole('button', { name: /Arena Sports/ })).toBeInTheDocument();
    expect(within(watch).queryByText('Sport TV 1')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Follow match' }));
    expect(matchdayStore.get().follows['fd:12']!.reminders).toEqual([15]);
    expect(screen.getAllByText('In a browser, reminders only work while NEXUS is open.').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: '30 min before' }));
    await user.click(screen.getByRole('button', { name: 'At kick-off' }));
    expect(matchdayStore.get().follows['fd:12']!.reminders).toEqual([30, 15, 0]);
    await user.click(screen.getByRole('button', { name: 'No reminders' }));
    expect(matchdayStore.get().follows['fd:12']!.reminders).toEqual([]);

    await user.click(within(watch).getByRole('button', { name: 'Link a channel' }));
    const sheet = await screen.findByRole('dialog', { name: 'Link a channel' });
    await user.click(within(sheet).getByRole('button', { name: /Sport TV 1/ }));
    expect(matchdayStore.get().links['fd:12']).toEqual(['x1:sport1']);
    expect(within(watch).getByText('Linked by you')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Favourite Arsenal FC' }));
    expect(matchdayStore.get().teams['57']).toBeDefined();

    await user.click(within(watch).getByRole('button', { name: /Arena Sports/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/x1%3Aarena'));
  });

  it('bell shows unread notices and opens the match', async () => {
    stubApi();
    inbox.add([{ key: 'fd:12:reminder15:1', type: 'reminder15', matchId: 'fd:12', at: NOW, start: NOW + 15 * 60_000 }]);
    const user = userEvent.setup();
    const { router } = renderApp('/matchday', repo());
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const sheet = await screen.findByRole('dialog', { name: 'Notifications' });
    await user.click(within(sheet).getByRole('button', { name: /Starts in 15 min/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/matchday/fd%3A12'));
    expect(inbox.unread()).toBe(0);
  });
});

describe('Matchday settings in the Android app', () => {
  it('sends the key to the Keystore only, switches to it, and shows notification and alarm state', async () => {
    let stored = false;
    const bridge = {
      play: () => true, version: () => 'test',
      sportsKeySet: vi.fn((k: string) => { stored = /^[A-Za-z0-9]+$/.test(k); return stored; }),
      sportsKeyPresent: () => stored, sportsKeyClear: vi.fn(() => { stored = false; return true; }),
      notificationStatus: () => 'default', requestNotifications: vi.fn(() => true),
      exactAlarms: () => false, openExactAlarmSettings: vi.fn(() => true), matchdaySchedule: vi.fn(() => true),
    };
    window.NexusAndroid = bridge;
    const user = userEvent.setup();
    renderApp('/settings/matchday', repo());
    expect(await screen.findByText('No key saved.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('API key'), 'bad key!');
    await user.click(screen.getByRole('button', { name: 'Save key' }));
    expect(screen.getByText('Use only letters and digits (at most 128).')).toBeInTheDocument();
    expect(bridge.sportsKeySet).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('API key'));
    await user.type(screen.getByLabelText('API key'), 'abc123DEF');
    await user.click(screen.getByRole('button', { name: 'Save key' }));
    expect(bridge.sportsKeySet).toHaveBeenCalledWith('abc123DEF');
    expect(screen.getByText('A key is saved on this device.')).toBeInTheDocument();
    expect(matchdaySettings.get().source).toBe('device');
    for (let i = 0; i < localStorage.length; i++) expect(localStorage.getItem(localStorage.key(i)!)).not.toContain('abc123DEF');
    expect(JSON.parse(localStorage.getItem(MATCHDAY_SETTINGS_KEY)!).source).toBe('device');

    await user.click(screen.getByRole('button', { name: 'Allow notifications' }));
    expect(bridge.requestNotifications).toHaveBeenCalled();
    act(() => notificationPermission.receive('granted')); // the shell's answer (window.__nexusNotifications)
    expect(screen.getByText('Notifications are allowed.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Allow exact alarms' }));
    expect(bridge.openExactAlarmSettings).toHaveBeenCalled();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Time zone' }), 'Europe/Lisbon');
    expect(timeZoneStore.get()).toBe('Europe/Lisbon');

    await user.click(screen.getByRole('switch', { name: 'Show club crests' }));
    expect(matchdaySettings.get().crests).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Remove key' }));
    expect(bridge.sportsKeyClear).toHaveBeenCalled();
    expect(matchdaySettings.get().source).toBe('none');
  });
});
