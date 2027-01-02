import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, parseOndeDa, parseTrivela, type Channel, type MediaItem, type Programme } from '@nexus/core';
import trivelaHtml from '../../../../packages/core/test/fixtures/trivela-today.html?raw';
import ondedaHtml from '../../../../packages/core/test/fixtures/ondeda.html?raw';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { _resetSportsData } from '../screens/sports/sportsData';
import { sportsView } from '../screens/sports/sportsView';
import { sportsFollows } from '../state/sportsFollows';
import { _resetFootballData } from '../data/footballData';
import { LISTINGS_CACHE_KEY, LISTINGS_SETTING_KEY, _resetListings, setListingsEnabled } from '../data/listings';
import { receiveListing } from '../native/listings';

/**
 * Which channels show a football game, from the TV listings (today's real Trivela / Onde Dá? rows, trimmed), in the
 * Sports hub of a fictional Brazilian list whose guide does not have the Manchester game (device test: "o jogo do
 * Manchester tá passando na ESPN e Disney+ mas não aparece"): the game appears with ESPN, on air but not "live"; its
 * page says where else it is shown and where the channels come from; a guide game gains ESPN; the setting off asks and
 * shows nothing.
 */
const H = 3_600_000;
const NOW = Date.UTC(2027, 0, 2, 12, 40); // 09:40 in Brasília: Brighton x Manchester United kicked off at 12:30 UTC
const ch = (key: string, name: string, epgId: string, number: number, country: string): Channel =>
  ({ key, name, epgId, number, group: 'ESPORTES', url: `http://h/${key}.m3u8`, country });
const p = (channelId: string, title: string, start: number, len: number): Programme =>
  ({ channelId, title, start, stop: start + len, category: 'Futebol', description: 'Fictional listing.' });
// ESPN's own guide is a copy of ESPN 2's (device test), so it has none here.
const CHANNELS = [ch('br:espn', 'ESPN HD', 'espn.br', 1, 'BR'), ch('br:espn2', 'ESPN 2 HD', 'espn2.br', 2, 'BR'), ch('br:sportv', 'SporTV', 'sportv.br', 3, 'BR'), ch('us:espn', 'US: ESPN', 'espn.us', 4, 'US')];
const LISTINGS = [
  p('sportv.br', 'Liga Portugal: Sporting x Santa Clara', Date.UTC(2027, 0, 2, 20, 15), 2.25 * H),
  p('espn2.br', 'Serie A: Torino x Venezia', Date.UTC(2027, 0, 2, 13, 55), 2 * H),
  p('sportv.br', 'Liga Mock: Mock FC Aurora vs Mock United', Date.UTC(2027, 0, 2, 18, 0), 2 * H),
];
class Repo implements ContentRepository {
  async channels() { return CHANNELS; }
  async epg() { return new EpgIndex(LISTINGS); }
  async media(): Promise<MediaItem[]> { return []; }
}

const requests: string[] = [];
const opened: string[] = [];
function shell() {
  window.NexusAndroid = {
    play: () => false, version: () => 'test', listingsAvailable: () => true,
    listingsRequest: (json: string) => {
      const { id, source } = JSON.parse(json) as { id: string; source: string };
      requests.push(source);
      setTimeout(() => receiveListing(JSON.stringify({ id, source, ok: true, body: source === 'trivela' ? trivelaHtml : ondedaHtml })), 0);
      return true;
    },
    openListingSource: (source: string) => { opened.push(source); return false; }, // a TV without a browser
  };
}
/** The listings as fetched a moment ago (no request due), read as at a start of the app. */
const cached = () => {
  localStorage.setItem(LISTINGS_CACHE_KEY, JSON.stringify({
    trivela: { at: NOW - 60_000, rows: parseTrivela(trivelaHtml, NOW) }, ondeda: { at: NOW - 60_000, rows: parseOndeDa(ondedaHtml) },
  }));
  _resetListings();
};
const where = () => screen.getByRole('region', { name: 'Where to watch' });

