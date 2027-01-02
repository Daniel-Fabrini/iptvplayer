import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type MediaDetails, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { resetVodViewMemory } from '../screens/movies/moviesView';
import { trailerEmbedUrl } from '../screens/movies/MovieOverlays';

/** Movies (Module 3): the catalogue's rails and remote zones, the details page and its states, trailer, photos. */

const own = (extra: Partial<SourceRecord> = {}) => ({ id: 'src1', name: 'Minha lista', type: 'xtream', enabled: true, status: 'ok', createdAt: 1, ...extra }) as unknown as SourceRecord;
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'src1', ...extra });

function repo(media: MediaItem[], details: (s: string, id: string) => Promise<MediaDetails> = async () => ({}), sources: SourceRecord[] = [own()]): ContentRepository {
  const subscribe = () => () => {};
  return {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: { list: async () => sources, subscribe, subscribeProgress: subscribe, mediaDetails: details, loadEpisodes: async () => [], isSyncing: () => false } as unknown as SourceManager,
    subscribe,
  };
}

const catalogue = Array.from({ length: 12 }, (_, i) => movie(`xtvod:${i}`, `Film ${i}`, {
  genres: [['Drama', 'Crime', 'Comedy'][i % 3]!], year: 2000 + i, rating: `★ ${5 + (i % 5)}`, poster: `https://img.example/${i}.jpg`,
}));

beforeEach(() => { resetVodViewMemory(); });

