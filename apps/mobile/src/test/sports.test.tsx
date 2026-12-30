import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type Programme } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { _resetSportsData } from '../screens/sports/sportsData';
import { sportsView } from '../screens/sports/sportsView';
import { sportsFollows } from '../state/sportsFollows';
import { setCrestIndexForTests } from '../data/crestIndex';
import { buildCrestIndex } from '../screens/sports/sportsCrestIndex';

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
/** A third general sports channel (a channel named after one sport — "Mock Motor" — never shows another sport). */
const WITH_THIRD: Channel[] = [...CHANNELS, ch('s:three', 'Mock Desporto 3', 'three', 6)];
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
/** A TV with a remote (`pointer: none`): pages move the focus to their first control. Undone after each test. */
const originalMatchMedia = window.matchMedia;
const remote = () => {
  window.matchMedia = ((q: string) => ({ matches: /pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
};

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
  afterEach(() => { vi.useRealTimers(); window.matchMedia = originalMatchMedia; });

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
    expect(screen.queryByRole('list', { name: 'MMA' })).toBeNull();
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
      p('gen', '[Mock] UFC Mock 999: Mock Fighter Silva vs Mock Fighter Novak', at(23, 30), 2 * H, 'MMA'),
    ]));
    await screen.findByRole('list', { name: 'Featured' });
    const chips = screen.getByRole('group', { name: 'Sport' });
    // UFC, Bellator, PFL… are one chip, "MMA".
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Football', 'Volleyball', 'Tennis', 'MMA', 'International']);
    expect(screen.getByRole('list', { name: 'MMA' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Volleyball' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Tennis' })).toBeInTheDocument();
    expect([...container.querySelectorAll('.sports-badge__flag')].map((f) => f.textContent)).toEqual(expect.arrayContaining(['🇧🇷', '🇦🇷']));
    await user.click(within(chips).getByRole('button', { name: 'Volleyball' }));
    const rail = await screen.findByRole('list', { name: 'Volleyball' });
    expect(within(rail).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('list', { name: 'Football' })).toBeNull();
  });

  it('the event page lists every channel carrying it (one event, two spellings); a channel row plays it', async () => {
    remote(); // its focus checks are a TV's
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
    // Back from the player lands on the row that started it (not the page's first action) — with a remote.
    await router.navigate(-1);
    const back = await screen.findByRole('list', { name: 'Where to watch' });
    await waitFor(() => expect(document.activeElement).toBe(within(within(back).getAllByRole('listitem')[1]!).getAllByRole('button')[0]));
  });

  it('red "Live" only for an airing the guide marks live; on now without that mark is "On air"; a replay says so', async () => {
    renderApp('/sports?view=calendar', new Repo([
      ...LIVE_MATCH, // <live/> on one of its channels
      p('three', '[Mock] Mock Riverside vs Mock Vertex', at(20), 2 * H, 'Futebol'), // on now, nothing says live
      p('gen', '[Mock] Mock Cobalt vs Mock Ember (VT)', at(20, 15), 2 * H, 'Futebol'), // a replay on now
    ], WITH_THIRD));
    const row = async (name: RegExp) => (await screen.findByRole('button', { name })).closest('.sports-row') as HTMLElement;
    expect(await row(/^Mock FC Aurora vs Mock United/)).toHaveTextContent('Live');
    const onAir = await row(/^Mock Riverside vs Mock Vertex/);
    expect(onAir).toHaveTextContent('On air');
    expect(onAir).not.toHaveTextContent('Live');
    expect(onAir.className).not.toMatch(/is-live/);
    const replay = await row(/^Mock Cobalt vs Mock Ember/);
    expect(replay).toHaveTextContent('Replay');
    expect(replay).not.toHaveTextContent('Live');
  });

  it('badges only for team sports: a fight or a tennis match shows its photo and the names, no initials', async () => {
    const user = userEvent.setup();
    const { container } = renderApp('/sports', new Repo([
      ...LIVE_MATCH,
      p('gen', '[Mock] UFC Mock 999: Mock Fighter Silva vs Mock Fighter Novak', at(21), 2 * H, 'MMA'),
      p('two', '[Mock] Ténis: M. Mockova vs J. Mockson', at(22), 2 * H, 'Ténis'),
    ]));
    await screen.findByRole('list', { name: 'Featured' });
    const card = (name: RegExp) => screen.getAllByRole('button', { name }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
    expect(card(/^Mock FC Aurora vs Mock United/).querySelectorAll('.sports-badge')).toHaveLength(2);
    expect(card(/^Mock Fighter Silva vs Mock Fighter Novak/).querySelector('.sports-badge')).toBeNull();
    expect(card(/^M\. Mockova vs J\. Mockson/).querySelector('.sports-badge')).toBeNull();
    await user.click(card(/^Mock Fighter Silva vs Mock Fighter Novak/));
    const title = await screen.findByRole('heading', { level: 1, name: /Mock Fighter Silva.*Mock Fighter Novak/ });
    expect(title.querySelector('.sports-badge')).toBeNull();
    expect(container.querySelector('.sports-page__overline')).toHaveTextContent(/^MMA/);
  });

  it('a bundled crest is on the card from its first paint (never initials first); a team without one keeps its initials', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 1,
      teams: [['Flamengo', 'Flamengo', 'BR', 0, 'RJ', 'teams/flamengo.webp'], ['Palmeiras', 'Palmeiras', 'BR', 0, 'SP', 'teams/palmeiras.webp']],
      comps: [['L:BRA:0', 'BR', 0, '', 'comps/l-1-0_serie-a.webp', 'Brasileirão', 'Brasileirão Série A']],
    }));
    try {
      const initials: string[] = [];
      const seen = new MutationObserver(() => document.querySelectorAll('.sports-card .sports-badge__mono').forEach((m) => {
        const card = m.closest('.sports-card');
        if (card?.textContent?.includes('Palmeiras')) initials.push(m.textContent ?? '');
      }));
      seen.observe(document.body, { childList: true, subtree: true });
      renderApp('/sports', new Repo([
        p('one', '[Mock] Brasileirão Série A: Flamengo x Palmeiras', at(20), 2 * H, 'Futebol', { live: true }),
        p('two', '[Mock] Brasileirão Série A: Flamengo x Mock Serra FC', at(23), 2 * H, 'Futebol'),
      ]));
      await screen.findByRole('list', { name: 'Featured' });
      seen.disconnect();
      const card = screen.getAllByRole('button', { name: /^Flamengo vs Palmeiras/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      const imgs = [...card.querySelectorAll<HTMLImageElement>('.sports-badge img')].map((i) => i.getAttribute('src'));
      expect(imgs).toEqual(['./crests/teams/flamengo.webp', './crests/teams/palmeiras.webp']);
      expect(card.querySelector('.sports-badge__mono')).toBeNull();
      expect(initials).toEqual([]);
      // The other match: Flamengo's crest, the unknown side's initials.
      const other = screen.getAllByRole('button', { name: /^Flamengo vs Mock Serra FC/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect(other.querySelector('.sports-badge img')?.getAttribute('src')).toBe('./crests/teams/flamengo.webp');
      expect(other.querySelector('.sports-badge__mono')).toHaveTextContent('MS');
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('an NBA game: both logos on the card from its first paint and on its page; a football side never takes one', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 1,
      teams: [['Orlando City SC', 'Orlando City', 'US', 0, '', 'teams/orlando-city.webp']],
      comps: [],
      leagues: { nba: { sport: 'basketball', teams: [
        ['Los Angeles Lakers', 'Lakers', 'US', 0, '', 'basketball/los-angeles-lakers.webp', ['Lakers', 'LA Lakers']],
        ['Boston Celtics', 'Celtics', 'US', 0, '', 'basketball/boston-celtics.webp', ['Celtics']],
        ['Orlando Magic', 'Magic', 'US', 0, '', 'basketball/orlando-magic.webp', ['Magic']],
      ] } },
    }));
    try {
      const initials: string[] = [];
      const seen = new MutationObserver(() => document.querySelectorAll('.sports-card .sports-badge__mono').forEach((m) => {
        if (m.closest('.sports-card')?.textContent?.includes('Celtics')) initials.push(m.textContent ?? '');
      }));
      seen.observe(document.body, { childList: true, subtree: true });
      const user = userEvent.setup();
      renderApp('/sports', new Repo([
        p('one', '[Mock] NBA: LA Lakers x Celtics', at(20), 2 * H, 'Basquetebol', { live: true }),
        p('two', '[Mock] MLS: Orlando City vs Mock Magic United', at(23), 2 * H, 'Futebol'),
      ]));
      await screen.findByRole('list', { name: 'Featured' });
      seen.disconnect();
      const card = screen.getAllByRole('button', { name: /^LA Lakers vs Celtics/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect([...card.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/basketball/los-angeles-lakers.webp', './crests/basketball/boston-celtics.webp']);
      expect(card.querySelector('.sports-badge__mono')).toBeNull();
      expect(initials).toEqual([]);
      // Football: Orlando City has its crest; "Mock Magic United" is not the Orlando Magic.
      const football = screen.getAllByRole('button', { name: /^Orlando City vs Mock Magic United/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect([...football.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/teams/orlando-city.webp']);
      // The event page draws them too, with the marks note.
      await user.click(card);
      const title = await screen.findByRole('heading', { level: 1, name: /LA Lakers.*Celtics/ });
      expect([...title.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/basketball/los-angeles-lakers.webp', './crests/basketball/boston-celtics.webp']);
      expect(screen.getByText(/trademarks of their owners/)).toBeInTheDocument();
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('an MLB game: both logos from the first paint and on its page; a KBO game with the same nicknames gets none', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 1, teams: [], comps: [],
      leagues: { mlb: { sport: 'baseball', teams: [
        ['New York Yankees', 'Yankees', 'US', 0, '', 'baseball/new-york-yankees.webp', ['Yankees']],
        ['Boston Red Sox', 'Red Sox', 'US', 0, '', 'baseball/boston-red-sox.webp', ['Red Sox']],
        ['Minnesota Twins', 'Twins', 'US', 0, '', 'baseball/minnesota-twins.webp', ['Twins']],
        ['Detroit Tigers', 'Tigers', 'US', 0, '', 'baseball/detroit-tigers.webp', ['Tigers']],
      ] } },
    }));
    try {
      const initials: string[] = [];
      const seen = new MutationObserver(() => document.querySelectorAll('.sports-card .sports-badge__mono').forEach((m) => {
        if (m.closest('.sports-card')?.textContent?.includes('Red Sox')) initials.push(m.textContent ?? '');
      }));
      seen.observe(document.body, { childList: true, subtree: true });
      const user = userEvent.setup();
      renderApp('/sports', new Repo([
        p('one', '[Mock] MLB: Yankees x Red Sox', at(20), 3 * H, 'Beisebol', { live: true }),
        p('two', '[Mock] KBO: Twins x Tigers', at(22), 3 * H, 'Beisebol'),
      ]));
      await screen.findByRole('list', { name: 'Featured' });
      seen.disconnect();
      const card = screen.getAllByRole('button', { name: /^Yankees vs Red Sox/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect([...card.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/baseball/new-york-yankees.webp', './crests/baseball/boston-red-sox.webp']);
      expect(card.querySelector('.sports-badge__mono')).toBeNull();
      expect(initials).toEqual([]);
      const kbo = screen.getAllByRole('button', { name: /^Twins vs Tigers/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect(kbo.querySelector('.sports-badge img')).toBeNull();
      expect(kbo.querySelectorAll('.sports-badge__mono')).toHaveLength(2);
      await user.click(card);
      const title = await screen.findByRole('heading', { level: 1, name: /Yankees.*Red Sox/ });
      expect([...title.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/baseball/new-york-yankees.webp', './crests/baseball/boston-red-sox.webp']);
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('device report: a "‖" (or a lookalike bar) in the title or sub-title never reaches the card overline', async () => {
    renderApp('/sports', new Repo([
      p('one', 'NFL ‖ Baltimore Ravens x Cleveland Browns', at(20), 3 * H, 'Futebol Americano', { live: true }),
      p('two', 'Palmeiras x Estudiantes', at(21), 2 * H, 'Futebol', { subtitle: 'Copa Libertadores da América ║ Final' }),
    ]));
    await screen.findByRole('list', { name: 'Featured' });
    const comp = (name: RegExp) => screen.getAllByRole('button', { name }).map((b) => b.closest('.sports-card')?.querySelector('.sports-card__comp')?.textContent).find(Boolean);
    expect(comp(/^Baltimore Ravens vs Cleveland Browns/)).toBe('NFL'); // the league names its sport
    expect(comp(/^Palmeiras vs Estudiantes/)).toBe('Copa Libertadores da América');
    // Event cards and the hero (a channel card in "Sports channels" shows the guide's own title, as Live TV does).
    const leaks = [...document.querySelectorAll('.sports-card, .sports-hero')].filter((el) => /[‖║]/.test(el.textContent ?? '')).map((el) => el.textContent);
    expect(leaks).toEqual([]);
  });

  it('sections: NFL, NHL, MLB and the other sports "other" held get their own chip and rail, in order, only with events', async () => {
    const user = userEvent.setup();
    renderApp('/sports', new Repo([
      ...LIVE_MATCH,
      p('two', 'NFL: Baltimore Ravens x Cleveland Browns', at(20), 3 * H, 'Futebol Americano', { live: true }),
      p('two', 'NFL: Kansas City Chiefs x Buffalo Bills', at(23, 30), 3 * H, 'Futebol Americano'),
      p('gen', 'NHL: Boston Bruins x Toronto Maple Leafs', at(21), 3 * H, 'Hóquei no gelo'),
      p('gen', 'Râguebi: Taça Mock - Mock Leões XV vs Mock Lobos XV', at(22), 2 * H, 'Desporto'),
      p('gen', 'Râguebi: Taça Mock - Mock Norte XV vs Mock Sul XV', at(14, 0, 1), 2 * H, 'Desporto'),
      p('three', 'Golfe: Mock Open — 3.ª volta', at(21), 4 * H, 'Golfe'),
    ], WITH_THIRD));
    const chips = await screen.findByRole('group', { name: 'Sport' });
    // Football first, then the US leagues, then the rest by how many events they have (rugby 2, golf 1).
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Football', 'American football', 'Ice hockey', 'Rugby', 'Golf']);
    expect(within(chips).queryByRole('button', { name: 'Baseball' })).toBeNull(); // no baseball in the guide: no chip
    // Each has its rail; the NFL's names its league.
    expect(screen.getByRole('list', { name: 'American football · NFL' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Rugby' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Other sports' })).toBeNull(); // nothing left in "other"
    // A chip filters the hero and the rails to that sport.
    await user.click(within(chips).getByRole('button', { name: 'Ice hockey' }));
    expect(within(chips).getByRole('button', { name: 'Ice hockey' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('list', { name: 'Ice hockey' })).toBeInTheDocument(); // one NHL game: no league named on its own
    expect(screen.queryByRole('list', { name: 'Rugby' })).toBeNull();
  });

  it('a remembered sport chip whose sport has no events now falls back to All', async () => {
    sportsView.set({ filter: 'baseball' });
    renderApp('/sports', full());
    const chips = await screen.findByRole('group', { name: 'Sport' });
    expect(within(chips).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('an NHL game: both logos from the first paint, a mostly white one on its tile colour\'s plate', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 2, teams: [], comps: [],
      leagues: { nhl: { sport: 'icehockey', teams: [
        ['Toronto Maple Leafs', 'Maple Leafs', 'CA', 0, '', 'hockey/toronto-maple-leafs.webp', ['Maple Leafs', 'Leafs'], '#0d185f'],
        ['Montréal Canadiens', 'Canadiens', 'CA', 0, '', 'hockey/montreal-canadiens.webp', ['Canadiens', 'Habs']],
      ] } },
    }));
    try {
      renderApp('/sports', new Repo([p('one', '[Mock] NHL: Toronto Maple Leafs x Montréal Canadiens', at(20), 3 * H, 'Hóquei no gelo', { live: true })]));
      await screen.findByRole('list', { name: 'Featured' });
      const card = screen.getAllByRole('button', { name: /^Toronto Maple Leafs vs Montréal Canadiens/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      const badges = [...card.querySelectorAll('.sports-badge')];
      expect(badges.map((b) => b.querySelector('img')?.getAttribute('src'))).toEqual(['./crests/hockey/toronto-maple-leafs.webp#plate=0d185f', './crests/hockey/montreal-canadiens.webp']);
      expect(badges.map((b) => b.classList.contains('has-plate'))).toEqual([true, false]);
      expect((badges[0] as HTMLElement).style.background).toMatch(/#0d185f|rgb\(13, 24, 95\)/);
      expect(card.querySelector('.sports-badge__mono')).toBeNull();
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('an NFL game: both logos from the first paint (the Jets on their green); a college game with the same nicknames gets none', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 2, teams: [], comps: [],
      leagues: { nfl: { sport: 'americanfootball', teams: [
        ['New York Jets', 'Jets', 'US', 0, '', 'american-football/new-york-jets.webp', ['Jets'], '#01562f'],
        ['Buffalo Bills', 'Bills', 'US', 0, '', 'american-football/buffalo-bills.webp', ['Bills']],
        ['Carolina Panthers', 'Panthers', 'US', 0, '', 'american-football/carolina-panthers.webp', ['Panthers']],
        ['Arizona Cardinals', 'Cardinals', 'US', 0, '', 'american-football/arizona-cardinals.webp', ['Cardinals']],
      ] } },
    }));
    try {
      renderApp('/sports', new Repo([
        p('one', '[Mock] NFL: Jets x Bills', at(20), 3 * H, 'Futebol Americano', { live: true }),
        p('two', '[Mock] NCAA Football: Panthers x Cardinals', at(22), 3 * H, 'Futebol Americano'),
      ]));
      await screen.findByRole('list', { name: 'Featured' });
      const card = (name: RegExp) => screen.getAllByRole('button', { name }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect([...card(/^Jets vs Bills/).querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/american-football/new-york-jets.webp#plate=01562f', './crests/american-football/buffalo-bills.webp']);
      expect(card(/^Jets vs Bills/).querySelector('.sports-badge__mono')).toBeNull();
      expect(card(/^Panthers vs Cardinals/).querySelector('.sports-badge img')).toBeNull();
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('an NBB game: the clubs\' basketball logos from the first paint; the same clubs in a football match keep their football crests', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 2, comps: [],
      teams: [['Flamengo', 'Flamengo', 'BR', 0, 'RJ', 'teams/flamengo.webp'], ['Corinthians', 'Corinthians', 'BR', 0, 'SP', 'teams/corinthians.webp']],
      leagues: { nbb: { sport: 'basketball', teams: [
        ['Flamengo', 'Flamengo', 'BR', 0, '', 'nbb/flamengo.webp', ['Flamengo']],
        ['Corinthians', 'Corinthians', 'BR', 0, '', 'nbb/corinthians.webp', ['Corinthians']],
      ] } },
    }));
    try {
      renderApp('/sports', new Repo([
        p('one', '[Mock] NBB: Flamengo x Corinthians', at(20), 2 * H, 'Basquete', { live: true }),
        p('two', '[Mock] Brasileirão: Flamengo x Corinthians', at(22), 2 * H, 'Futebol'),
      ]));
      await screen.findByRole('list', { name: 'Featured' });
      const cards = screen.getAllByRole('button', { name: /^Flamengo vs Corinthians/ }).map((b) => b.closest('.sports-card') as HTMLElement);
      const srcs = cards.map((c) => [...c.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src')).join(' '));
      expect(srcs).toContain('./crests/nbb/flamengo.webp ./crests/nbb/corinthians.webp');
      expect(srcs).toContain('./crests/teams/flamengo.webp ./crests/teams/corinthians.webp');
      for (const c of cards) expect(c.querySelector('.sports-badge__mono')).toBeNull();
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('device report: "São José x Suzano" on a volleyball listing shows both Superliga crests from the first paint', async () => {
    setCrestIndexForTests(buildCrestIndex({
      v: 2, comps: [], teams: [['São José', 'São José', 'BR', 2, 'SP', 'teams/sao-jose.webp']],
      leagues: { 'superliga-m': { sport: 'volleyball', teams: [
        ['Viapol Vôlei São José', 'São José', 'BR', 0, '', 'volleyball-m/viapol-volei-sao-jose.webp', ['São José']],
        ['Suzano Vôlei', 'Suzano', 'BR', 0, '', 'volleyball-m/suzano-volei.webp', ['Suzano']],
      ] } },
    }));
    try {
      renderApp('/sports', new Repo([p('one', '[Mock] São José x Suzano', at(20), 2 * H, 'Vôlei', { live: true })]));
      await screen.findByRole('list', { name: 'Featured' });
      const card = screen.getAllByRole('button', { name: /^São José vs Suzano/ }).map((b) => b.closest('.sports-card') as HTMLElement).find(Boolean)!;
      expect([...card.querySelectorAll('.sports-badge img')].map((i) => i.getAttribute('src'))).toEqual(['./crests/volleyball-m/viapol-volei-sao-jose.webp', './crests/volleyball-m/suzano-volei.webp']);
      expect(card.querySelector('.sports-badge__mono')).toBeNull();
    } finally {
      setCrestIndexForTests(undefined);
    }
  });

  it('a finished event lists each channel\'s own airing: OK plays it from the archive; never what the channel shows now', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports?view=calendar', full());
    await user.click(await screen.findByRole('button', { name: /^Mock Cobalt vs Mock Ember/ }));
    const where = await screen.findByRole('list', { name: 'Where to watch' });
    const [row] = within(where).getAllByRole('listitem');
    expect(row).toHaveTextContent('Mock Desporto 1 HD');
    expect(row).toHaveTextContent('[Mock] Liga Mock: Mock Cobalt vs Mock Ember'); // the airing's own title and time…
    expect(row).toHaveTextContent(/Today (04:00 PM|16:00)/);
    expect(row).toHaveTextContent('In the archive');
    expect(row).not.toHaveTextContent('Mock FC Aurora'); // …not the match this channel shows now
    expect(screen.getByText('OK plays it from that channel’s archive.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Watch channel now' })).toBeNull();
    await user.click(within(row!).getByRole('button'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/catchup/s%3Aone'));
    expect(router.state.location.search).toBe(`?start=${at(16)}&stop=${at(16) + 110 * M}`);
  });

  it('a finished event without an archive says so; its rows are not buttons and nothing offers "watch now"', async () => {
    remote(); // its focus checks are a TV's
    const user = userEvent.setup();
    renderApp('/sports?view=calendar', new Repo([...LIVE_MATCH, ...OTHERS, p('two', '[Mock] Liga Mock: Mock Riverside vs Mock Vertex', at(14), 2 * H)]));
    await user.click(await screen.findByRole('button', { name: /^Mock Riverside vs Mock Vertex/ }));
    const where = await screen.findByRole('list', { name: 'Where to watch' });
    const [row] = within(where).getAllByRole('listitem');
    expect(row).toHaveTextContent('[Mock] Liga Mock: Mock Riverside vs Mock Vertex');
    expect(row).toHaveTextContent('No archive on this channel');
    expect(within(row!).queryByRole('button')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent(/Not available to replay/);
    expect(screen.queryByRole('button', { name: 'Watch channel now' })).toBeNull();
    expect(screen.queryByRole('button', { name: /archive/i })).toBeNull();
    // The page's first control (TV focus) is then the first follow toggle.
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Follow Liga Mock'));
  });

  it('an upcoming event lists each channel\'s airing with its reminder; OK sets a reminder on that channel', async () => {
    const user = userEvent.setup();
    renderApp('/sports?view=calendar', full());
    await user.click(await screen.findByRole('button', { name: /^Mock Portugal vs Mock Espanha/ }));
    const where = await screen.findByRole('list', { name: 'Where to watch' });
    const [row] = within(where).getAllByRole('listitem');
    expect(row).toHaveTextContent('Mock Generalista');
    expect(row).toHaveTextContent(/Today (09:00 PM|21:00)/);
    expect(row).toHaveTextContent('Remind me');
    await user.click(within(row!).getByRole('button'));
    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent('Mock Generalista');
  });

  it('the event sheet of a finished event offers its archive, not the channel now', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/sports?view=calendar', full());
    const row = await screen.findByRole('button', { name: /^Mock Cobalt vs Mock Ember/ });
    fireEvent.contextMenu(row);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryByRole('button', { name: /Watch now/ })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Watch (archive)' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/catchup/s%3Aone'));
  });

  it('with a remote, opening an event page focuses its first action; Back from "Watch now" returns to it', async () => {
    remote();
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

  it('on a touch screen (the Android app included) opening an event page does not move the focus', async () => {
    const touch = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    (window as { NexusAndroid?: unknown }).NexusAndroid = {};
    try {
      const user = userEvent.setup();
      renderApp('/sports', full());
      const hero = await screen.findByRole('region', { name: 'Mock FC Aurora vs Mock United' });
      await user.click(within(hero).getByRole('button', { name: 'Details' }));
      const watch = await screen.findByRole('button', { name: 'Watch now' });
      expect(watch).not.toHaveFocus();
      expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument(); // the page's own back button, for touch
    } finally {
      delete (window as { NexusAndroid?: unknown }).NexusAndroid;
      if (touch) Object.defineProperty(navigator, 'maxTouchPoints', touch); else delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
    }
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
