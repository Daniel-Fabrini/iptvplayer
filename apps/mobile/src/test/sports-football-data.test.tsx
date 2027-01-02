import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, FD_ATTRIBUTION, fdDateRange, parseFdMatches, parseFdScorers, parseFdStandings, type Channel, type FdMatch, type MediaItem, type Programme } from '@nexus/core';
import matchesJson from '../../../../packages/core/test/fixtures/football-data-matches.json';
import standingsJson from '../../../../packages/core/test/fixtures/football-data-standings-ppl.json';
import scorersJson from '../../../../packages/core/test/fixtures/football-data-scorers-ppl.json';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { _resetSportsData } from '../screens/sports/sportsData';
import { sportsView } from '../screens/sports/sportsView';
import { sportsFollows } from '../state/sportsFollows';
import { _resetFootballData, _setFootballDataForTests } from '../data/footballData';

/**
 * Official football data (football-data.org) in the Sports hub, with real fixtures, a table and top scorers of the free
 * plan (trimmed copies) and fictional channels and listings: hidden without the key; matched games show the official
 * state and score (in the guide's order); a replay keeps its label; the event page's panel with the teams' places and the
 * attribution; the competitions row; a competition's page (table, scorers, games linked to the viewer's channels).
 */
const H = 3_600_000, M = 60_000;
const NOW = Date.UTC(2027, 0, 2, 12, 20); // Cagliari 1–1 Genoa is being played (kick-off 11:30 UTC)
const ch = (key: string, name: string, epgId: string, number: number): Channel => ({ key, name, epgId, number, group: 'Desporto', url: `http://h/${key}.m3u8`, country: 'PT' });
const p = (channelId: string, title: string, start: number, len: number, extra: Partial<Programme> = {}): Programme =>
  ({ channelId, title, start, stop: start + len, category: 'Futebol', description: 'Fictional listing.', ...extra });
