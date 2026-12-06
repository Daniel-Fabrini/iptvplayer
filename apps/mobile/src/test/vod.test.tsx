import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Episode, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { PAGE_SIZE, resetVodViewMemory } from '../screens/VodLibrary';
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
  it('keeps the DOM bounded for 5 000 movies and reveals more on demand', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => movie(`m${i}`, `Movie ${i}`, { year: 1990 + (i % 30), genres: [`G${i % 7}`], poster: `https://img.example/${i}.jpg` }));
    const user = userEvent.setup();
    renderApp('/cinema', repoOf(many).repo);
    const grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE);
    expect(screen.getByText('5,000 titles')).toBeInTheDocument();
    expect(document.querySelectorAll('.nx-card').length).toBeLessThanOrEqual(PAGE_SIZE);
    await user.click(screen.getByRole('button', { name: `Show ${PAGE_SIZE} more` }));
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 2);
    // D-pad: focusing one of the last cards reveals the next page before "Show more" is reached.
    act(() => within(grid).getByRole('button', { name: /^Movie 90,/ }).focus());
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 3);
    act(() => within(grid).getByRole('button', { name: /^Movie 10,/ }).focus());
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 3);
  });

  it('provides an accessible TV category rail for All, Favourites and genres', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repoOf([
      movie('a', 'Zulu Night', { genres: ['Drama'] }),
      movie('b', 'Alpha Run', { genres: ['Action'] }),
    ]).repo);
    const rail = await screen.findByRole('complementary', { name: 'Cinema categories' });
    expect(within(rail).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(rail).getByRole('button', { name: 'Drama' }));
    expect(within(rail).getByRole('button', { name: 'Drama' })).toHaveAttribute('aria-pressed', 'true');
    expect(ids(await screen.findByRole('list', { name: 'Movies' }))).toEqual(['a']);
    await user.click(within(rail).getByRole('button', { name: 'Favourites' }));
    expect(within(rail).getByRole('button', { name: 'Favourites' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sorts, filters by genre and favourites, and searches with a debounce', async () => {
    const user = userEvent.setup();
    library.toggleFavoriteMedia('b');
    renderApp('/cinema', repoOf([
      movie('a', 'Zulu Night', { year: 2001, genres: ['Drama'] }),
      movie('b', 'Alpha Run', { year: 2020, genres: ['Action'] }),
      movie('c', 'Midway', { year: 2010, genres: ['Drama'] }),
    ]).repo);
    const grid = await screen.findByRole('list', { name: 'Movies' });
    expect(ids(grid)).toEqual(['a', 'b', 'c']);
    const sort = screen.getByRole('combobox', { name: 'Sort' });
    expect(within(sort).getAllByRole('option').map((o) => o.textContent)).toEqual(['Recently added', 'A–Z', 'Year', 'Rating']);
    expect(screen.queryByRole('combobox', { name: 'Year' })).toBeNull();
    // No star ratings in this catalogue → sorting by rating offers no rating dropdown.
    await user.selectOptions(sort, 'rating');
    expect(screen.queryByRole('combobox', { name: 'Rating' })).toBeNull();
    await user.selectOptions(sort, 'az');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b', 'c', 'a']);
    expect(JSON.parse(localStorage.getItem('nexus.vod.sort.v1')!)).toEqual({ movie: 'az' });
    // Year: newest first; a second dropdown keeps one year (years present, newest first, with counts).
    await user.selectOptions(sort, 'year');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b', 'c', 'a']);
    const years = screen.getByRole('combobox', { name: 'Year' });
    expect(within(years).getAllByRole('option').map((o) => o.textContent)).toEqual(['All years', '2020 (1)', '2010 (1)', '2001 (1)']);
    await user.selectOptions(years, '2010');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']);
    // Back to A–Z: the year dropdown goes away and its filter is cleared.
    await user.selectOptions(sort, 'az');
    expect(screen.queryByRole('combobox', { name: 'Year' })).toBeNull();
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b', 'c', 'a']);
    await user.selectOptions(sort, 'year');
    expect((screen.getByRole('combobox', { name: 'Year' }) as HTMLSelectElement).value).toBe('0');
    await user.selectOptions(sort, 'az');

    const genres = screen.getByRole('group', { name: 'Genres' });
    await user.click(within(genres).getByRole('button', { name: 'Drama' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c', 'a']);
    await user.click(within(genres).getByRole('button', { name: 'Favourites' }));
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['b']);
    await user.click(within(genres).getByRole('button', { name: 'All' }));

    // Search opens only from its button (no text field in the toolbar), and the field lives in a sheet.
    expect(screen.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search movies' }), 'midw');
    // Still the full list right after typing (debounced), then filtered.
    expect(within(screen.getByRole('list', { name: 'Movies' })).getAllByRole('listitem')).toHaveLength(3);
    await waitFor(() => expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']));
    await user.clear(screen.getByRole('searchbox', { name: 'Search movies' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search movies' }), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Show results' }));
    expect(screen.getByRole('button', { name: 'Search: “zzz”' })).toBeInTheDocument();
    expect(await screen.findByText('No titles found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(within(await screen.findByRole('list', { name: 'Movies' })).getAllByRole('listitem')).toHaveLength(3);
  });

  it('sorts by rating and filters by a rating band from the second dropdown', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repoOf([
      movie('c', 'C'), movie('b', 'B', { rating: '★ 7.2', year: 2010 }), movie('a', 'A', { rating: '★ 9.1', year: 2020 }),
    ]).repo);
    await screen.findByRole('list', { name: 'Movies' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'rating');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['a', 'b', 'c']);
    const list = screen.getByRole('combobox', { name: 'Rating' });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(
      ['All ratings', '★ 9 or more (1)', '★ 8 or more (1)', '★ 7 or more (2)', '★ 6 or more (2)', '★ 5 or more (2)', 'No rating (1)']);
    await user.selectOptions(list, '7');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['a', 'b']);
    await user.selectOptions(list, 'none');
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c']);
    expect(JSON.parse(localStorage.getItem('nexus.vod.sort.v1')!)).toEqual({ movie: 'rating' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'added');
    expect(screen.queryByRole('combobox', { name: 'Rating' })).toBeNull();
    expect(ids(screen.getByRole('list', { name: 'Movies' }))).toEqual(['c', 'b', 'a']);
  });

  it('returns focus to the card after the detail closes and restores filters, revealed cards and scroll after leaving', async () => {
    const many = Array.from({ length: 200 }, (_, i) => movie(`m${i}`, `Movie ${i}`));
    const user = userEvent.setup();
    const { router } = renderApp('/cinema', repoOf(many).repo);
    let grid = await screen.findByRole('list', { name: 'Movies' });
    await user.click(screen.getByRole('button', { name: `Show ${PAGE_SIZE} more` }));
    await user.click(within(grid).getByRole('button', { name: 'Movie 60' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Movie 60' })).getByRole('button', { name: 'Close' }));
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
    await act(() => router.navigate('/cinema')); // a tab switch is not a Back: top of the screen, filters kept
    grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(PAGE_SIZE * 2);
    expect(document.getElementById('main')!.scrollTop).toBe(0);
  });

  it('shows an empty favourites state', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repoOf([movie('a', 'A')]).repo);
    await user.click(within(await screen.findByRole('group', { name: 'Genres' })).getByRole('button', { name: 'Favourites' }));
    expect(screen.getByText('No favourites yet')).toBeInTheDocument();
  });

  it('shows metadata only when known, offers Resume/Restart, favourite and watched toggles', async () => {
    const user = userEvent.setup();
    library.saveProgress('known', 754, 6000);
    const { router } = renderApp('/cinema', repoOf([
      movie('bare', 'Bare Title'),
      movie('known', 'Known Title', { year: 2019, genres: ['Drama'], durationSec: 6000, synopsis: 'A synopsis.', rating: '★ 7.5', credits: 'Ann, Bob' }),
    ]).repo);
    const grid = await screen.findByRole('list', { name: 'Movies' });
    expect(within(grid).getByRole('button', { name: 'Bare Title' })).toBeInTheDocument();
    expect(within(grid).getByRole('progressbar', { name: 'Viewing progress' })).toBeInTheDocument();

    await user.click(within(grid).getByRole('button', { name: 'Bare Title' }));
    let sheet = await screen.findByRole('dialog', { name: 'Bare Title' });
    expect(sheet.textContent).not.toMatch(/undefined|NaN|\b0\b/);
    expect(within(sheet).getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(within(sheet).queryByRole('button', { name: 'Restart' })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));

    await user.click(within(grid).getByRole('button', { name: /^Known Title/ }));
    sheet = await screen.findByRole('dialog', { name: 'Known Title' });
    expect(sheet.querySelector('.vod-detail__facts')!.textContent).toBe('2019Drama1h 40m★ 7.5');
    expect(within(sheet).getByText('A synopsis.')).toBeInTheDocument();
    expect(within(sheet).getByText('Ann')).toBeInTheDocument(); expect(within(sheet).getByText('Bob')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Resume 12:34' })).toBeInTheDocument();

    const fav = within(sheet).getByRole('button', { name: 'Favourite' });
    expect(fav).toHaveAttribute('aria-pressed', 'false');
    await user.click(fav);
    expect(fav).toHaveAttribute('aria-pressed', 'true');
    expect(library.get().favoriteMedia).toEqual(['known']);

    await user.click(within(sheet).getByRole('button', { name: 'Mark as watched' }));
    expect(library.get().watched.known).toBeDefined();
    expect(library.get().progress.known).toBeUndefined();
    expect(within(sheet).getByRole('button', { name: 'Play' })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Mark as unwatched' }));
    expect(library.get().watched.known).toBeUndefined();

    library.saveProgress('known', 754, 6000);
    await user.click(await within(sheet).findByRole('button', { name: 'Restart' }));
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
    expect(await screen.findByRole('dialog', { name: 'Meridian House' })).toBeInTheDocument();
  });
});

describe('Series', () => {
  it('has its own tab and lists series', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home');
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Series' }));
    expect(router.state.location.pathname).toBe('/series');
    expect(await screen.findByRole('heading', { name: 'Series' })).toBeInTheDocument();
    expect(within(await screen.findByRole('list', { name: 'Series' })).getByRole('button', { name: /^Meridian House/ })).toBeInTheDocument();
  });

  it('marks episodes and seasons watched and continues with the next unwatched episode', async () => {
    const user = userEvent.setup();
    renderApp('/series?item=sr-meridian-house');
    const sheet = await screen.findByRole('dialog', { name: 'Meridian House' });
    expect(within(sheet).getByRole('button', { name: 'Play S1 E1' })).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: 'Mark episode 1 as watched' }));
    expect(library.get().watched['sr-meridian-house-s1e1']).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Continue S1 E2' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /^1\. Chapter 1, .*Watched$/ })).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: 'Mark season as watched' }));
    expect(Object.keys(library.get().watched)).toHaveLength(6);
    expect(within(sheet).getByRole('button', { name: 'Continue S2 E1' })).toBeInTheDocument();
    // "Continue" now points into season 2, but the view stays on the season the viewer was marking.
    expect(within(sheet).getByRole('tab', { name: 'Season 1' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(sheet).getByRole('button', { name: 'Mark season as unwatched' }));
    expect(Object.keys(library.get().watched)).toHaveLength(0);
  });

  it('resumes the in-progress episode and shows its progress bar', async () => {
    library.saveProgress('sr-meridian-house-s2e2', 600, 2700);
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=sr-meridian-house');
    const sheet = await screen.findByRole('dialog', { name: 'Meridian House' });
    // Opens on the season of the episode to resume.
    expect(within(sheet).getByRole('tab', { name: 'Season 2' })).toHaveAttribute('aria-selected', 'true');
    expect(within(sheet).getByRole('progressbar', { name: 'Viewing progress' })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Resume S2 E2 · 10:00' }));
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
    expect(await within(await screen.findByRole('dialog', { name: 'Show A' })).findByText('Loading episodes…')).toBeInTheDocument();

    await act(() => router.navigate('/series?item=xtseries%3AB'));
    const sheetB = await screen.findByRole('dialog', { name: 'Show B' });
    expect(await within(sheetB).findByText('Pilot')).toBeInTheDocument();
    await act(async () => releaseA());
    expect(within(sheetB).getAllByRole('listitem')).toHaveLength(1);
    expect(within(sheetB).queryByText('Return')).toBeNull();
    expect(within(sheetB).queryByRole('tablist', { name: 'Seasons' })).toBeNull();
    expect(loadEpisodes.mock.calls.map((c) => c[1])).toEqual(['xtseries:A', 'xtseries:B']);

    // Back to A: its own two seasons, season 2 chosen, then B again starts on its own season 1.
    const user = userEvent.setup();
    await act(() => router.navigate('/series?item=xtseries%3AA'));
    const sheetA = await screen.findByRole('dialog', { name: 'Show A' });
    await user.click(within(sheetA).getByRole('tab', { name: 'Season 2' }));
    expect(within(sheetA).getByText('Return')).toBeInTheDocument();
    await act(() => router.navigate('/series?item=xtseries%3AB'));
    const again = await screen.findByRole('dialog', { name: 'Show B' });
    expect(within(again).getAllByRole('listitem')).toHaveLength(1);
    expect(within(again).getByText('Pilot')).toBeInTheDocument();
  });
});

describe('VOD translations', () => {
  it('shows Movies, Series and their controls in European Portuguese, keeping provider titles', async () => {
    localeStore.set('pt-PT');
    renderApp('/series?item=sr-meridian-house');
    const sheet = await screen.findByRole('dialog', { name: 'Meridian House' });
    expect(within(sheet).getByRole('button', { name: 'Reproduzir T1 E1' })).toBeInTheDocument();
    expect(within(sheet).getByRole('tab', { name: 'Temporada 2' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Marcar temporada como vista' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Ordenar' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Principal' })).getByRole('link', { name: 'Séries' })).toBeInTheDocument();
  });

  it('uses Brazilian Portuguese wording', async () => {
    localeStore.set('pt-BR');
    renderApp('/cinema?item=mv-obsidian-coast');
    const sheet = await screen.findByRole('dialog', { name: 'Obsidian Coast' });
    expect(within(sheet).getByRole('button', { name: 'Marcar como assistido' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Favorito' })).toBeInTheDocument();
  });
});
