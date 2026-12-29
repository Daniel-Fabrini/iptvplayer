import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { HeaderClock, sectionOf } from '../layout/AppHeader';
import { formatShortDate, localeStore } from '../i18n';

/** Module 0 app header: localized live clock, tabs and routes, search wiring, remote focus row. */

describe('app header clock', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('formats the compact header date in every locale ("dom., 27 dez")', () => {
    const sunday = new Date(2026, 11, 27, 12, 14).getTime();
    expect(formatShortDate(sunday, 'pt-PT')).toBe('dom., 27 dez');
    expect(formatShortDate(sunday, 'pt-BR')).toBe('dom., 27 dez');
    expect(formatShortDate(sunday, 'es')).toBe('dom, 27 dic');
    expect(formatShortDate(sunday, 'en')).toBe('Sun, Dec 27');
    // Every pt weekday keeps the 3-letter abbreviation with a full stop.
    const week = Array.from({ length: 7 }, (_, i) => formatShortDate(new Date(2026, 11, 27 + i, 9).getTime(), 'pt-PT').split(',')[0]);
    expect(week).toEqual(['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.']);
  });

  it('shows "time · date", updates on every minute boundary and across midnight', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 27, 12, 14, 30));
    localeStore.set('pt-PT');
    const { container } = render(<HeaderClock />);
    const clock = container.querySelector('time')!;
    expect(clock).toHaveTextContent('12:14·dom., 27 dez');
    act(() => { vi.advanceTimersByTime(29_000); });
    expect(clock).toHaveTextContent('12:14'); // not yet: the minute changes at :00
    act(() => { vi.advanceTimersByTime(1_100); });
    expect(clock).toHaveTextContent('12:15');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(clock).toHaveTextContent('12:16');
    act(() => { vi.setSystemTime(new Date(2026, 11, 27, 23, 59, 50)); vi.advanceTimersByTime(60_000); });
    expect(clock).toHaveTextContent('00:00·seg., 28 dez');
    expect(clock.getAttribute('dateTime')).toMatch(/^2026-12-2\dT/);
  });

  it('follows the language at once', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 27, 18, 5));
    localeStore.set('en');
    const { container } = render(<HeaderClock />);
    expect(container.querySelector('time')).toHaveTextContent('06:05 PM·Sun, Dec 27');
    act(() => localeStore.set('es'));
    expect(container.querySelector('time')).toHaveTextContent('18:05·dom, 27 dic');
  });
});

