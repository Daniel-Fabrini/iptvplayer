import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type Programme } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { _resetSportsData } from '../screens/sports/sportsData';
import { sportsView } from '../screens/sports/sportsView';
import { sportsFollows } from '../state/sportsFollows';

/**
 * Sports hub (Module 6): states, the hero and rails built from the list's own guide, the event page with every channel
 * carrying it, follows, the calendar and the parental rules. Fictional channels and listings; no external data.
 */
const H = 3_600_000, M = 60_000;
const NOW = new Date(2026, 5, 15, 20, 30).getTime();
const at = (h: number, m = 0, day = 0) => new Date(2026, 5, 15 + day, h, m).getTime();
const ch = (key: string, name: string, epgId: string, number: number, group = 'Desporto', extra: Partial<Channel> = {}): Channel =>
  ({ key, name, epgId, number, group, url: `http://h/${key}.m3u8`, country: 'PT', ...extra });
const p = (channelId: string, title: string, start: number, len: number, category = 'Futebol', extra: Partial<Programme> = {}): Programme =>
  ({ channelId, title, start, stop: start + len, category, description: 'Fictional listing.', ...extra });

const CHANNELS: Channel[] = [
  ch('s:one', 'Mock Desporto 1 HD', 'one', 1, 'Desporto', { catchup: { type: 'shift', days: 2 } }),
  ch('s:two', 'Mock Desporto 2', 'two', 2),
  ch('s:motor', 'Mock Motor', 'motor', 3),
  ch('s:gen', 'Mock Generalista', 'gen', 4, 'Generalistas'),
  ch('s:adult', 'Mock Night', 'adult', 5, 'Adultos'),
];
const LIVE_MATCH = [
  p('one', '[Mock] Liga Mock: Mock FC Aurora vs Mock United', at(19, 45), 2 * H, 'Futebol', { live: true }),
  p('two', '[Mock] Mock FC Aurora x Mock United', at(19, 47), 2 * H, 'Desporto'),
];
const OTHERS = [
  p('one', '[Mock] Liga Mock: Mock Cobalt vs Mock Ember', at(16), 110 * M),
  p('one', '[Mock] Mock Futebol Total', at(22), H, 'Desporto'),
  p('motor', '[Mock] Fórmula 1: Grande Prémio Mock — Qualificação', at(22), H, 'Motorsport'),
  p('motor', '[Mock] Fórmula 1: Grande Prémio Mock — Corrida', at(14, 0, 1), 2 * H, 'Motorsport'),
  p('gen', '[Mock] Taça Mock das Nações: Mock Portugal vs Mock Espanha', at(21), 2 * H, 'Desporto'),
  p('gen', '[Mock] Telejornal', at(20), H, 'News'),
  p('adult', '[Mock] Mock Hidden FC vs Mock Secret United', at(20), 2 * H, 'Futebol'),
];
class Repo implements ContentRepository {
  constructor(private readonly programmes: Programme[], private readonly chans: Channel[] = CHANNELS) {}
  async channels() { return this.chans; }
  async epg() { return new EpgIndex(this.programmes); }
  async media(): Promise<MediaItem[]> { return []; }
}
const full = () => new Repo([...LIVE_MATCH, ...OTHERS]);