const CHANNELS = [ch('s:one', 'Mock Desporto 1', 'one', 1), ch('s:two', 'Mock Desporto 2', 'two', 2)];
const LISTINGS = [
  p('one', 'Serie A: Cagliari x Genoa', Date.UTC(2027, 0, 2, 11, 15), 2 * H), // not marked live by the guide
  p('two', 'Man. United x Brighton', Date.UTC(2027, 0, 2, 12, 0), 2.5 * H, { live: true }), // build-up "live" before the 12:30 kick-off
  p('two', 'Liga Portugal: Sporting x Santa Clara', Date.UTC(2027, 0, 2, 20, 15), 2.25 * H),
  p('one', 'Reprise: Cagliari x Genoa', Date.UTC(2027, 0, 3, 9, 0), 2 * H),
  p('one', 'Liga Mock: Mock FC Aurora vs Mock United', Date.UTC(2027, 0, 2, 18, 0), 2 * H),
];
class Repo implements ContentRepository {
  async channels() { return CHANNELS; }
  async epg() { return new EpgIndex(LISTINGS); }
  async media(): Promise<MediaItem[]> { return []; }
}
const originalMatchMedia = window.matchMedia;
const remote = () => {
  window.matchMedia = ((q: string) => ({ matches: /pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
};

const fixtures = (): FdMatch[] => parseFdMatches(matchesJson);
function withData(matches: FdMatch[] = fixtures()) {
  _resetFootballData({ available: true });
  const r = fdDateRange(NOW);
  _setFootballDataForTests({
    matches: { at: NOW, range: `${r.dateFrom}/${r.dateTo}`, data: matches },
    standings: { PPL: { at: NOW - 5 * M, data: parseFdStandings(standingsJson)! } },
    scorers: { PPL: { at: NOW - 5 * M, data: parseFdScorers(scorersJson)! } },
  });
}
const card = (name: RegExp) => screen.getAllByRole('button', { name }).find((b) => b.classList.contains('sports-card'))!;

describe('Sports hub with official football data', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    _resetSportsData();
    sportsView.reset();
    localStorage.removeItem('nexus.sportsFollows.v1');
    sportsFollows.reload();
  });
  afterEach(() => { vi.useRealTimers(); window.matchMedia = originalMatchMedia; _resetFootballData(); _resetSportsData(); });

  it('without the key: nothing of it (no score, no competitions, no attribution)', async () => {
    _resetFootballData({ available: false });
    renderApp('/sports', new Repo());
    await screen.findByRole('list', { name: 'Featured' });
    expect(screen.queryByText('1–1')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Competitions' })).toBeNull();
    expect(screen.queryByText(FD_ATTRIBUTION)).toBeNull();
    // The guide's own status: on air, not live (the guide does not mark it).
    expect(card(/Cagliari vs Genoa/).getAttribute('aria-label')).toMatch(/On air/);
  });

  it('a matched game: Live and its score from the official state; the build-up before a kick-off is not live', async () => {
    withData();
    renderApp('/sports', new Repo());
    await screen.findByRole('list', { name: 'Featured' });
    const cagliari = card(/Cagliari vs Genoa/);
    await waitFor(() => expect(cagliari.getAttribute('aria-label')).toMatch(/Live · Score 1–1/));
    expect(within(cagliari).getByText('1–1')).toBeInTheDocument();
    // Its crests come from the fixture (no bundled set in this test).
    expect(cagliari.querySelector('img[src="https://crests.football-data.org/104.png"]')).not.toBeNull();
    // The guide says "live" for the build-up, but the game starts at 12:30: on air, with the official kick-off.
    const united = card(/Man\. United vs Brighton/);
    expect(united.getAttribute('aria-label')).toMatch(/Kick-off Today 12:30/);
    expect(within(united).queryByText('Live')).toBeNull();
    // The competition comes from football-data when the guide had none.
    expect(within(united).getByText('Premier League')).toBeInTheDocument();
    // The attribution, verbatim, in the hub's footer.
    expect(screen.getAllByText(FD_ATTRIBUTION).length).toBeGreaterThan(0);
  });

  it('the score follows the guide\'s order of sides; a replay keeps its label and gets no score', async () => {
    withData(fixtures().map((m) => (m.home.shortName === 'Brighton Hove' ? { ...m, status: 'IN_PLAY', state: 'live', score: { home: 2, away: 1 }, kickoff: NOW - 30 * M } : m)));
    renderApp('/sports?view=calendar', new Repo());
    const row = await screen.findByRole('button', { name: /Man\. United vs Brighton/ });
    expect(row.getAttribute('aria-label')).toMatch(/Score 1–2/);
    fireEvent.click(screen.getByRole('button', { name: /^Tomorrow/ }));
    const replay = await screen.findByRole('button', { name: /Cagliari vs Genoa/ });
    expect(replay.getAttribute('aria-label')).toMatch(/Replay/);
    expect(replay.getAttribute('aria-label')).not.toMatch(/Score/);
  });

  it('the event page: the official panel (state, competition, matchday, kick-off), the teams\' places, the attribution, the way to the table', async () => {
    const user = userEvent.setup();
    withData();
    const { router } = renderApp('/sports', new Repo());
    await screen.findByRole('list', { name: 'Featured' });
    await user.click(card(/Sporting vs Santa Clara/));
    const panel = await screen.findByRole('region', { name: 'Liga Portugal' });
    expect(within(panel).getByText('Matchday 17')).toBeInTheDocument();
    expect(within(panel).getByText(/Official kick-off:/)).toBeInTheDocument();
    expect(within(panel).getByText('#3 · 33 pts')).toBeInTheDocument(); // Sporting CP
    expect(within(panel).getByText(FD_ATTRIBUTION)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Table and top scorers' }));
    expect(router.state.location.search).toBe('?competition=PPL');
    expect(await screen.findByRole('heading', { name: 'Liga Portugal', level: 1 })).toBeInTheDocument();
  });

  it('the competitions row lists the free plan\'s 12 competitions and opens one', async () => {
    const user = userEvent.setup();
    withData();
    const { router } = renderApp('/sports', new Repo());
    const row = await screen.findByRole('list', { name: 'Competitions' });
    const tiles = within(row).getAllByRole('button');
    expect(tiles).toHaveLength(12);
    expect(tiles.map((b) => b.querySelector('.sports-comp-tile__name')!.textContent)).toContain('Brasileirão Série A');
    await user.click(within(row).getByRole('button', { name: /^Liga Portugal/ }));
    expect(router.state.location.search).toBe('?competition=PPL');
  });

  it('a competition\'s page: the table, the top scorers, the games linked to the viewer\'s channels', async () => {
    const user = userEvent.setup();
    withData();
    sportsFollows.toggle('team', 'Sporting');
    renderApp('/sports?competition=PPL', new Repo());
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(18);
    expect(rows[0]!.getAttribute('aria-label')).toBe('1. Porto: 46 points, 16 played');
    // Fixed zones only (relegation play-off, relegation) and the followed team marked.
    expect(rows[16]!.getAttribute('aria-label')).toMatch(/Relegation$/);
    expect(rows[2]!.className).toMatch(/is-followed/);
    expect(screen.getByText(/Updated 5 min ago/)).toBeInTheDocument();
    expect(screen.getByText(/Season 2026\/27/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Top scorers' }));
    const scorers = await screen.findByRole('list', { name: 'Top scorers' });
    expect(within(scorers).getByText('Vangelis Pavlidis')).toBeInTheDocument();
    expect(within(scorers).getAllByRole('listitem')[0]!.getAttribute('aria-label')).toBe('1. Vangelis Pavlidis, SL Benfica: 19 goals, Assists 5, Penalties 6');
    await user.click(screen.getByRole('tab', { name: 'Matches' }));
    const linked = await screen.findByRole('button', { name: /Sporting CP – Santa Clara/ });
    expect(linked.getAttribute('aria-label')).toMatch(/On Mock Desporto 2/);
    expect(screen.getByRole('group', { name: /Moreirense – Acad\. Viseu.*No channel in your list/ })).toBeInTheDocument();
    await user.click(linked);
    expect(await screen.findByRole('heading', { name: /Sporting.*Santa Clara/, level: 1 })).toBeInTheDocument();
    expect(screen.getByText(FD_ATTRIBUTION)).toBeInTheDocument();
  });

  it('TV: the first tab takes the focus; Left / Right move between the tabs; rows are focus stops', async () => {
    remote();
    withData();
    renderApp('/sports?competition=PPL', new Repo());
    const tab = await screen.findByRole('tab', { name: 'Table' });
    await waitFor(() => expect(document.activeElement).toBe(tab));
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Top scorers' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Top scorers' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true');
    const rows = within(await screen.findByRole('table')).getAllByRole('row').slice(1);
    expect(rows.every((r) => r.tabIndex === 0)).toBe(true);
  });

  it('no cached table and a failed request: an error state with "Try again"', async () => {
    withData();
    _setFootballDataForTests({ standings: {}, errors: { 'standings:PPL': { at: NOW, error: 'network' } } });
    renderApp('/sports?competition=PPL', new Repo());
    expect(await screen.findByText('The data could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
