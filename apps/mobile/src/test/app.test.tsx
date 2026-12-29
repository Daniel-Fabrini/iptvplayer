import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { EpgIndex } from '@nexus/core';
import { DemoRepository, type ContentRepository } from '../data/repository';
import { ParentalStorageError, getLockedChannels, parental, resetLockedChannels, setChannelLocked } from '../state/parentalPin';

describe('navigation', () => {
  it('first run (no list of their own): the splash leads to a welcome, never an error; the demo stays one press away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { router } = renderApp('/');
    expect(screen.getByRole('img', { name: 'PIPO' })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'));
    // Storage reads started under fake timers finish only while they still run (shouldAdvanceTime).
    const demo = await screen.findByRole('button', { name: 'Explore the demo' });
    vi.useRealTimers();
    expect(await screen.findByRole('heading', { name: 'Welcome to PIPO' })).toBeInTheDocument();
    expect(screen.getByText(/Your library is still empty/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load|Check your connection/)).toBeNull();
    // Every way to add a list is one press away (Module 10): Xtream, M3U link, M3U file; no phone pairing in a browser.
    expect(screen.getByRole('button', { name: /^Xtream Codes account/ })).toHaveAttribute('data-nav-primary');
    expect(screen.getByRole('button', { name: /^Playlist link/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Playlist file/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /with your phone/ })).toBeNull();
    await userEvent.setup().click(demo);
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(await screen.findByRole('heading', { name: 'The Gilded Hour' })).toBeInTheDocument();
  });

  it('shows the load error (cause, nothing deleted, actions) on the splash and recovers on retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const opts = { latency: 0, fail: true };
    const { router } = renderApp('/', new DemoRepository(opts));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(await screen.findByText("Couldn't load your lists")).toBeInTheDocument();
    expect(screen.getByText('Your sources and settings were not deleted.')).toBeInTheDocument();
    expect(screen.getByText(/^Likely cause:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue without loading' })).toBeInTheDocument();
    opts.fail = false;
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole('button', { name: 'Try again' }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    vi.useRealTimers();
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
  });

  it('provides a premium horizontal navigation for TV and landscape layouts', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home');
    const nav = screen.getByRole('navigation', { name: 'TV navigation' });
    expect(within(nav).getByRole('link', { name: 'For you' })).toHaveAttribute('aria-current', 'page');
    await user.click(within(nav).getByRole('link', { name: 'Live' }));
    expect(router.state.location.pathname).toBe('/live');
    expect(within(nav).getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page');
  });

  it('switches between Home, Live TV and Cinema with the tab bar', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home');
    const tabs = screen.getByRole('navigation', { name: 'Main' });
    expect(within(tabs).getByRole('link', { name: 'For you' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(tabs).getByRole('link', { name: 'Live' }));
    expect(router.state.location.pathname).toBe('/live');
    expect(await screen.findByRole('heading', { name: 'Live TV' })).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(tabs).getByRole('link', { name: 'Movies' }));
    expect(router.state.location.pathname).toBe('/cinema');
    expect(await screen.findByRole('heading', { name: 'Cinema' })).toBeInTheDocument();
  });

  it('explains that Cinema needs an Xtream VOD catalogue when no titles exist', async () => {
    const emptyRepository: ContentRepository = {
      channels: async () => [],
      epg: async () => EpgIndex.EMPTY,
      media: async () => [],
    };
    const user = userEvent.setup();
    const { router } = renderApp('/cinema', emptyRepository);

    expect(await screen.findByText('No movies in your library')).toBeInTheDocument();
    expect(screen.getByText(/M3U live playlists appear in Live TV, not Cinema/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage sources' }));
    expect(router.state.location.pathname).toBe('/sources');
  });

  it('shows an honest empty state without exposing unfinished account or billing controls', async () => {
    const emptyRepository: ContentRepository = {
      channels: async () => [],
      epg: async () => EpgIndex.EMPTY,
      media: async () => [],
    };
    renderApp('/home', emptyRepository);

    expect(await screen.findByRole('heading', { name: 'Your cinema is waiting' })).toBeInTheDocument();
    expect(screen.getByText(/Movies and series from an Xtream source with VOD/)).toBeInTheDocument();
    expect(screen.queryByText('Demo data')).not.toBeInTheDocument();
    expect(screen.queryByText('Premium preview')).not.toBeInTheDocument();
    expect(screen.queryByText(/Ask PIPO AI/)).not.toBeInTheDocument();
    expect(screen.queryByText(/3 days of Premium remaining/)).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: /Account/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/No trial is running/)).not.toBeInTheDocument();
  });

  it('redirects unknown routes to Home', async () => {
    const { router } = renderApp('/nope');
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
  });
});

describe('Live TV', () => {
  // The demo guide is generated per calendar day; pin the clock to midday so
  // six-hour guide windows never cross midnight (CI failed at 23:20 UTC).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it('lists channels with now/next guide data', async () => {
    renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).getByRole('button', { name: /^Aurora News, now: / })).toBeInTheDocument();
    // Same card as the phone: name + current programme on the row; "next" is in the preview pane / guide.
    expect(within(list).getAllByRole('button', { name: /, now: / }).length).toBeGreaterThan(5);
  });

  it('"TV Guide" opens the guide screen on Live\'s list, at now: ruler, channels, programmes, now line', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live');
    await screen.findByRole('list', { name: 'Channels' }); // Live's list is loaded: it is handed to the guide
    await user.click(screen.getByRole('button', { name: 'TV Guide' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/guide'));
    expect(router.state.location.search).toContain('from=live');
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    expect(within(grid).getByRole('group', { name: 'Aurora News' })).toBeInTheDocument();
    expect(within(grid).getByRole('group', { name: 'Meridian 24' })).toBeInTheDocument();
    expect(within(grid).getAllByText('World Briefing').length).toBeGreaterThan(0);
    expect(within(grid).getByLabelText('Times')).toBeInTheDocument();
    expect(grid.querySelector('.guide-grid__now-pill')?.textContent).toMatch(/12:00/);
    // The list is Live's: its label is the filter shown; "Back to now" and the days are in the toolbar.
    expect(screen.getByRole('button', { name: /^Channels shown: All channels/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to now' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Days' })).getByRole('button', { name: /^Today,/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('TV guide: arrow keys move between programmes and channels keeping the time; a future programme opens its details', async () => {
    const user = userEvent.setup();
    renderApp('/guide');
    const grid = await screen.findByRole('region', { name: /TV guide/ });
    await within(grid).findAllByText('World Briefing');
    const live = grid.querySelector<HTMLElement>('.guide-cell[data-row="0"].is-live')!;
    live.focus();
    await user.keyboard('{ArrowRight}');
    const next = document.activeElement as HTMLElement;
    expect(next.classList.contains('guide-cell')).toBe(true);
    expect(next.dataset.row).toBe('0');
    expect(Number(next.dataset.start)).toBeGreaterThanOrEqual(Number(live.dataset.start));
    await user.keyboard('{ArrowDown}');
    const below = document.activeElement as HTMLElement;
    expect(below.dataset.row).toBe('1');
    await user.keyboard('{ArrowUp}');
    expect((document.activeElement as HTMLElement).dataset.start).toBe(next.dataset.start); // the same programme: the time was kept
    // OK on a future programme: its details (Remind me, Watch the channel now).
    const title = next.getAttribute('aria-label')!.split(',')[0]!;
    await user.keyboard('{Enter}');
    const details = await screen.findByRole('dialog', { name: title });
    expect(within(details).getByRole('button', { name: 'Remind me' })).toBeInTheDocument();
    expect(within(details).getByRole('button', { name: 'Watch channel now' })).toBeInTheDocument();
    expect(within(details).getByText(/^Starts in/)).toBeInTheDocument();
  });

  it('opens a six-hour programme guide for a live channel', async () => {
    const user = userEvent.setup();
    renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    await user.click(within(list).getByRole('button', { name: 'Guide for Aurora News' }));
    const guide = await screen.findByRole('dialog', { name: /Guide · Aurora News/ });
    expect(within(guide).getAllByText('World Briefing').length).toBeGreaterThan(0);
    expect(within(guide).getAllByText(/Demonstration listing on Aurora News/).length).toBeGreaterThan(0);
  });

  it('favourites a channel and filters by Favorites (persisted)', async () => {
    const user = userEvent.setup();
    renderApp('/live');
    await user.click(await screen.findByRole('button', { name: 'Add Meridian 24 to favorites' }));
    await user.click(within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: 'Favorites' }));
    const list = screen.getByRole('list', { name: 'Channels' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText('Meridian 24')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('nexus.library.v1')!).favoriteChannels).toEqual(['demo:meridian-24']);
  });

  it('shows empty states for search and empty favourites', async () => {
    const user = userEvent.setup();
    renderApp('/live');
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    await user.type(await screen.findByRole('searchbox', { name: 'Search channels' }), 'zzzz');
    await user.click(screen.getByRole('button', { name: 'Show results' }));
    expect(screen.getByText('No matches')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await user.click(within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: 'Favorites' }));
    expect(screen.getByText('No favourites yet')).toBeInTheDocument();
  });

  it('shows an error state with retry when channels fail to load', async () => {
    renderApp('/live', new DemoRepository({ latency: 0, fail: true }));
    expect(await screen.findByText("Couldn't load channels")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Cinema → Player', () => {
  it('opens a movie\'s details page from the catalogue and starts playback', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/cinema');
    const rail = await screen.findByRole('region', { name: 'All movies' });
    await user.click(within(rail).getByRole('button', { name: /^Obsidian Coast/ }));
    const page = await screen.findByRole('article', { name: 'Obsidian Coast' });
    await user.click(within(page).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/mv-obsidian-coast'));
    // The router's location changes before React commits the player screen (a transition): find the player itself
    // first, or the details page's title, still on screen for that moment, is the text matched (then removed).
    expect(await screen.findByLabelText('Obsidian Coast video')).toBeInTheDocument();
    expect(screen.getByText('Obsidian Coast')).toHaveClass('player__title');

    await user.click(screen.getByRole('button', { name: 'Playback settings' }));
    const settings = await screen.findByRole('dialog', { name: 'Playback settings' });
    const aspect = within(settings).getByRole('radiogroup', { name: 'Aspect ratio' });
    await user.click(within(aspect).getByRole('radio', { name: 'Fill (crop)' }));
    expect(within(aspect).getByRole('radio', { name: 'Fill (crop)' })).toHaveAttribute('aria-checked', 'true');
    expect(localStorage.getItem('nexus.player.aspect')).toBe('fill');
  });

  it('lists series episodes by season', async () => {
    const user = userEvent.setup();
    renderApp('/cinema?tab=series&item=sr-meridian-house');
    const page = await screen.findByRole('article', { name: 'Meridian House' });
    expect(within(within(page).getByRole('list', { name: 'Season 1' })).getAllByRole('listitem')).toHaveLength(6);
    await user.click(within(page).getByRole('tab', { name: /^Season 2,/ }));
    expect(within(page).getByRole('tab', { name: /^Season 2,/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(page).getByText('E1 · Chapter 7')).toBeInTheDocument();
  });

  it('shows "Not available" for unknown items', async () => {
    renderApp('/player/movie/does-not-exist');
    expect(await screen.findByText('Not available')).toBeInTheDocument();
  });
});


describe('parental channel locks', () => {
  beforeEach(() => localStorage.clear());

  it('stores, deduplicates and removes locked channel keys', () => {
    setChannelLocked('channel:aurora', true);
    setChannelLocked('channel:aurora', true);
    setChannelLocked('channel:meridian', true);

    expect(getLockedChannels()).toEqual(['channel:aurora', 'channel:meridian']);

    setChannelLocked('channel:aurora', false);
    expect(getLockedChannels()).toEqual(['channel:meridian']);
  });

  it('fails closed on malformed stored lock data: every channel asks for the PIN until the list is reset', () => {
    localStorage.setItem('nexus.parental.locked-channels.v1', '{invalid');
    expect(() => getLockedChannels()).toThrow(ParentalStorageError);
    expect(() => setChannelLocked('any', true)).toThrow(ParentalStorageError); // never overwrites the unreadable list
    const ch = { key: 'k1', name: 'One', url: 'https://x/1.m3u8', group: 'News', epgId: '', hints: {} };
    expect(parental().locksUnreadable).toBe(true);
    expect(parental().restricted(ch)).toBe(true);
    resetLockedChannels();
    expect(getLockedChannels()).toEqual([]);
    expect(parental().restricted(ch)).toBe(false);
  });
});

describe('Live TV country filter', () => {
  it('keeps the chosen country after leaving Live TV and offers a one-tap way back to all countries', async () => {
    localStorage.setItem('nexus.live.country.v1', JSON.stringify('PT'));
    const ch = (key: string, name: string, country: string) => ({ key, name, url: `https://x/${key}.m3u8`, group: 'News', epgId: '', country, hints: {} });
    const repo: ContentRepository = {
      channels: async () => [ch('a', 'RTP 1', 'PT'), ch('b', 'Globo', 'BR')],
      epg: async () => EpgIndex.EMPTY,
      media: async () => [],
    };
    const user = userEvent.setup();
    const { router } = renderApp('/live', repo);
    const button = await screen.findByRole('button', { name: /Filter by Portugal/ });
    expect(button).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Channels' });
    expect(within(list).queryByText('Globo')).toBeNull();
    await router.navigate('/home');
    await router.navigate('/live');
    expect(await screen.findByRole('button', { name: /Filter by Portugal/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all countries' }));
    expect(await screen.findByRole('button', { name: 'Filter channels by country' })).toBeInTheDocument();
    expect(await within(screen.getByRole('list', { name: 'Channels' })).findByText('Globo')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('nexus.live.country.v1')!)).toBe('');
  });
});