describe('Movies catalogue', () => {
  it('remote zones: the toolbar and hero are the top of the screen, every rail is a section, the hero is entered on Play', async () => {
    renderApp('/cinema', repo(catalogue));
    const rails = await screen.findByRole('region', { name: 'Movie collections' });
    const toolbar = document.querySelector('.movies-toolbar')!;
    expect(toolbar).toHaveAttribute('data-nav-scroll-top');
    expect(within(toolbar as HTMLElement).getByRole('button', { name: 'Category: All' })).toBeInTheDocument();
    const hero = document.querySelector('.movies-hero .home-hero')!;
    expect(hero).toHaveAttribute('data-nav-entry');
    expect(within(hero as HTMLElement).getByRole('button', { name: 'Play' })).toHaveAttribute('data-nav-entry-target');
    expect(within(hero as HTMLElement).getByRole('button', { name: 'Add to list' })).toBeInTheDocument();
    for (const s of rails.querySelectorAll('.movies-rail')) {
      expect(s).toHaveAttribute('data-nav-section');
      expect(s.querySelector('.nx-rail')).toHaveAttribute('data-nav-zone', 'rail');
    }
  });

  it('rails mount in steps as the viewer reaches them (remote focus), never all at once', async () => {
    const observers: IntersectionObserver[] = [];
    vi.stubGlobal('IntersectionObserver', class { constructor() { observers.push(this as unknown as IntersectionObserver); } observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });
    try {
      const many = Array.from({ length: 400 }, (_, i) => movie(`m${i}`, `M ${i}`, { genres: [`G${i % 12}`], year: 1990 + (i % 30) }));
      renderApp('/cinema', repo(many));
      const rails = await screen.findByRole('region', { name: 'Movie collections' });
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBe(5));
      const last = [...rails.querySelectorAll<HTMLElement>('.movies-rail')].at(-1)!;
      act(() => last.querySelector<HTMLElement>('.nx-card')!.focus());
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBeGreaterThan(5));
      expect(rails.querySelectorAll('.movies-rail').length).toBeLessThan(15);
    } finally { vi.unstubAllGlobals(); }
  });

  it('more rails mounting further down (a fling reaching them, a tap on a poster) never moves the page back up', async () => {
    // Device test (phone): each time Filmes mounted more rails, the page jumped back up to the chips and the tapped
    // poster did not open. The chip row scrolled its selected chip into view on every render, page included.
    const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      cb: IntersectionObserverCallback; els: Element[] = [];
      constructor(cb: IntersectionObserverCallback) { this.cb = cb; observers.push(this); }
      observe(el: Element) { this.els.push(el); } unobserve() {} disconnect() { this.els = []; } takeRecords() { return []; }
    });
    const reach = (selector: string) => { // the observers watching it now (not the ones created as a result)
      const now = observers.flatMap((o) => o.els.filter((el) => el.matches(selector) && el.isConnected).map((el) => [o, el] as const));
      for (const [o, el] of now) act(() => o.cb([{ isIntersecting: true, target: el } as unknown as IntersectionObserverEntry], o as unknown as IntersectionObserver));
    };
    // As a browser would: scrolling an element into view moves the page to it.
    const into = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { document.getElementById('main')!.scrollTop = 60; });
    try {
      const many = Array.from({ length: 600 }, (_, i) => movie(`m${i}`, `M ${i}`, { genres: [`G${i % 24}`], year: 1990 + (i % 30), poster: `https://img.example/${i}.jpg` }));
      const { router } = renderApp('/cinema', repo(many));
      const rails = await screen.findByRole('region', { name: 'Movie collections' });
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBe(5));
      const main = document.getElementById('main')!;
      main.scrollTop = 2400; // the viewer has flung down to the last rails mounted so far
      reach('.movies-rails__more');
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBe(7));
      reach('.movies-rails__more');
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBe(9));
      expect(main.scrollTop).toBe(2400);
      // A tap on a poster of the last rail: it takes the focus (more rails mount), then the click opens it.
      const card = [...rails.querySelectorAll<HTMLElement>('.movies-rail')].at(-1)!.querySelector<HTMLElement>('.nx-card')!;
      act(() => card.focus());
      await waitFor(() => expect(rails.querySelectorAll('.movies-rail').length).toBeGreaterThan(9));
      expect(main.scrollTop).toBe(2400);
      fireEvent.click(card);
      await waitFor(() => expect(router.state.location.search).toMatch(/^\?item=/));
      expect(into).not.toHaveBeenCalled();
    } finally { into.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('"See all" of a genre rail opens that genre\'s grid with focus on its first poster', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repo(catalogue));
    const crime = await screen.findByRole('region', { name: 'Crime' });
    await user.click(within(crime).getByRole('button', { name: 'See all' }));
    const grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getAllByRole('listitem').map((li) => li.getAttribute('data-id')).sort()).toEqual(['xtvod:1', 'xtvod:10', 'xtvod:4', 'xtvod:7']);
    expect(within(screen.getByRole('complementary', { name: 'Cinema categories' })).getByRole('button', { name: 'Crime' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(document.activeElement).toBe(grid.querySelector('.nx-card')));
    expect(grid).toHaveAttribute('data-nav-zone', 'grid');
  });

  it('Home\'s film cards and Details open the same details page; Back returns to Home on the control that opened it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home', repo(catalogue));
    const featured = await screen.findByRole('list', { name: 'Featured movies' });
    await user.click(within(featured).getAllByRole('button')[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe('/cinema'));
    expect(router.state.location.search).toMatch(/^\?item=/);
    expect(await screen.findByRole('article')).toBeInTheDocument();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    // Focus returns to the card that opened the page, then to the hero's Details.
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('list', { name: 'Featured movies' })).getAllByRole('button')[0]));
    await user.click(within(screen.getByRole('region', { name: 'Featured titles' })).getByRole('button', { name: 'Details' }));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('region', { name: 'Featured titles' })).getByRole('button', { name: 'Details' })));
  });
});