describe('Sports hub', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    _resetSportsData();
    sportsView.reset();
    localStorage.removeItem('nexus.sportsFollows.v1');
    localStorage.removeItem('nexus.reminders.v1');
    sportsFollows.reload();
  });
  afterEach(() => vi.useRealTimers());

  it('without any guide: says so, with the way to the sources (as the TV guide)', async () => {
    renderApp('/sports', new Repo([]));
    expect(await screen.findByRole('heading', { name: 'No TV guide yet' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Sports' })).toBeNull();
  });

  it('a guide with sports channels but no events: an honest empty state, the sports channels and a way to Live', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports', new Repo([p('one', '[Mock] Mock Futebol Total', at(20), H, 'Desporto'), p('two', 'Antevisão: Mock A vs Mock B', at(20), H, 'Desporto')]));
    expect(await screen.findByRole('heading', { name: 'No sports events in the guide' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Sports channels' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open sports channels' }));
    expect(router.state.location.pathname).toBe('/live');
    expect(JSON.parse(localStorage.getItem('nexus.live.filter.v1')!)).toEqual({ kind: 'category', value: 'sports' });
  });

  it('the hero shows the live match; Watch now plays it through the player route with its channels as the list', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports', full());
    const hero = await screen.findByRole('region', { name: 'Mock FC Aurora vs Mock United' });
    expect(within(hero).getByText('Live')).toBeInTheDocument();
    expect(within(hero).getByText(/Football · Liga Mock/)).toBeInTheDocument();
    await user.click(within(hero).getByRole('button', { name: 'Watch now' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/s%3Aone')); // the player route loads lazily
  });

  it('rails only for what exists; recently finished says it has no scores; no results section', async () => {
    renderApp('/sports', full());
    expect(await screen.findByRole('list', { name: 'Featured' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Football' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Formula 1' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'International competitions' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'UFC' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Basketball' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Recently finished' })).toBeInTheDocument();
    expect(screen.getByText('No scores: only that they ended.')).toBeInTheDocument();
    expect(screen.queryByText(/latest results/i)).toBeNull();
    // A magazine on a sports channel is not an event.
    expect(screen.queryByRole('button', { name: /Mock Futebol Total/ })).toBeNull();
    // The sport chips: only sports with events. "Taça Mock das Nações" on a general channel names no sport ("Taça" is
    // every sport's word): international, and "Other" rather than a football guess.
    const chips = screen.getByRole('group', { name: 'Sport' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Football', 'Formula 1', 'International', 'Other']);
  });

  it('adult / locked channels never reach the hub (Live parental rules)', async () => {
    renderApp('/sports', full());
    await screen.findByRole('list', { name: 'Featured' });
    expect(screen.queryByText(/Mock Hidden FC/)).toBeNull();
    expect(screen.queryByText('Mock Night')).toBeNull();
  });

  it('a sport chip filters the hero and the rails', async () => {
    const user = userEvent.setup();
    renderApp('/sports', full());
    await screen.findByRole('list', { name: 'Featured' });
    await user.click(within(screen.getByRole('group', { name: 'Sport' })).getByRole('button', { name: 'Formula 1' }));
    expect(await screen.findByRole('region', { name: 'Grande Prémio Mock — Qualificação' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Football' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Formula 1' })).toBeInTheDocument();
  });

  it('volleyball and tennis have their own chips and rails; a national teams\' match shows their flags', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/sports', new Repo([
      ...LIVE_MATCH,
      p('two', '[Mock] Superliga Feminina: Mock Minas x Mock Praia', at(21), 2 * H, 'Esportes'),
      p('one', '[Mock] Mock Vôlei Clube x Mock Suzano', at(22, 30), 2 * H, 'Esportes', { description: 'Superliga Masculina de Vôlei. Fictional listing.' }),
      p('two', '[Mock] Ténis: M. Mockova vs J. Mockson', at(23), 2 * H, 'Ténis'),
      p('gen', '[Mock] Amistoso: Brasil x Argentina', at(21), 2 * H, 'Futebol'),
    ]));
    await screen.findByRole('list', { name: 'Featured' });
    const chips = screen.getByRole('group', { name: 'Sport' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Football', 'Volleyball', 'Tennis', 'International']);
    expect(screen.getByRole('list', { name: 'Volleyball' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Tennis' })).toBeInTheDocument();
    expect([...container.querySelectorAll('.sports-badge__flag')].map((f) => f.textContent)).toEqual(expect.arrayContaining(['🇧🇷', '🇦🇷']));
    await user.click(within(chips).getByRole('button', { name: 'Volleyball' }));
    const rail = await screen.findByRole('list', { name: 'Volleyball' });
    expect(within(rail).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('list', { name: 'Football' })).toBeNull();
  });

  it('the event page lists every channel carrying it (one event, two spellings); a channel row plays it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports', full());
    const hero = await screen.findByRole('region', { name: 'Mock FC Aurora vs Mock United' });
    await user.click(within(hero).getByRole('button', { name: 'Details' }));
    expect(router.state.location.search).toMatch(/^\?event=e/);
    expect(await screen.findByRole('heading', { level: 1, name: /Mock FC Aurora.*Mock United/ })).toBeInTheDocument();
    const where = screen.getByRole('list', { name: 'Where to watch' });
    const rows = within(where).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Mock Desporto 1 HD');
    expect(rows[1]).toHaveTextContent('Mock Desporto 2');
    expect(screen.getByText(/Title in the guide: \[Mock\] Liga Mock: Mock FC Aurora vs Mock United/)).toBeInTheDocument();
    // On air with an archive on the first channel: watch from the start is offered (the engine can build the address).
    expect(screen.getByRole('button', { name: 'Watch from the start (archive)' })).toBeInTheDocument();
    await user.click(within(rows[1]!).getAllByRole('button')[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/s%3Atwo'));
    // Back from the player lands on the row that started it (not the page's first action).
    await router.navigate(-1);
    const back = await screen.findByRole('list', { name: 'Where to watch' });
    await waitFor(() => expect(document.activeElement).toBe(within(within(back).getAllByRole('listitem')[1]!).getAllByRole('button')[0]));
  });

  it('opening an event page focuses its first action; Back from "Watch now" returns to it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports', full());
    const hero = await screen.findByRole('region', { name: 'Mock FC Aurora vs Mock United' });
    await user.click(within(hero).getByRole('button', { name: 'Details' }));
    const watch = await screen.findByRole('button', { name: 'Watch now' });
    expect(watch).toHaveFocus();
    await user.click(watch);
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/player\/live\//));
    await router.navigate(-1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Watch now' })).toHaveFocus());
  });

  it('following a competition fills "My favourites" and is stored on the device', async () => {
    const user = userEvent.setup();
    renderApp('/sports', full());
    expect(await screen.findByText('Follow teams, competitions and athletes to see their events here.')).toBeInTheDocument();
    const hero = screen.getByRole('region', { name: 'Mock FC Aurora vs Mock United' });
    await user.click(within(hero).getByRole('button', { name: 'Details' }));
    await user.click(await screen.findByRole('button', { name: 'Follow Liga Mock' }));
    expect(screen.getByRole('button', { name: 'Stop following Liga Mock' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('nexus.sportsFollows.v1')!).items[0]).toMatchObject({ kind: 'competition', name: 'Liga Mock' });
    window.history.back();
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('list', { name: 'My favourites' })).toBeInTheDocument();
  });

  it('upcoming event: Remind me uses the reminders store', async () => {
    const user = userEvent.setup();
    renderApp('/sports', full());
    await user.click(within(await screen.findByRole('group', { name: 'Sport' })).getByRole('button', { name: 'Formula 1' }));
    const hero = await screen.findByRole('region', { name: 'Grande Prémio Mock — Qualificação' });
    await user.click(within(hero).getByRole('button', { name: 'Remind me' }));
    const sheet = await screen.findByRole('dialog', { name: 'Grande Prémio Mock — Qualificação' });
    await user.click(within(sheet).getByRole('button', { name: 'Remind me' }));
    await user.click(within(sheet).getByRole('radio', { name: /^5 min/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('nexus.reminders.v1') ?? '[]')).toHaveLength(1));
  });

  it('calendar: today and the next days; today opens on now; "Favourites only" without follows says how to follow', async () => {
    const user = userEvent.setup();
    renderApp('/sports?view=calendar', full());
    const agenda = await screen.findByRole('list', { name: /^Events of/ });
    expect(screen.getByRole('button', { name: /^Today,/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /^Tomorrow,/ })).toBeInTheDocument();
    expect(within(agenda).getAllByRole('button').map((b) => b.getAttribute('aria-label'))[0]).toMatch(/Mock Cobalt vs Mock Ember/);
    await user.click(screen.getByRole('button', { name: /^Tomorrow,/ }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: /^Events of/ })).getAllByRole('button')[0]).toHaveAccessibleName(/Grande Prémio Mock — Corrida/));
    await user.click(screen.getByRole('button', { name: 'Favourites only' }));
    expect(await screen.findByText('No favourites yet')).toBeInTheDocument();
  });

  it('Manage favourites lists follows with Remove; empty, it explains how to follow', async () => {
    const user = userEvent.setup();
    sportsFollows.follow('team', 'Mock United');
    renderApp('/sports', full());
    await user.click(await screen.findByRole('button', { name: 'Manage favourites' }));
    const sheet = await screen.findByRole('dialog', { name: 'Manage favourites' });
    await user.click(within(sheet).getByRole('button', { name: 'Stop following Mock United' }));
    expect(await within(sheet).findByText('No favourites yet')).toBeInTheDocument();
  });

  it('a stale event link says the event is no longer in the guide', async () => {
    renderApp('/sports?event=enothere', full());
    expect(await screen.findByText('This event is no longer in the guide')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Sports' })).toBeInTheDocument();
  });
});