describe('Sports hub: channels from the TV listings', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    localStorage.removeItem(LISTINGS_CACHE_KEY);
    localStorage.removeItem(LISTINGS_SETTING_KEY);
    requests.length = 0; opened.length = 0;
    shell();
    _resetListings();
    _resetFootballData({ available: false });
    _resetSportsData();
    sportsView.reset();
    localStorage.removeItem('nexus.sportsFollows.v1');
    sportsFollows.reload();
  });
  afterEach(() => { vi.useRealTimers(); delete window.NexusAndroid; _resetListings(); _resetSportsData(); });

  it('the Manchester game missing from the guide is in the calendar with ESPN (not ESPN US), on air — never "live" without the official state', async () => {
    cached();
    renderApp('/sports?view=calendar', new Repo());
    const row = await screen.findByRole('button', { name: /Brighton vs Manchester United/ });
    const label = row.getAttribute('aria-label')!;
    expect(label).toMatch(/Premier League/);
    expect(label).toMatch(/ESPN HD/);
    expect(label).not.toMatch(/US: ESPN/);
    expect(label).toMatch(/On air/);
    expect(within(row).queryByText('Live')).toBeNull();
    expect(row.querySelectorAll('.sports-row__logos .nx-logo')).toHaveLength(1);
    // The calendar's footer names the source, with the way to it.
    expect(screen.getByText('Channels: Trivela')).toBeInTheDocument();
    expect(requests).toEqual([]); // fetched a moment ago: nothing due
    // The calendar's state filter still works with listing-made games ("Live" holds what is on now, "on air" included).
    const user = userEvent.setup();
    const states = screen.getByRole('group', { name: 'Status' });
    await user.click(within(states).getByRole('button', { name: /^Live/ }));
    expect(screen.getByRole('button', { name: /Brighton vs Manchester United/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sporting vs Santa Clara/ })).toBeNull();
    await user.click(within(states).getByRole('button', { name: /^Upcoming/ }));
    expect(screen.queryByRole('button', { name: /Brighton vs Manchester United/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Sporting vs Santa Clara/ })).toBeInTheDocument();
  });

  it('its page: ESPN from Trivela, "Also on: Disney+", the attribution and the source\'s address when there is no browser', async () => {
    const user = userEvent.setup();
    cached();
    renderApp('/sports?view=calendar', new Repo());
    await user.click(await screen.findByRole('button', { name: /Brighton vs Manchester United/ }));
    expect(await screen.findByRole('heading', { name: /Brighton.*Manchester United/, level: 1 })).toBeInTheDocument();
    const rows = within(where()).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-channel-key'))).toEqual(['br:espn']);
    expect(within(rows[0]!).getByText(/Trivela/)).toBeInTheDocument();
    expect(within(where()).getByText('Also on:')).toBeInTheDocument();
    expect(within(where()).getByText(/Disney\+/)).toBeInTheDocument();
    expect(within(where()).getByText('Channels: Trivela')).toBeInTheDocument();
    expect(screen.getByText('Not in your list\'s guide: time and channels from Trivela.')).toBeInTheDocument();
    await user.click(within(where()).getByRole('button', { name: 'Open trivela.com.br' }));
    expect(opened).toEqual(['trivela']);
    expect(within(where()).getByText(/No browser on this device: open https:\/\/trivela\.com\.br\/onde-assistir\/futebol-ao-vivo-os-jogos-de-hoje-na-tv\//)).toBeInTheDocument();
  });

  it('a game in the guide gains the listing\'s channel after its own (SporTV, then ESPN)', async () => {
    const user = userEvent.setup();
    cached();
    renderApp('/sports?view=calendar', new Repo());
    await user.click(await screen.findByRole('button', { name: /Sporting vs Santa Clara/ }));
    await screen.findByRole('heading', { name: /Sporting.*Santa Clara/, level: 1 });
    expect(within(where()).getAllByRole('listitem').map((r) => r.getAttribute('data-channel-key'))).toEqual(['br:sportv', 'br:espn']);
    expect(within(where()).getByText(/Disney\+/)).toBeInTheDocument();
    expect(screen.queryByText(/Not in your list's guide/)).toBeNull();
  });

  it('Sports asks each listing once when none is kept; nothing else does', async () => {
    renderApp('/settings', new Repo());
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(requests).toEqual([]);
    renderApp('/sports?view=calendar', new Repo());
    await waitFor(() => expect(requests).toEqual(['trivela', 'ondeda']));
    expect(await screen.findByRole('button', { name: /Brighton vs Manchester United/ })).toBeInTheDocument();
  });

  it('setting off: no request and nothing from the listings', async () => {
    cached();
    setListingsEnabled(false);
    renderApp('/sports?view=calendar', new Repo());
    await screen.findByRole('button', { name: /Sporting vs Santa Clara/ });
    expect(screen.queryByRole('button', { name: /Brighton vs Manchester United/ })).toBeNull();
    expect(screen.queryByText(/Channels: Trivela/)).toBeNull();
    expect(requests).toEqual([]);
  });

  it('the setting in Settings → Sports: on by default, off stops everything', async () => {
    const user = userEvent.setup();
    cached();
    renderApp('/settings/sports', new Repo());
    const toggle = await screen.findByRole('switch', { name: 'Broadcast channels (Trivela, Onde Dá?)' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Open ondeda.com' })).toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(localStorage.getItem(LISTINGS_SETTING_KEY)).toBe('false');
    expect(localStorage.getItem(LISTINGS_CACHE_KEY)).toBeNull();
  });
});
