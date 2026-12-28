import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Episode, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { mediaLists } from '../state/mediaLists';
import { resetVodViewMemory } from '../screens/movies/moviesView';
import { PAGE_SIZE } from '../screens/vodModel';
import { resetSeriesMemory } from '../screens/MediaDetail';
import { localeStore } from '../i18n';

const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 0, genres: [], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'src1', ...extra });
const ep = (id: string, season: number, episode: number, title = `Episode ${episode}`): Episode =>
  ({ id, season, episode, title, durationSec: 2700, url: `https://cdn.example/${id}.mp4` });

function repoOf(initial: MediaItem[], loadEpisodes?: (sourceId: string, id: string) => Promise<Episode[]>) {
  let media = initial;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
  const repo: ContentRepository = {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: loadEpisodes ? ({ loadEpisodes, list: async () => [], subscribe } as unknown as SourceManager) : undefined,
    subscribe,
  };
  return { repo, set(next: MediaItem[]) { media = next; listeners.forEach((l) => l()); } };
}

const ids = (list: HTMLElement) => within(list).getAllByRole('listitem').map((li) => li.getAttribute('data-id'));

beforeEach(() => { resetVodViewMemory(); resetSeriesMemory(); });

describe('Movies (Cinema)', () => {
  /** The all-titles poster grid: "See all" of the "All movies" rail. */
  async function openAllGrid(user: ReturnType<typeof userEvent.setup>) {
    await user.click(within(await screen.findByRole('region', { name: 'All movies' })).getByRole('button', { name: 'See all' }));
    return screen.findByRole('list', { name: 'Movies' });
  }

  it('keeps the DOM bounded for 5 000 movies: bounded rails first, then a grid that reveals more on demand', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => movie(`m${i}`, `Movie ${i}`, { year: 1990 + (i % 30), genres: [`G${i % 7}`], poster: `https://img.example/${i}.jpg` }));
    const user = userEvent.setup();
    renderApp('/cinema', repoOf(many).repo);
    expect(await screen.findByRole('region', { name: 'All movies' })).toBeInTheDocument();
    // Every rail holds at most 20 posters (+ a "See all" tile), whatever the size of the catalogue.
    const rails = document.querySelectorAll('.movies-rail').length;
    expect(rails).toBeLessThanOrEqual(3 + 7);
    expect(document.querySelectorAll('.movies-rails .nx-card').length).toBeLessThanOrEqual(rails * 20);
    const grid = await openAllGrid(user);
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE);
    expect(screen.getAllByText('5,000 titles').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.movies-grid .nx-card').length).toBeLessThanOrEqual(PAGE_SIZE);
    await user.click(screen.getByRole('button', { name: `Show ${PAGE_SIZE} more` }));
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 2);
    // D-pad: focusing one of the last cards reveals the next page before "Show more" is reached.
    act(() => within(grid).getByRole('button', { name: /^Movie 90,/ }).focus());
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 3);
    act(() => within(grid).getByRole('button', { name: /^Movie 10,/ }).focus());
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 3);
  });

  it('opens on a hero and real rails only: favourites, lists, top rated, recent releases, all movies, genres', async () => {
    library.toggleFavoriteMedia('b');
    mediaLists.create('Weekend', 'c');
    mediaLists.create('Empty list');
    renderApp('/cinema', repoOf([
      movie('a', 'Zulu Night', { year: 2001, genres: ['Drama'], rating: '★ 6.1', poster: 'https://img/a.jpg' }),
      movie('b', 'Alpha Run', { year: 2020, genres: ['Action'], rating: '★ 8.4', poster: 'https://img/b.jpg' }),
      movie('c', 'Midway', { year: 2010, genres: ['Drama'], rating: '★ 7.0' }),
      movie('d', 'Delta', { year: 2015, genres: ['Drama'] }),
    ]).repo);
    expect(await screen.findByRole('heading', { name: 'Alpha Run', level: 1 })).toBeInTheDocument(); // artwork + best score first
    const rails = await screen.findByRole('region', { name: 'Movie collections' });
    await waitFor(() => expect(within(rails).getByRole('region', { name: 'Drama' })).toBeInTheDocument());
    const titles = [...rails.querySelectorAll('.movies-rail')].map((r) => r.getAttribute('aria-label'));
    expect(titles).toEqual(['Favourites', 'Weekend', 'Top rated', 'Recent releases', 'All movies', 'Drama']); // no empty list, no 1-title genre
    const top = within(within(rails).getByRole('region', { name: 'Top rated' })).getAllByRole('listitem').map((li) => li.getAttribute('data-id'));
    expect(top).toEqual(['b', 'c', 'a']); // real provider scores only
  });

  it('provides an accessible TV category column for All, Favourites, lists and genres beside the grid', async () => {
    const user = userEvent.setup();
    mediaLists.create('Weekend', 'b');
    renderApp('/cinema', repoOf([
      movie('a', 'Zulu Night', { genres: ['Drama'] }),
      movie('b', 'Alpha Run', { genres: ['Action'] }),
    ]).repo);
    await openAllGrid(user);
    const rail = await screen.findByRole('complementary', { name: 'Cinema categories' });
    expect(within(rail).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(rail).getByRole('button', { name: 'Drama' }));
    expect(within(rail).getByRole('button', { name: 'Drama' })).toHaveAttribute('aria-pressed', 'true');
    expect(ids(await screen.findByRole('list', { name: 'Movies' }))).toEqual(['a']);
    await user.click(within(rail).getByRole('button', { name: 'Weekend' }));
    expect(ids(await screen.findByRole('list', { name: 'Movies' }))).toEqual(['b']);
    await user.click(within(rail).getByRole('button', { name: 'Favourites' }));
    expect(within(rail).getByRole('button', { name: 'Favourites' })).toHaveAttribute('aria-pressed', 'true');
    // "All" again: back to the hero and the rails.
    await user.click(within(rail).getByRole('button', { name: 'All' }));
    expect(await screen.findByRole('region', { name: 'All movies' })).toBeInTheDocument();
  });

  it('sorts (persisted), filters by year, genre and favourites, and searches with a debounce', async () => {
    const user = userEvent.setup();
    library.toggleFavoriteMedia('b');
    renderApp('/cinema', repoOf([
      movie('a', 'Zulu Night', { year: 2001, genres: ['Drama'] }),
      movie('b', 'Alpha Run', { year: 2020, genres: ['Action'] }),
      movie('c', 'Midway', { year: 2010, genres: ['Drama'] }),
    ]).repo);
    await screen.findByRole('region', { name: 'All movies' });
    // Sort: a sheet with the four orders; choosing one from the rails shows every title in that order.
    await user.click(screen.getByRole('button', { name: 'Sort: Recently added' }));
    const sortSheet = await screen.findByRole('dialog', { name: 'Sort' });
    expect(within(sortSheet).getAllByRole('radio').map((o) => o.textContent)).toEqual(['Recently added', 'A–Z', 'Year', 'Rating']);
    await user.click(within(sortSheet).getByRole('radio', { name: 'A–Z' }));
    expect(ids(await screen.findByRole('list', { name: 'Movies' }))).toEqual(['b', 'c', 'a']);
    expect(JSON.parse(localStorage.getItem('nexus.vod.sort.v1')!)).toEqual({ movie: 'az' });
    await user.click(screen.getByRole('button', { name: 'Sort: A–Z' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sort' })).getByRole('radio', { name: 'Year' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b', 'c', 'a']);
    // Filters: the years present, newest first, with counts; a year keeps that year only and shows as a removable chip.
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });
    const years = within(filters).getByRole('radiogroup', { name: 'Year' });
    expect(within(years).getAllByRole('radio').map((o) => o.textContent)).toEqual(['All years', '20201', '20101', '20011']);
    expect(within(filters).queryByRole('radiogroup', { name: 'Rating' })).toBeNull(); // no star ratings in this catalogue
    await user.click(within(years).getByRole('radio', { name: /^2010/ }));
    await user.click(within(filters).getByRole('button', { name: 'Done' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']);
    expect(screen.getByRole('button', { name: 'Filters (1 active)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove filter: 2010' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Sort: Year' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sort' })).getByRole('radio', { name: 'A–Z' }));

    const genres = screen.getByRole('group', { name: 'Genres' });
    await user.click(within(genres).getByRole('button', { name: 'Drama' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c', 'a']);
    await user.click(within(genres).getByRole('button', { name: 'Favourites' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b']);
    await user.click(within(genres).getByRole('button', { name: 'All' }));
    expect(await screen.findByRole('region', { name: 'All movies' })).toBeInTheDocument();

    // Search opens only from its button (no text field in the toolbar), and the field lives in a sheet.
    expect(screen.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search movies' }), 'midw');
    await waitFor(() => expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']));
    await user.clear(screen.getByRole('searchbox', { name: 'Search movies' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search movies' }), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Show results' }));
    expect(screen.getByRole('button', { name: 'Search: “zzz”' })).toBeInTheDocument();
    expect(await screen.findByText('No titles found')).toBeInTheDocument();
    expect(screen.getByText('No movie matches these filters.')).toBeInTheDocument();
    await user.click(within(document.querySelector<HTMLElement>('.movies-empty')!).getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('region', { name: 'All movies' })).toBeInTheDocument();
  });

  it('filters by a rating band with real counts (scores only), together with the sort', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repoOf([
      movie('c', 'C'), movie('b', 'B', { rating: '★ 7.2', year: 2010 }), movie('a', 'A', { rating: '★ 9.1', year: 2020 }),
    ]).repo);
    await screen.findByRole('region', { name: 'All movies' });
    await user.click(screen.getByRole('button', { name: 'Sort: Recently added' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Sort' })).getByRole('radio', { name: 'Rating' }));
    expect(ids(await screen.findByRole('list', { name: 'Movies' }))).toEqual(['a', 'b', 'c']);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    const list = within(await screen.findByRole('dialog', { name: 'Filters' })).getByRole('radiogroup', { name: 'Rating' });
    expect(within(list).getAllByRole('radio').map((o) => o.textContent)).toEqual(
      ['All ratings', '★ 9 or more1', '★ 8 or more1', '★ 7 or more2', '★ 6 or more2', '★ 5 or more2', 'No rating1']);
    await user.click(within(list).getByRole('radio', { name: /^★ 7 or more/ }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['a', 'b']);
    await user.click(within(list).getByRole('radio', { name: /^No rating/ }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']);
    expect(JSON.parse(localStorage.getItem('nexus.vod.sort.v1')!)).toEqual({ movie: 'rating' });
  });

  it('returns focus to the card after the details page closes and restores filters, revealed cards and scroll after leaving', async () => {
    const many = Array.from({ length: 200 }, (_, i) => movie(`m${i}`, `Movie ${i}`));
    const user = userEvent.setup();
    const { router } = renderApp('/cinema', repoOf(many).repo);
    let grid = await openAllGrid(user);
    await user.click(screen.getByRole('button', { name: `Show ${PAGE_SIZE} more` }));
    await user.click(within(grid).getByRole('button', { name: 'Movie 60' }));
    const page = await screen.findByRole('article', { name: 'Movie 60' });
    expect(router.state.location.search).toBe('?item=m60');
    await user.click(within(page).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    grid = await screen.findByRole('list', { name: 'Movies' });
    await waitFor(() => expect(document.activeElement).toBe(within(grid).getByRole('button', { name: 'Movie 60' })));

    const main = document.getElementById('main')!;
    main.scrollTop = 1234;
    main.dispatchEvent(new Event('scroll'));
    await act(() => router.navigate('/home'));
    expect(document.getElementById('main')!.scrollTop).toBe(0); // a new screen starts at the top
    await act(() => router.navigate(-1)); // Back restores the position
    grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 2);
    expect(document.getElementById('main')!.scrollTop).toBe(1234);
    await act(() => router.navigate('/home'));
    await act(() => router.navigate('/cinema')); // a tab switch is not a Back: top of the screen, view kept
    grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 2);
    expect(document.getElementById('main')!.scrollTop).toBe(0);
  });

  it('empty states: favourites, an empty list (create from the categories), no results', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repoOf([movie('a', 'A', { genres: ['Drama'] })]).repo);
    await user.click(within(await screen.findByRole('group', { name: 'Genres' })).getByRole('button', { name: 'Favourites' }));
    expect(screen.getByText('No favourites yet')).toBeInTheDocument();
    await user.click(within(screen.getByRole('complementary', { name: 'Cinema categories' })).getByRole('button', { name: 'New list' }));
    const sheet = await screen.findByRole('dialog', { name: 'New list' });
    await user.click(within(sheet).getByRole('button', { name: 'Create list' }));
    expect(within(sheet).getByText('Enter a name.')).toBeInTheDocument();
    await user.type(within(sheet).getByRole('textbox', { name: 'New list name' }), 'Sunday');
    await user.click(within(sheet).getByRole('button', { name: 'Create list' }));
    expect(await screen.findByText('This list is empty')).toBeInTheDocument();
    expect(mediaLists.get().lists.map((l) => l.name)).toEqual(['Sunday']);
    expect(within(screen.getByRole('complementary', { name: 'Cinema categories' })).getByRole('button', { name: 'Sunday' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the details page shows only known metadata and offers Resume / Watch from the start, favourite, lists and watched toggles', async () => {
    const user = userEvent.setup();
    library.saveProgress('known', 754, 6000);
    mediaLists.create('Weekend');
    const { router } = renderApp('/cinema', repoOf([
      movie('bare', 'Bare Title'),
      movie('known', 'Known Title', { year: 2019, genres: ['Drama'], durationSec: 6000, synopsis: 'A synopsis.', rating: '★ 7.5', credits: 'Ann, Bob' }),
    ]).repo);
    const all = await screen.findByRole('region', { name: 'All movies' });
    expect(within(all).getByRole('button', { name: 'Bare Title' })).toBeInTheDocument();

    await user.click(within(all).getByRole('button', { name: 'Bare Title' }));
    let page = await screen.findByRole('article', { name: 'Bare Title' });
    expect(page.textContent).not.toMatch(/undefined|NaN|\b0\b/);
    expect(within(page).getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(document.activeElement).toBe(within(page).getByRole('button', { name: 'Play' }));
    expect(within(page).queryByRole('button', { name: 'Watch from the start' })).toBeNull();
    expect(within(page).queryByRole('button', { name: 'Trailer' })).toBeNull();
    expect(within(page).getByText('The provider did not send a synopsis for this title.')).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));

    await user.click(within(await screen.findByRole('region', { name: 'All movies' })).getByRole('button', { name: /^Known Title/ }));
    page = await screen.findByRole('article', { name: 'Known Title' });
    expect([...page.querySelectorAll('.movie-page__meta > span')].map((x) => x.textContent)).toEqual(['Drama', '2019', '1h 40m', '★ 7.5']);
    expect(within(page).getByText('A synopsis.')).toBeInTheDocument();
    expect(within(page).getByText('Ann')).toBeInTheDocument(); expect(within(page).getByText('Bob')).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Resume 12:34' })).toBeInTheDocument();
    expect(within(page).getByText('1h 27m left')).toBeInTheDocument();

    const fav = within(page).getByRole('button', { name: 'Favourite' });
    expect(fav).toHaveAttribute('aria-pressed', 'false');
    await user.click(fav);
    expect(fav).toHaveAttribute('aria-pressed', 'true');
    expect(library.get().favoriteMedia).toEqual(['known']);

    // Add to list: tick an existing list, create another one with it.
    await user.click(within(page).getByRole('button', { name: 'Add to list' }));
    const lists = await screen.findByRole('dialog', { name: 'Add to list' });
    await user.click(within(lists).getByRole('checkbox', { name: /Weekend/ }));
    await user.type(within(lists).getByRole('textbox', { name: 'New list name' }), 'Dramas');
    await user.click(within(lists).getByRole('button', { name: 'Create and add' }));
    expect(mediaLists.get().lists.map((l) => [l.name, l.items])).toEqual([['Weekend', ['known']], ['Dramas', ['known']]]);
    await user.click(within(lists).getByRole('button', { name: 'Done' }));
    expect(within(page).getByRole('button', { name: 'Add to list' })).toHaveTextContent('In your lists');

    await user.click(within(page).getByRole('button', { name: 'Mark as watched' }));
    expect(library.get().watched.known).toBeDefined();
    expect(library.get().progress.known).toBeUndefined();
    expect(within(page).getByRole('button', { name: 'Watch again' })).toBeInTheDocument(); // finished: watch again
    await user.click(within(page).getByRole('button', { name: 'Mark as unwatched' }));
    expect(library.get().watched.known).toBeUndefined();

    library.saveProgress('known', 754, 6000);
    await user.click(await within(page).findByRole('button', { name: 'Watch from the start' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/known'));
    expect(library.get().progress.known).toBeUndefined();
  });

  it('shows an error state with retry', async () => {
    const repo: ContentRepository = { channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => { throw new Error('Provider offline'); } };
    renderApp('/cinema', repo);
    expect(await screen.findByText("Couldn't load the library")).toBeInTheDocument();
    expect(screen.getByText('Provider offline')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('forwards old Cinema series links to the Series tab', async () => {
    const { router } = renderApp('/cinema?tab=series&item=sr-meridian-house');
    await waitFor(() => expect(router.state.location.pathname).toBe('/series'));
    expect(router.state.location.search).toBe('?item=sr-meridian-house');
    expect(await screen.findByRole('article', { name: 'Meridian House' })).toBeInTheDocument();
  });
});

describe('Series', () => {
  it('has its own tab and lists series', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home');
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Series' }));
    expect(router.state.location.pathname).toBe('/series');
    expect(await screen.findByRole('heading', { name: 'Series' })).toBeInTheDocument();
    expect(within(await screen.findByRole('region', { name: 'All series' })).getByRole('button', { name: /^Meridian House/ })).toBeInTheDocument();
  });

  it('marks episodes and seasons watched and continues with the next unwatched episode', async () => {
    const user = userEvent.setup();
    renderApp('/series?item=sr-meridian-house');
    const page = await screen.findByRole('article', { name: 'Meridian House' });
    expect(within(page).getByRole('button', { name: 'Play · S1 E1' })).toBeInTheDocument();

    await user.click(within(page).getByRole('button', { name: 'Mark S1 E1 as watched' }));
    expect(library.get().watched['sr-meridian-house-s1e1']).toBeDefined();
    expect(within(page).getByRole('button', { name: 'Continue · S1 E2' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: /^S1 E1 · Chapter 1, .*Watched$/ })).toBeInTheDocument();

    await user.click(within(page).getByRole('button', { name: 'Mark season as watched' }));
    expect(Object.keys(library.get().watched)).toHaveLength(6);
    expect(within(page).getByRole('button', { name: 'Continue · S2 E1' })).toBeInTheDocument();
    // "Continue" now points into season 2, but the view stays on the season the viewer was marking.
    expect(within(page).getByRole('tab', { name: /^Season 1,/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(page).getByRole('button', { name: 'Mark season as unwatched' }));
    expect(Object.keys(library.get().watched)).toHaveLength(0);
  });

  it('resumes the in-progress episode and shows its progress bar', async () => {
    library.saveProgress('sr-meridian-house-s2e2', 600, 2700);
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=sr-meridian-house');
    const page = await screen.findByRole('article', { name: 'Meridian House' });
    // Opens on the season of the episode to resume.
    expect(within(page).getByRole('tab', { name: /^Season 2,/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(page).getAllByRole('progressbar', { name: 'Viewing progress' }).length).toBeGreaterThan(0);
    expect(within(page).getByText('Continue S2 E2 · 35m left')).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: 'Continue · S2 E2' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/sr-meridian-house-s2e2'));
  });

  it('never mixes the seasons or episodes of two series, even when a slow load finishes late', async () => {
    let releaseA!: () => void;
    const aEpisodes = [ep('xtep:a1', 1, 1, 'Pilot'), ep('xtep:a2', 2, 1, 'Return')];
    const bEpisodes = [ep('xtep:b1', 1, 1, 'Pilot')];
    const base = [
      movie('xtseries:A', 'Show A', { kind: 'series', url: undefined }),
      movie('xtseries:B', 'Show B', { kind: 'series', url: undefined }),
    ];
    const loadEpisodes = vi.fn((_: string, id: string) => (id === 'xtseries:A'
      ? new Promise<Episode[]>((resolve) => { releaseA = () => { data.set(current = current.map((m) => (m.id === id ? { ...m, episodes: aEpisodes } : m))); resolve(aEpisodes); }; })
      : Promise.resolve().then(() => { data.set(current = current.map((m) => (m.id === id ? { ...m, episodes: bEpisodes } : m))); return bEpisodes; })));
    let current = base;
    const data = repoOf(base, loadEpisodes);
    const { router } = renderApp('/series?item=xtseries%3AA', data.repo);
    expect(await within(await screen.findByRole('article', { name: 'Show A' })).findByText('Loading episodes…')).toBeInTheDocument();

    await act(() => router.navigate('/series?item=xtseries%3AB'));
    const pageB = await screen.findByRole('article', { name: 'Show B' });
    expect((await within(pageB).findAllByText(/Pilot/)).length).toBeGreaterThan(0);
    await act(async () => releaseA());
    expect(within(within(pageB).getByRole('list', { name: 'Season 1' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(pageB).queryByText(/Return/)).toBeNull();
    expect(within(pageB).queryByRole('tablist', { name: 'Seasons' })).toBeNull();
    expect(loadEpisodes.mock.calls.map((c) => c[1])).toEqual(['xtseries:A', 'xtseries:B']);

    // Back to A: its own two seasons, season 2 chosen, then B again starts on its own season 1.
    const user = userEvent.setup();
    await act(() => router.navigate('/series?item=xtseries%3AA'));
    const pageA = await screen.findByRole('article', { name: 'Show A' });
    await user.click(within(pageA).getByRole('tab', { name: /^Season 2,/ }));
    expect(within(pageA).getByText(/Return/)).toBeInTheDocument();
    await act(() => router.navigate('/series?item=xtseries%3AB'));
    const again = await screen.findByRole('article', { name: 'Show B' });
    expect(within(within(again).getByRole('list', { name: 'Season 1' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(again).getAllByText(/Pilot/).length).toBeGreaterThan(0);
  });
});

describe('VOD translations', () => {
  it('shows Movies, Series and their controls in European Portuguese, keeping provider titles', async () => {
    localeStore.set('pt-PT');
    renderApp('/series?item=sr-meridian-house');
    const page = await screen.findByRole('article', { name: 'Meridian House' });
    expect(within(page).getByRole('button', { name: 'Reproduzir · T1 E1' })).toBeInTheDocument();
    expect(within(page).getByText('Começar T1 E1 · Chapter 1')).toBeInTheDocument();
    expect(within(page).getByRole('tab', { name: /^Temporada 2,/ })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Marcar temporada como vista' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Marcar como vista' })).toBeInTheDocument();
    expect(within(page).getByRole('heading', { name: 'Episódios' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Principal' })).getByRole('link', { name: 'Séries' })).toBeInTheDocument();
  });

  it('uses Brazilian Portuguese wording', async () => {
    localeStore.set('pt-BR');
    renderApp('/cinema?item=mv-obsidian-coast');
    const page = await screen.findByRole('article', { name: 'Obsidian Coast' });
    expect(within(page).getByRole('button', { name: 'Marcar como assistido' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Favorito' })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Adicionar à lista' })).toBeInTheDocument();
    expect(within(page).getByText('Sinopse')).toBeInTheDocument();
  });
});
