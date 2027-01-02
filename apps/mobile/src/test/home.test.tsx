import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { playbackList, setPlaybackList } from '../state/liveContext';
import { setChannelLocked } from '../state/parentalPin';
import { HERO_INTERVAL_MS, HERO_SCROLL_PAUSE_MS, _resetHeroInput } from '../screens/home/HomeHero';

const own = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'x1', ...extra });
const channel = (key: string, name: string, extra: Partial<Channel> = {}): Channel =>
  ({ key, name, epgId: '', group: 'News', url: `https://cdn.example/${key}.m3u8`, sourceId: 'x1', ...extra });

const source = (id: string, type: SourceRecord['type'], enabled: boolean) =>
  ({ id, name: id, type, enabled, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 }) as unknown as SourceRecord;

/** A user with their own Xtream source; the demo catalogue is still (wrongly) present in the data. */
function repoWithOwnSource(media: MediaItem[], channels: Channel[]): ContentRepository {
  return {
    channels: async () => channels, epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: { list: async () => [source('x1', 'xtream', true), source('demo', 'demo', false)], subscribe: () => () => {} } as unknown as SourceManager,
  };
}

const hero = () => screen.getByRole('region', { name: 'Featured titles' });

describe('Home', () => {
  it('never presents demo content as the user\'s once they have their own source', async () => {
    const demoMovie: MediaItem = { id: 'mv-demo', kind: 'movie', title: 'Fictional Demo Film', year: 2025, genres: ['Drama'], synopsis: '', url: 'https://x/demo.m3u8' };
    const demoSeries: MediaItem = { id: 'sr-demo', kind: 'series', title: 'Fictional Demo Series', year: 2025, genres: ['Drama'], synopsis: '', episodes: [] };
    renderApp('/home', repoWithOwnSource(
      [demoMovie, own('xtvod:1', 'Real Film One', { poster: 'https://img.example/1.jpg' }), own('xtvod:2', 'Real Film Two'), demoSeries, own('xtseries:3', 'Real Series', { kind: 'series', url: undefined })],
      [channel('demo:aurora', 'Demo Aurora', { sourceId: undefined }), channel('x1:rtp', 'RTP 1')],
    ));
    expect(await screen.findByRole('heading', { name: 'Real Film One', level: 1 })).toBeInTheDocument();
    expect(hero().querySelector('.home-hero__overline')).toHaveTextContent('Film · Featured');
    expect(screen.queryByText('Fictional Demo Film')).toBeNull();
    expect(screen.queryByText('Fictional Demo Series')).toBeNull();
    expect(screen.queryByText('Demo Aurora')).toBeNull();
    expect(screen.queryByText('Demo data')).toBeNull();
    expect(screen.queryByText(/Demo titles are fictional/)).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Featured movies' })).getByRole('button', { name: /^Real Film Two/ })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Featured series' })).getByRole('button', { name: /^Real Series/ })).toBeInTheDocument();
    // Rails without real content are left out: no favourites, nothing in progress, no history yet.
    expect(screen.queryByRole('list', { name: 'Favourite channels' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Continue watching' })).toBeNull();
    expect(screen.queryByRole('list', { name: /^Because you watched/ })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Recommended for you' })).toBeNull();
    // No "add your playlist" prompt for someone who already has one.
    expect(screen.queryByRole('button', { name: /Add your playlist/ })).toBeNull();
  });

  it('labels the demo hero as fictional, shows initials where there is no artwork, and offers to add a playlist', async () => {
    renderApp('/home');
    expect(await screen.findByRole('heading', { name: 'The Gilded Hour', level: 1 })).toBeInTheDocument();
    expect(within(hero()).getByText('Fictional demo title')).toBeInTheDocument();
    expect(hero().querySelector('.home-hero__keyart .nx-art__mono')?.textContent).toBe('GH');
    expect(await screen.findByRole('button', { name: /Add your playlist/ })).toBeInTheDocument();
  });

  it('the hero shows the featured title\'s real fields; Play, Favourite and Details act on it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Night Harbour', { poster: 'https://img.example/nh.jpg', year: 2023, genres: ['Thriller', 'Crime'], rating: '★ 8.2', durationSec: 6300, synopsis: 'A pilot crosses the bay at night.' }),
      own('xtvod:2', 'Quiet Fields', { poster: 'https://img.example/qf.jpg', rating: '★ 6.0' }),
    ], []));
    const title = await screen.findByRole('heading', { name: 'Night Harbour', level: 1 });
    const h = hero();
    expect(h.querySelector('.home-hero__overline')).toHaveTextContent('Film · Featured');
    const meta = h.querySelector('.home-hero__meta')!;
    expect([...meta.children].map((x) => x.textContent)).toEqual(['Thriller, Crime', '2023', '1h 45m', '★ 8.2']);
    expect(within(h).getByText('A pilot crosses the bay at night.')).toBeInTheDocument();
    expect(h.querySelector('.home-hero__keyart img')).toHaveAttribute('src', 'https://img.example/nh.jpg');
    expect(title).toBeInTheDocument();
    // Favourite toggles the title in the library.
    const fav = within(h).getByRole('button', { name: 'Favourite' });
    expect(fav).toHaveAttribute('aria-pressed', 'false');
    await user.click(fav);
    expect(library.get().favoriteMedia).toContain('xtvod:1');
    expect(within(hero()).getByRole('button', { name: 'Favourite' })).toHaveAttribute('aria-pressed', 'true');
    // Details: a film opens its details page in Movies (Module 3); Back returns to Home.
    await user.click(within(hero()).getByRole('button', { name: 'Details' }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/cinema?item=xtvod%3A1'));
    expect(await screen.findByRole('article', { name: 'Night Harbour' })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    await screen.findByRole('heading', { name: 'Night Harbour', level: 1 });
    // Play (the remote's primary control on Home) starts the film; with progress it resumes.
    const play = within(hero()).getByRole('button', { name: 'Play' });
    expect(play).toHaveAttribute('data-nav-primary');
    await user.click(play);
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/xtvod%3A1'));
  });

  it('a film in progress is resumed from the hero; a series with a resume point continues that episode', async () => {
    library.saveProgress('xtvod:1', 754, 6000);
    library.saveProgress('xtep:7', 300, 2400);
    renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Film One', { poster: 'https://img.example/1.jpg', rating: '★ 9.0' }),
      own('xtvod:2', 'Film Two', { poster: 'https://img.example/2.jpg', rating: '★ 8.0' }),
      own('xtseries:9', 'Show Nine', { kind: 'series', url: undefined, poster: 'https://img.example/9.jpg', episodes: [{ id: 'xtep:7', season: 2, episode: 3, title: 'Third', durationSec: 2400, url: 'https://cdn.example/7.mp4' }] }),
    ], []));
    expect(await within(await screen.findByRole('region', { name: 'Featured titles' })).findByRole('button', { name: 'Resume 12:34' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Featured 3 of 3: Show Nine' }));
    expect(await screen.findByRole('heading', { name: 'Show Nine', level: 1 })).toBeInTheDocument();
    expect(within(hero()).getByRole('button', { name: 'Resume S2 E3 · 5:00' })).toBeInTheDocument();
    expect(hero().querySelector('.home-hero__overline')).toHaveTextContent('Series · Featured');
  });

  it('carousel: one indicator per featured title; choosing one shows it; it advances every 8 s only while not focused', async () => {
    _resetHeroInput(); // no touch screen, no input yet: a TV / desktop, where the remote's focus holds the title
    renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Alpha', { poster: 'https://img.example/a.jpg', rating: '★ 9.0' }),
      own('xtvod:2', 'Bravo', { poster: 'https://img.example/b.jpg', rating: '★ 8.0' }),
      own('xtvod:3', 'Charlie', { poster: 'https://img.example/c.jpg', rating: '★ 7.0' }),
    ], []));
    await screen.findByRole('heading', { name: 'Alpha', level: 1 });
    const dots = within(screen.getByRole('group', { name: 'Choose a featured title' })).getAllByRole('button');
    expect(dots.map((d) => d.getAttribute('aria-label'))).toEqual(['Featured 1 of 3: Alpha', 'Featured 2 of 3: Bravo', 'Featured 3 of 3: Charlie']);
    expect(dots[0]).toHaveAttribute('aria-current', 'true');
    // Focusing an indicator (remote) shows that title.
    act(() => dots[1]!.focus());
    expect(screen.getByRole('heading', { name: 'Bravo', level: 1 })).toBeInTheDocument();
    expect(dots[1]).toHaveAttribute('aria-current', 'true');
    act(() => (document.activeElement as HTMLElement).blur());

    const visible = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useFakeTimers();
    try {
      fireEvent.click(dots[0]!); // restarts the timer under fake timers
      expect(screen.getByRole('heading', { name: 'Alpha', level: 1 })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
      expect(screen.getByRole('heading', { name: 'Bravo', level: 1 })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
      expect(screen.getByRole('heading', { name: 'Charlie', level: 1 })).toBeInTheDocument();
      // Focus inside the hero (the viewer is on Play): no auto-advance.
      act(() => within(hero()).getByRole('button', { name: 'Play' }).focus());
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS * 3); });
      expect(screen.getByRole('heading', { name: 'Charlie', level: 1 })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      if (visible) Object.defineProperty(document, 'visibilityState', visible); else delete (document as { visibilityState?: string }).visibilityState;
    }
  });

  it('carousel in the Android app on a phone: Play auto-focused on the visit does not hold the title; a remote\'s focus does', async () => {
    _resetHeroInput();
    const touch = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints');
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 }); // a phone
    const visible = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Alpha', { poster: 'https://img.example/a.jpg' }), own('xtvod:2', 'Bravo', { poster: 'https://img.example/b.jpg' }),
      own('xtvod:3', 'Charlie', { poster: 'https://img.example/c.jpg' }),
    ], []));
    await screen.findByRole('heading', { name: 'Alpha', level: 1 });
    const heading = () => hero().querySelector('h1')!.textContent;
    vi.useFakeTimers();
    try {
      // (choosing a title restarts the timer under fake timers)
      fireEvent.click(within(screen.getByRole('group', { name: 'Choose a featured title' })).getAllByRole('button')[1]!);
      expect(heading()).toBe('Bravo');
      act(() => within(hero()).getByRole('button', { name: 'Play' }).focus()); // what the shell does on every visit
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
      expect(heading()).toBe('Charlie'); // turning anyway
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }); // now the viewer uses keys
      act(() => within(hero()).getByRole('button', { name: 'Play' }).focus());
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS * 2); });
      expect(heading()).toBe('Charlie'); // a remote's focus holds it
    } finally {
      vi.useRealTimers();
      if (visible) Object.defineProperty(document, 'visibilityState', visible); else delete (document as { visibilityState?: string }).visibilityState;
      if (touch) Object.defineProperty(navigator, 'maxTouchPoints', touch); else delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
      _resetHeroInput();
    }
  });

  it('carousel on a phone: swipe left / right for the next / previous title; a tap does not stop it turning', async () => {
    renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Alpha', { poster: 'https://img.example/a.jpg', rating: '★ 9.0' }),
      own('xtvod:2', 'Bravo', { poster: 'https://img.example/b.jpg', rating: '★ 8.0' }),
      own('xtvod:3', 'Charlie', { poster: 'https://img.example/c.jpg', rating: '★ 7.0' }),
    ], []));
    await screen.findByRole('heading', { name: 'Alpha', level: 1 });
    // jsdom has no PointerEvent: a MouseEvent carrying the pointer's type and id stands in for it.
    const Native = (window as { PointerEvent?: unknown }).PointerEvent;
    if (!Native) {
      (window as { PointerEvent?: unknown }).PointerEvent = class extends MouseEvent {
        pointerType: string; pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? ''; this.pointerId = init.pointerId ?? 0; }
      };
    }
    const play = () => within(hero()).getByRole('button', { name: 'Play' });
    const swipe = (from: Element, dx: number, dy = 0, end: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
      fireEvent.pointerDown(from, { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 300 });
      fireEvent[end](from, { pointerType: 'touch', pointerId: 1, clientX: 200 + dx, clientY: 300 + dy });
    };
    const heading = () => hero().querySelector('h1')!.textContent;

    swipe(play(), -120); // started on Play: still a swipe, and Play is not pressed
    expect(heading()).toBe('Bravo');
    expect(hero()).toHaveAttribute('data-swiped', 'next');
    swipe(hero(), -90);
    expect(heading()).toBe('Charlie');
    swipe(hero(), -90); // wraps round
    expect(heading()).toBe('Alpha');
    swipe(hero(), 100);
    expect(heading()).toBe('Charlie');
    expect(hero()).toHaveAttribute('data-swiped', 'prev');
    swipe(hero(), 20); // too short
    swipe(hero(), 60, 120); // mostly up / down: the page scrolls
    swipe(hero(), -200, 0, 'pointerCancel'); // the browser took the gesture
    swipe(hero(), -100, 0); fireEvent.pointerUp(hero(), { pointerType: 'mouse', pointerId: 2, clientX: 0, clientY: 0 });
    expect(heading()).toBe('Alpha');
    fireEvent.pointerDown(hero(), { pointerType: 'mouse', pointerId: 3, clientX: 200, clientY: 300 }); // a mouse drag is not a swipe
    fireEvent.pointerUp(hero(), { pointerType: 'mouse', pointerId: 3, clientX: 40, clientY: 300 });
    expect(heading()).toBe('Alpha');

    const visible = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    vi.useFakeTimers();
    try {
      // A tap on a hero button: the button keeps the focus afterwards, but the carousel goes on turning.
      fireEvent.pointerDown(play(), { pointerType: 'touch', pointerId: 4, clientX: 50, clientY: 50 });
      act(() => play().focus());
      fireEvent.pointerUp(play(), { pointerType: 'touch', pointerId: 4, clientX: 50, clientY: 50 });
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
      expect(heading()).toBe('Bravo');
      expect(hero()).not.toHaveAttribute('data-swiped'); // turned by itself: the usual fade
      // While a finger rests on the hero: no turning.
      fireEvent.pointerDown(hero(), { pointerType: 'touch', pointerId: 5, clientX: 50, clientY: 50 });
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS * 2); });
      expect(heading()).toBe('Bravo');
      fireEvent.pointerUp(hero(), { pointerType: 'touch', pointerId: 5, clientX: 50, clientY: 50 });
      act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
      expect(heading()).toBe('Charlie');
    } finally {
      vi.useRealTimers();
      if (visible) Object.defineProperty(document, 'visibilityState', visible); else delete (document as { visibilityState?: string }).visibilityState;
      if (!Native) delete (window as { PointerEvent?: unknown }).PointerEvent;
    }
  });

  it('carousel: it does not turn while off screen or while the page scrolls, and a new title never moves the page or the focus', async () => {
    // The hero's IntersectionObserver, driven by the test (jsdom has none).
    const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      cb: IntersectionObserverCallback; els: Element[] = [];
      constructor(cb: IntersectionObserverCallback) { this.cb = cb; observers.push(this); }
      observe(el: Element) { this.els.push(el); } unobserve() {} disconnect() { this.els = []; } takeRecords() { return []; }
    });
    const onScreen = (visible: boolean) => {
      for (const o of observers) for (const el of o.els) {
        if (el.classList.contains('home-hero') && el.isConnected) act(() => o.cb([{ isIntersecting: visible, target: el } as unknown as IntersectionObserverEntry], o as unknown as IntersectionObserver));
      }
    };
    _resetHeroInput();
    const touch = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints');
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 }); // a phone
    const visible = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    const into = vi.spyOn(Element.prototype, 'scrollIntoView');
    try {
      renderApp('/home', repoWithOwnSource([
        own('xtvod:1', 'Alpha', { poster: 'https://img.example/a.jpg' }), own('xtvod:2', 'Bravo', { poster: 'https://img.example/b.jpg' }),
        own('xtvod:3', 'Charlie', { poster: 'https://img.example/c.jpg' }),
      ], []));
      await screen.findByRole('heading', { name: 'Alpha', level: 1 });
      const heading = () => hero().querySelector('h1')!.textContent;
      const main = document.getElementById('main')!;
      const rail = within(screen.getByRole('list', { name: 'Featured movies' })).getAllByRole('button')[0]!.closest('.nx-rail')!;
      vi.useFakeTimers();
      try {
        fireEvent.click(within(screen.getByRole('group', { name: 'Choose a featured title' })).getAllByRole('button')[1]!); // restarts the timer
        expect(heading()).toBe('Bravo');
        // Off screen (the viewer is further down the page): no turning at all.
        onScreen(false);
        act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS * 2); });
        expect(heading()).toBe('Bravo');
        // Back on screen: the title shown gets a full interval first.
        onScreen(true);
        act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS - 500); });
        expect(heading()).toBe('Bravo');
        act(() => { vi.advanceTimersByTime(500); });
        expect(heading()).toBe('Charlie');

        // While the page scrolls (a fling, the remote revealing a rail), the title holds; it turns once the page is still.
        main.scrollTop = 300;
        for (let k = 0; k < 30; k++) { act(() => { vi.advanceTimersByTime(500); }); fireEvent.scroll(main); }
        expect(heading()).toBe('Charlie');
        act(() => { vi.advanceTimersByTime(HERO_SCROLL_PAUSE_MS * 2); });
        expect(heading()).toBe('Alpha');
        // A rail scrolled sideways beside it is not the page moving.
        for (let k = 0; k < 16; k++) { act(() => { vi.advanceTimersByTime(500); }); fireEvent.scroll(rail); }
        expect(heading()).toBe('Bravo');

        // A tapped hero button keeps the focus when the title changes by itself (only the picture and text are new),
        // and the page stays where it is.
        const favourite = within(hero()).getByRole('button', { name: 'Favourite' });
        act(() => favourite.focus());
        act(() => { vi.advanceTimersByTime(HERO_INTERVAL_MS); });
        expect(heading()).toBe('Charlie');
        expect(favourite.isConnected).toBe(true);
        expect(document.activeElement).toBe(favourite);
        expect(main.scrollTop).toBe(300);
        expect(into).not.toHaveBeenCalled();
      } finally { vi.useRealTimers(); }
    } finally {
      into.mockRestore();
      vi.unstubAllGlobals();
      if (visible) Object.defineProperty(document, 'visibilityState', visible); else delete (document as { visibilityState?: string }).visibilityState;
      if (touch) Object.defineProperty(navigator, 'maxTouchPoints', touch); else delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
      _resetHeroInput();
    }
  });

  it('poster cards show the provider\'s score (gold star + number) in the artwork\'s top-right corner', async () => {
    renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Alpha', { rating: '★ 9.0' }), own('xtvod:2', 'Bravo', { rating: '★ 7.4' }), own('xtvod:3', 'Charlie', { rating: '★ 16.0' }),
      own('xtvod:4', 'Delta'), own('xtvod:5', 'Echo', { rating: '★ 6.1' }), own('xtvod:6', 'Foxtrot', { rating: '★ 8.8' }), own('xtvod:7', 'Golf', { rating: '★ 5.5' }),
    ], []));
    const rail = await screen.findByRole('list', { name: 'Featured movies' });
    const card = (name: RegExp) => within(rail).getByRole('button', { name });
    expect(card(/^Bravo,/).querySelector('.nx-card__corner .nx-card__rating')).toHaveTextContent('7.4');
    expect(card(/^Bravo,/)).toHaveAccessibleName(/Rating 7\.4/);
    expect(card(/^Delta/).querySelector('.nx-card__rating')).toBeNull(); // no score: no badge
    expect(within(rail).queryByRole('button', { name: /^Charlie/ })?.querySelector('.nx-card__rating') ?? null).toBeNull(); // 16 is not a score
  });

  it('a tap on the hero picture or title opens that title\'s details; its buttons keep their own action', async () => {
    const { router } = renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Alpha', { poster: 'https://img.example/a.jpg' }),
      own('xtvod:2', 'Bravo', { poster: 'https://img.example/b.jpg' }),
    ], []));
    const title = await screen.findByRole('heading', { name: 'Alpha', level: 1 });
    fireEvent.click(within(hero()).getByRole('button', { name: 'Favourite' })); // a button: its own action only
    expect(router.state.location.pathname).toBe('/home');
    fireEvent.click(title);
    await waitFor(() => expect(router.state.location.search).toContain('item=xtvod%3A1'));
  });

  it('continues in-progress titles with progress, time left and S·E; OK resumes; finished ones are out; items can be removed', async () => {
    const user = userEvent.setup();
    library.saveProgress('xtvod:1', 600, 6000);
    library.saveProgress('xtep:7', 300, 2400);
    library.saveProgress('xtvod:2', 5900, 6000); // finished
    const { router } = renderApp('/home', repoWithOwnSource([
      own('xtvod:1', 'Film One'), own('xtvod:2', 'Film Two'),
      own('xtseries:9', 'Show Nine', { kind: 'series', url: undefined, episodes: [{ id: 'xtep:7', season: 2, episode: 3, title: 'Third', durationSec: 2400, url: 'https://cdn.example/7.mp4' }] }),
    ], []));
    const rail = await screen.findByRole('list', { name: 'Continue watching' });
    const items = within(rail).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(rail).getByRole('button', { name: /^Show Nine, S2 · E3 · 35m left/ })).toBeInTheDocument();
    expect(within(rail).getByRole('button', { name: /^Film One, 1h 30m left/ })).toBeInTheDocument();
    expect(within(rail).getAllByRole('progressbar', { name: 'Viewing progress' })).toHaveLength(2);
    expect(within(rail).queryByText('Film Two')).toBeNull();

    await user.click(within(rail).getByRole('button', { name: 'Remove Film One from Continue watching' }));
    expect(library.get().progress['xtvod:1']).toBeUndefined();
    expect(within(screen.getByRole('list', { name: 'Continue watching' })).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(screen.getByRole('list', { name: 'Continue watching' })).getByRole('button', { name: /^Show Nine/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/xtep%3A7'));
  });

  it('shows favourite channels, hides adult and PIN-locked channels and adult films, and plays outside any list scope', async () => {
    const user = userEvent.setup();
    library.toggleFavoriteChannel('x1:news');
    library.toggleFavoriteChannel('x1:locked');
    setChannelLocked('x1:locked', true);
    setPlaybackList({ keys: ['x1:other'], label: 'Brazil' });
    const { router } = renderApp('/home', repoWithOwnSource(
      [own('xtvod:1', 'Film One'), own('xtvod:2', 'Film Two'), own('xtvod:3', 'Night Film', { genres: ['XXX Adults'] })],
      [channel('x1:news', 'News 24'), channel('x1:locked', 'Locked One'), channel('x1:adult', 'Late Channel', { group: 'XXX Adult' })],
    ));
    const favs = await screen.findByRole('list', { name: 'Favourite channels' });
    expect(within(favs).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Locked One')).toBeNull();
    expect(screen.queryByText('Late Channel')).toBeNull();
    expect(screen.queryByText('Night Film')).toBeNull();
    await user.click(within(favs).getByRole('button', { name: /^News 24/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/live/x1%3Anews'));
    expect(playbackList()).toBeNull();
  });

  it('recommendations come from the viewer\'s history: "Because you watched X" and "Recommended for you"; recent channels', async () => {
    const now = Date.now();
    localStorage.setItem('nexus.library.v1', JSON.stringify({
      version: 2, favoriteChannels: [], favoriteMedia: [], recentChannels: ['x1:a', 'x1:b'],
      progress: { 'xtvod:d1': { position: 1800, duration: 5400, updatedAt: now - 60_000 } },
      watched: { 'xtvod:r1': { at: now - 86_400_000 } },
    }));
    library.reload();
    renderApp('/home', repoWithOwnSource([
      own('xtvod:d1', 'Deep Sea', { genres: ['Documentary'] }), own('xtvod:d2', 'Ice Roads', { genres: ['Documentary'] }),
      own('xtvod:d3', 'Old Bridges', { genres: ['Documentary'] }), own('xtvod:d4', 'Night Birds', { genres: ['Documentary'] }),
      own('xtvod:r1', 'First Love', { genres: ['Romance'] }), own('xtvod:r2', 'Second Spring', { genres: ['Romance'] }),
      own('xtvod:r3', 'Third Letter', { genres: ['Romance'] }), own('xtvod:r4', 'Fourth Wall', { genres: ['Romance'] }), own('xtvod:c1', 'Laugh Lines', { genres: ['Comedy'] }),
    ], [channel('x1:a', 'Alpha TV'), channel('x1:b', 'Beta TV')]));
    const because = await screen.findByRole('list', { name: 'Because you watched Deep Sea' });
    expect(within(because).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Ice Roads'), expect.stringContaining('Old Bridges'), expect.stringContaining('Night Birds')]));
    expect(within(because).queryByText('Deep Sea')).toBeNull(); // already being watched
    expect(within(because).queryByText('Laugh Lines')).toBeNull(); // no affinity
    const forYou = screen.getByRole('list', { name: 'Recommended for you' });
    expect(within(forYou).getByText('Second Spring')).toBeInTheDocument();
    expect(within(forYou).queryByText('First Love')).toBeNull(); // already seen
    const recent = screen.getByRole('list', { name: 'Recently watched channels' });
    expect(within(recent).getAllByRole('listitem')).toHaveLength(2);
  });
});