describe('Movie details page', () => {
  it('loading: the page opens at once with the catalogue data and a skeleton for the provider details', async () => {
    let release!: (d: MediaDetails) => void;
    renderApp('/cinema?item=xtvod%3A1', repo(catalogue, () => new Promise((r) => { release = r; })));
    const page = await screen.findByRole('article', { name: 'Film 1' });
    expect(within(page).getByRole('status', { name: 'Loading details…' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Play' })).toBeEnabled();
    await act(async () => release({ synopsis: 'Chegou.', cast: 'Ana, Rui', director: 'Eva' }));
    expect(await within(page).findByText('Chegou.')).toBeInTheDocument();
    expect(within(page).queryByRole('status', { name: 'Loading details…' })).toBeNull();
    // With a cast, synopsis + cast are one focus stop for the remote (Down from the actions).
    expect(page.querySelector('.movie-page__info')).toHaveAttribute('tabindex', '0');
    expect(within(page).getByRole('region', { name: 'Top cast' })).toHaveTextContent(/Ana.*Rui/);
    expect(within(page).getByText('Eva')).toBeInTheDocument();
  });

  it('an expired account on the source is named even when the details answer', async () => {
    const source = own({ account: { status: 'Expired', expiresAt: Date.UTC(2026, 0, 2) } } as Partial<SourceRecord>);
    renderApp('/cinema?item=xtvod%3A1', repo(catalogue, async () => ({ synopsis: 'Ok.' }), [source]));
    const page = await screen.findByRole('article', { name: 'Film 1' });
    expect(await within(page).findByRole('alert')).toHaveTextContent(/expired on/);
    expect(within(page).getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
  });

  it('the details page has the film\'s server name looked up ahead of Play (DNS only, in the shell)', async () => {
    const prewarm = vi.fn((_key: string, _url: string) => true);
    window.NexusAndroid = { play: () => true, version: () => 't', prewarm };
    try {
      renderApp('/cinema?item=xtvod%3A1', repo(catalogue));
      await screen.findByRole('article', { name: 'Film 1' });
      await waitFor(() => expect(prewarm).toHaveBeenCalledWith('xtvod:1', 'https://cdn.example/xtvod:1.mp4'));
    } finally { delete window.NexusAndroid; }
  });

  it('no artwork: the initials stand in for the poster (never a broken image)', async () => {
    renderApp('/cinema?item=bare', repo([movie('bare', 'The Gilded Hour', { poster: undefined })]));
    const page = await screen.findByRole('article', { name: 'The Gilded Hour' });
    expect(page.querySelector('.movie-page__keyart .nx-art__mono')).toHaveTextContent('GH');
    expect(page.querySelector('.movie-page__keyart img')).toBeNull();
  });

  it('trailer: only with a trailer id; opens YouTube\'s privacy-enhanced player full screen; Back returns to the button', async () => {
    const user = userEvent.setup();
    renderApp('/cinema?item=xtvod%3A2', repo(catalogue, async (_s, id) => (id === 'xtvod:2' ? { trailer: 'aqz-KE-bpKQ' } : {})));
    const page = await screen.findByRole('article', { name: 'Film 2' });
    const trailer = await within(page).findByRole('button', { name: 'Trailer' });
    expect(document.querySelector('iframe')).toBeNull(); // nothing requested before the viewer asks
    await user.click(trailer);
    const layer = await screen.findByRole('dialog', { name: 'Trailer: Film 2' });
    const frame = layer.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe(trailerEmbedUrl('aqz-KE-bpKQ'));
    expect(frame.getAttribute('src')).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/aqz-KE-bpKQ\?autoplay=1/);
    expect(document.activeElement).toBe(within(layer).getByRole('button', { name: 'Close' })); // keys never go into the embed
    fireEvent(layer, new Event('cancel', { cancelable: true })); // Back / Escape
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Trailer: Film 2' })).toBeNull());
    expect(document.activeElement).toBe(trailer);
  });

  it('photos: the extra backdrops only (never the hero image again), a full-screen viewer with Left / Right, Back returns', async () => {
    const user = userEvent.setup();
    const backdrops = ['https://img.example/b0.jpg', 'https://img.example/b1.jpg', 'https://img.example/b2.jpg'];
    renderApp('/cinema?item=xtvod%3A3', repo(catalogue, async (_s, id) => (id === 'xtvod:3' ? { backdrop: backdrops[0], backdrops } : { backdrop: 'https://img.example/x.jpg', backdrops: ['https://img.example/x.jpg'] })));
    const page = await screen.findByRole('article', { name: 'Film 3' });
    const photos = await within(page).findByRole('region', { name: 'Photos' });
    const buttons = within(photos).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Photo 1 of 2', 'Photo 2 of 2']);
    await user.click(buttons[0]!);
    const viewer = await screen.findByRole('dialog', { name: 'Photos of Film 3' });
    expect(within(viewer).getByText('Photo 1 of 2')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(within(viewer).getByText('Photo 2 of 2')).toBeInTheDocument();
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(within(viewer).getByText('Photo 1 of 2')).toBeInTheDocument();
    fireEvent(viewer, new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Photos of Film 3' })).toBeNull());
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('a single backdrop (the page background) shows no Photos section', async () => {
    renderApp('/cinema?item=xtvod%3A4', repo(catalogue, async () => ({ backdrop: 'https://img.example/only.jpg', backdrops: ['https://img.example/only.jpg'], synopsis: 'S.' })));
    const page = await screen.findByRole('article', { name: 'Film 4' });
    await within(page).findByText('S.');
    expect(within(page).queryByRole('region', { name: 'Photos' })).toBeNull();
  });

  it('"You might also like": real titles sharing a genre; one opens its page; Back returns to the card; See all opens the genre', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/cinema?item=xtvod%3A0', repo(catalogue));
    const page = await screen.findByRole('article', { name: 'Film 0' });
    const similar = await within(page).findByRole('region', { name: 'You might also like' });
    const titles = within(similar).getAllByRole('listitem').map((li) => li.getAttribute('data-id'));
    expect(titles).not.toContain('xtvod:0');
    expect(titles.every((id) => Number(id!.split(':')[1]) % 3 === 0)).toBe(true); // all Drama
    await user.click(within(similar).getByRole('button', { name: /^Film 9/ }));
    expect(await screen.findByRole('article', { name: 'Film 9' })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    const back = await screen.findByRole('article', { name: 'Film 0' });
    await waitFor(() => expect(document.activeElement).toBe(within(within(back).getByRole('region', { name: 'You might also like' })).getByRole('button', { name: /^Film 9/ })));
    await user.click(within(within(back).getByRole('region', { name: 'You might also like' })).getByRole('button', { name: 'See all' }));
    expect(within(await screen.findByRole('complementary', { name: 'Cinema categories' })).getByRole('button', { name: 'Drama' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('continuity with the player: Back from the player lands on Resume, with the progress saved meanwhile', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/cinema?item=xtvod%3A5', repo(catalogue));
    const page = await screen.findByRole('article', { name: 'Film 5' });
    await user.click(within(page).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/xtvod%3A5'));
    act(() => library.saveProgress('xtvod:5', 1200, 6000));
    await act(() => router.navigate(-1));
    const again = await screen.findByRole('article', { name: 'Film 5' });
    const resume = within(again).getByRole('button', { name: 'Resume 20:00' });
    await waitFor(() => expect(document.activeElement).toBe(resume));
    expect(within(again).getByRole('button', { name: 'Watch from the start' })).toBeInTheDocument();
    // Finished in the player: watched, "Watch again".
    act(() => library.saveProgress('xtvod:5', 5990, 6000));
    expect(within(again).getByRole('button', { name: 'Watch again' })).toBeInTheDocument();
    expect(again.querySelector('.movie-page__overline')).toHaveTextContent('Film · Watched');
  });

  it('Escape (keyboard Back) closes the page like the system Back', async () => {
    const { router } = renderApp('/cinema?item=xtvod%3A6', repo(catalogue));
    const page = await screen.findByRole('article', { name: 'Film 6' });
    fireEvent.keyDown(within(page).getByRole('button', { name: 'Play' }), { key: 'Escape' });
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(await screen.findByRole('region', { name: 'Movie collections' })).toBeInTheDocument();
  });
});