describe('app header tabs and routes', () => {
  it('maps routes to their section (sub-screens keep their tab)', () => {
    expect(sectionOf('/home')).toBe('home');
    expect(sectionOf('/guide')).toBe('guide');
    expect(sectionOf('/sports')).toBe('sports');
    expect(sectionOf('/settings/parental')).toBe('settings');
    expect(sectionOf('/sources/new')).toBe('settings');
    expect(sectionOf('/seriesx')).toBeUndefined();
    expect(sectionOf('/welcome')).toBeUndefined();
  });

  it('every tab routes to its screen and becomes the current one; Settings and the profile are reachable', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home');
    const nav = screen.getByRole('navigation', { name: 'TV navigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label') ?? a.textContent)).toEqual(['For you', 'Live', 'Movies', 'Series', 'Guide', 'Sports']);
    const cases: [string, string][] = [['Live', '/live'], ['Movies', '/cinema'], ['Series', '/series'], ['Guide', '/guide'], ['Sports', '/sports'], ['For you', '/home']];
    for (const [name, path] of cases) {
      await user.click(within(nav).getByRole('link', { name }));
      expect(router.state.location.pathname).toBe(path);
      expect(within(nav).getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      expect(within(nav).getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page')).toHaveLength(1);
    }
    const header = nav.closest('header')!;
    await user.click(within(header).getByRole('link', { name: 'Settings' }));
    expect(router.state.location.pathname).toBe('/settings');
    expect(within(header).getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    // The avatar opens the profile panel (Module 7); its "Manage profiles" leads to the parental settings.
    await user.click(within(header).getByRole('button', { name: 'Profile: Main (adult)' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Profiles' })).getByRole('button', { name: 'Manage profiles' }));
    expect(router.state.location.pathname).toBe('/settings/parental');
  });

  it('Guide renders the TV guide grid full screen; Sports reads the list\'s guide (demo: sports channels, no events)', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/guide');
    expect(await screen.findByRole('heading', { name: 'TV Guide' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: /TV guide/ }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to now' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'TV navigation' })).getByRole('link', { name: 'Sports' }));
    expect(await screen.findByRole('heading', { name: 'No sports events in the guide' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText(/when the list’s guide names them/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open sports channels' }));
    expect(router.state.location.pathname).toBe('/live');
  });

  it('the bottom tab bar (phones): For you, Live, Movies, Series and Sports; Settings is the header\'s gear', async () => {
    const { router } = renderApp('/home');
    const user = userEvent.setup();
    const bar = screen.getByRole('navigation', { name: 'Main' });
    const tabs = within(bar).getAllByRole('link');
    expect(tabs.map((a) => a.textContent)).toEqual(['For you', 'Live', 'Movies', 'Series', 'Sports']);
    await user.click(within(bar).getByRole('link', { name: 'Sports' }));
    expect(router.state.location.pathname).toBe('/sports');
    expect(within(bar).getByRole('link', { name: 'Sports' })).toHaveAttribute('aria-current', 'page');
    // Settings: the gear in the header (on phones too) and the profile panel.
    const header = screen.getByRole('banner');
    await user.click(within(header).getByRole('link', { name: 'Settings' }));
    expect(router.state.location.pathname).toBe('/settings');
  });
});

describe('app header search opens the search screen on every screen (Module 7)', () => {
  const openHeaderSearch = async (path: string) => {
    const user = userEvent.setup();
    const r = renderApp(path);
    await user.click(await screen.findByRole('button', { name: 'Open search' }));
    await waitFor(() => expect(r.router.state.location.pathname).toBe('/search'));
    return { user, ...r };
  };

  it('Home: the library-wide search screen; the header\'s search button is the current entry there', async () => {
    await openHeaderSearch('/home');
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open search' })).toHaveAttribute('aria-current', 'page');
  });

  it('Live: the header opens the global search (channels, films and series), not the channel search of the list', async () => {
    const { user } = await openHeaderSearch('/live');
    expect(screen.queryByRole('searchbox', { name: 'Search channels' })).toBeNull();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'gilded');
    expect((await screen.findAllByRole('button', { name: /The Gilded Hour/ }, { timeout: 3000 })).length).toBeGreaterThan(0);
  });

  it('Movies: the header opens the global search; back on Movies, the screen\'s own search button stays scoped to films', async () => {
    const { user, router } = await openHeaderSearch('/cinema');
    expect(screen.queryByRole('searchbox', { name: 'Search movies' })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/cinema'));
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('searchbox', { name: 'Search movies' })).toBeInTheDocument();
  });

  it('Home showing its welcome panel (no list yet): the header still opens the search, which says there is nothing yet', async () => {
    const empty = { channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => [],
      sources: { list: async () => [], subscribe: () => () => {} } as unknown as SourceManager } as ContentRepository;
    const user = userEvent.setup();
    renderApp('/home', empty);
    await screen.findByRole('heading', { name: 'Welcome to PIPO' });
    await user.click(screen.getByRole('button', { name: 'Open search' }));
    expect(await screen.findByText('Nothing to search yet')).toBeInTheDocument();
  });

  it('a screen without its own search (Settings): the header searches the whole library', async () => {
    const { user } = await openHeaderSearch('/settings');
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'gilded');
    expect((await screen.findAllByRole('button', { name: /The Gilded Hour/ }, { timeout: 3000 })).length).toBeGreaterThan(0);
  });
});

/* ---------- remote: one focus row ---------- */

const ZERO = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
const box = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

/** TV layout by hand (jsdom has none): the header row on top, the screen's controls stacked below it. */
function layout(el: HTMLElement) {
  const header = el.closest('.nx-tv-topbar');
  if (header) {
    if (el === header) return box(0, 0, 1920, 80);
    const items = [...header.querySelectorAll<HTMLElement>('a[href], button')];
    const i = items.indexOf(el);
    return i < 0 ? ZERO : box(400 + i * 110, 20, 100, 40);
  }
  const main = el.closest('main');
  if (!main) return ZERO;
  if (el === main) return box(0, 80, 1920, 1000);
  if (el.closest('.nx-tabbar, [hidden], dialog') || !el.matches(FOCUSABLE)) return ZERO;
  const items = [...main.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !x.closest('.nx-tabbar, [hidden], dialog'));
  return box(100, 120 + items.indexOf(el) * 60, 300, 44);
}

describe('app header with the remote', () => {
  let original: typeof Element.prototype.getBoundingClientRect;
  beforeEach(() => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) { return { ...layout(this as HTMLElement), toJSON: () => ({}) } as DOMRect; };
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = original;
    delete window.NexusAndroid;
  });
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const name = () => { const a = document.activeElement as HTMLElement; return a.getAttribute('aria-label') ?? a.textContent; };

  it('Left/Right walk the whole row (tabs, search, Settings, profile) and stop at its ends', async () => {
    renderApp('/sports');
    await screen.findByRole('heading', { name: 'No sports events in the guide' }, { timeout: 4000 });
    within(screen.getByRole('navigation', { name: 'TV navigation' })).getByRole('link', { name: 'For you' }).focus();
    const seen = [name()];
    for (let i = 0; i < 9; i++) { key('ArrowRight'); seen.push(name()); }
    expect(seen).toEqual(['For you', 'Live', 'Movies', 'Series', 'Guide', 'Sports', 'Open search', 'Settings', 'Profile: Main (adult)', 'Profile: Main (adult)']);
    key('ArrowLeft'); key('ArrowLeft');
    expect(name()).toBe('Open search');
  });

  it('Down enters the screen; Up from its first row lands on the current tab, and Down returns to the same control', async () => {
    renderApp('/sports');
    await screen.findByRole('heading', { name: 'No sports events in the guide' }, { timeout: 4000 });
    const action = screen.getByRole('button', { name: 'Highlights' });
    action.focus();
    key('ArrowUp');
    expect(document.activeElement).toBe(within(screen.getByRole('navigation', { name: 'TV navigation' })).getByRole('link', { name: 'Sports' }));
    expect(document.activeElement).toHaveAttribute('aria-current', 'page');
    key('ArrowLeft');
    expect(name()).toBe('Guide');
    key('ArrowDown');
    expect(document.activeElement).toBe(action);
  });

  it('on a sub-screen of Settings, Up reaches the Settings button (the current entry of the row)', async () => {
    renderApp('/settings');
    const first = await screen.findByRole('button', { name: /^Sources/ }); // the hub's first row (Module 9)
    first.focus();
    key('ArrowUp');
    expect(name()).toBe('Settings');
    expect(document.activeElement).toHaveAttribute('aria-current', 'page');
  });

  it('OK on the header search opens the search screen on its keyboard and Escape / Back returns to the button', async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /min-width: 760px|pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      const { router } = renderApp('/home');
      const button = await screen.findByRole('button', { name: 'Open search' });
      button.focus();
      await user.keyboard('{Enter}');
      await waitFor(() => expect((document.activeElement as HTMLElement).dataset.kb).toBe('a'));
      await user.keyboard('{Escape}');
      await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
      await waitFor(() => expect(document.activeElement).toBe(button));
    } finally { window.matchMedia = mm; }
  });
});
