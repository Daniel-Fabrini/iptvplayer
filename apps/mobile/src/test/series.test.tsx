import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Episode, type MediaDetails, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { mediaLists } from '../state/mediaLists';
import { resetVodViewMemory } from '../screens/movies/moviesView';
import { resetSeriesMemory } from '../screens/MediaDetail';

/** Series (Module 4): the catalogue, the details page with its seasons and episodes, per-episode actions, Home. */

const own = () => ({ id: 'src1', name: 'Minha lista', type: 'xtream', enabled: true, status: 'ok', createdAt: 1 }) as unknown as SourceRecord;
const ep = (id: string, season: number, episode: number, title = `Part ${id}`, extra: Partial<Episode> = {}): Episode =>
  ({ id, season, episode, title, durationSec: 2400, url: `https://cdn.example/${id}.mp4`, ...extra });
const show = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'series', title, year: 2020, genres: ['Drama'], synopsis: 'Uma série.', sourceId: 'src1', poster: `https://img.example/${id}.jpg`, ...extra });

/** A source whose catalogue can change (episodes arriving, as the source manager does). */
function repoOf(initial: MediaItem[], opts: { details?: (s: string, id: string) => Promise<MediaDetails>; loadEpisodes?: (s: string, id: string) => Promise<Episode[]> } = {}) {
  let media = initial;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
  const set = (next: MediaItem[]) => { media = next; listeners.forEach((l) => l()); };
  const loadEpisodes = opts.loadEpisodes ?? (async (_s: string, id: string) => media.find((m) => m.id === id)?.episodes ?? []);
  const repo: ContentRepository = {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: {
      list: async () => [own()], subscribe, subscribeProgress: () => () => {}, isSyncing: () => false,
      mediaDetails: opts.details ?? (async () => ({})), loadEpisodes,
    } as unknown as SourceManager,
    subscribe,
  };
  return { repo, set, get: () => media };
}

const meridian = show('xtseries:1', 'Meridian', {
  genres: ['Drama'], year: 2019, rating: '★ 8.4',
  episodes: [ep('m11', 1, 1, 'Pilot'), ep('m12', 1, 2, 'Episode 2'), ep('m13', 1, 3, 'Harbour'), ep('m21', 2, 1, 'Return'), ep('m22', 2, 2, 'Low Tide'), ep('m23', 2, 3, 'Ferry')],
});
const catalogue: MediaItem[] = [
  meridian,
  ...Array.from({ length: 8 }, (_, i) => show(`xtseries:${10 + i}`, `Show ${i}`, { genres: [['Drama', 'Crime'][i % 2]!], year: 2010 + i, rating: `★ ${5 + (i % 4)}` })),
  { id: 'xtvod:1', kind: 'movie', title: 'A Film', year: 2020, genres: ['Drama'], synopsis: '', url: 'https://cdn.example/f.mp4', sourceId: 'src1' },
];

beforeEach(() => { resetVodViewMemory(); resetSeriesMemory(); });

describe('Series catalogue', () => {
  it('real rails only: Continue watching per series with S·E and time left, All series, Top rated; never movies', async () => {
    library.saveProgress('m22', 1200, 2400);
    const user = userEvent.setup();
    const { router } = renderApp('/series', repoOf(catalogue).repo);
    const rails = await screen.findByRole('region', { name: 'Series collections' });
    const continuing = within(rails).getByRole('region', { name: 'Continue watching' });
    const card = within(continuing).getByRole('button', { name: /^Meridian, S2 E2 · 20m left/ });
    expect(within(continuing).getAllByRole('progressbar', { name: 'Viewing progress' })).toHaveLength(1);
    expect(within(rails).getByRole('region', { name: 'All series' })).toBeInTheDocument();
    expect(within(rails).getByRole('region', { name: 'Top rated' })).toBeInTheDocument();
    expect(within(rails).queryByText('A Film')).toBeNull();
    // OK resumes the episode in the player.
    await user.click(card);
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/m22'));
  });

  it('the hero plays a series whose episodes are not known yet: they are loaded first, then the first episode plays', async () => {
    const bare = show('xtseries:99', 'Fresh Show', { rating: '★ 9.9', year: 2024 });
    const eps = [ep('f11', 1, 1, 'Opening'), ep('f12', 1, 2)];
    const data = repoOf([bare], {
      loadEpisodes: async (_s, id) => { data.set(data.get().map((m) => (m.id === id ? { ...m, episodes: eps } : m))); return eps; },
    });
    const user = userEvent.setup();
    const { router } = renderApp('/series', data.repo);
    const hero = await screen.findByRole('region', { name: 'Featured titles' });
    await user.click(within(hero).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/f11'));
  });

  it('a series whose episodes are all watched shows the tick on its card; the grid keeps the Series label and the category column', async () => {
    library.markWatched(meridian.episodes!.map((e) => e.id), true);
    const user = userEvent.setup();
    renderApp('/series', repoOf(catalogue).repo);
    await user.click(within(await screen.findByRole('region', { name: 'All series' })).getByRole('button', { name: 'See all' }));
    const grid = await screen.findByRole('list', { name: 'Series' });
    expect(grid).toHaveAttribute('data-nav-zone', 'grid');
    expect(within(grid).getByRole('button', { name: /^Meridian, 2019 · Drama, (Rating [0-9.]+, )?Watched$/ })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Series categories' })).toBeInTheDocument();
  });

  it('lists hold series too: "Add to list" on the page creates a list; its rail appears in the catalogue', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    await user.click(within(page).getByRole('button', { name: 'Add to list' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add to list' });
    await user.type(within(sheet).getByRole('textbox', { name: 'New list name' }), 'Ao fim de semana');
    await user.click(within(sheet).getByRole('button', { name: 'Create and add' }));
    expect(mediaLists.get().lists.map((l) => [l.name, l.items])).toEqual([['Ao fim de semana', ['xtseries:1']]]);
    await user.click(within(sheet).getByRole('button', { name: 'Done' }));
    await act(() => router.navigate('/series'));
    const rail = await screen.findByRole('region', { name: 'Ao fim de semana' });
    expect(within(rail).getByRole('button', { name: /^Meridian/ })).toBeInTheDocument();
  });
});

describe('Series details page', () => {
  it('top: certificate, genres · year · seasons · ★, where the viewer is, Continue / from the start / trailer / mark the series', async () => {
    library.markWatched(['m11', 'm12', 'm13', 'm21'], true);
    library.saveProgress('m22', 900, 2400);
    const details = async () => ({ certification: '16+', trailer: 'aqz-KE-bpKQ', backdrop: 'https://img.example/b0.jpg', backdrops: ['https://img.example/b0.jpg', 'https://img.example/b1.jpg'] });
    renderApp('/series?item=xtseries%3A1', repoOf(catalogue, { details }).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    await within(page).findByRole('button', { name: 'Trailer' });
    expect([...page.querySelector('.movie-page__meta')!.children].map((x) => x.textContent)).toEqual(['16+', 'Drama', '2019', '2 seasons', '★ 8.4']);
    expect(within(page).getByText('Continue S2 E2 · 25m left')).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: 'Continue · S2 E2' })).toHaveAttribute('data-nav-primary');
    expect(within(page).getByRole('button', { name: 'Watch from the start, S1 E1' })).toBeInTheDocument();
    // Photos: the extra backdrop only, never the page's own background.
    expect(within(within(page).getByRole('region', { name: 'Photos' })).getAllByRole('button')).toHaveLength(1);
    // The season shown is the one "Continue" plays.
    expect(within(page).getByRole('tab', { name: 'Season 2, 3 episodes' })).toHaveAttribute('aria-selected', 'true');
    expect(within(page).getByRole('button', { name: /^S2 E2 · Low Tide, 40m, 25m left, Up next$/ })).toBeInTheDocument();
  });

  it('"Watch from the start" plays S1 E1 from its beginning; "Mark as watched" marks every episode', async () => {
    library.saveProgress('m11', 900, 2400);
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    await user.click(within(page).getByRole('button', { name: 'Mark as watched' }));
    expect(Object.keys(library.get().watched).sort()).toEqual(['m11', 'm12', 'm13', 'm21', 'm22', 'm23']);
    expect(page.querySelector('.movie-page__overline')).toHaveTextContent('Series · Watched');
    expect(within(page).getByRole('button', { name: 'Watch again · S1 E1' })).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: 'Mark as unwatched' }));
    expect(library.get().watched).toEqual({});
    library.saveProgress('m12', 600, 2400);
    await user.click(await within(page).findByRole('button', { name: 'Watch from the start, S1 E1' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/m11'));
  });

  it('episode titles: the provider\'s own, or "Episode N" when it sent only a generic one; rows are D-pad rows with a tick', async () => {
    renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    const list = within(page).getByRole('list', { name: 'Season 1' });
    expect(list).toHaveAttribute('data-nav-zone', 'grid');
    expect([...list.querySelectorAll('.series-ep__title')].map((x) => x.textContent)).toEqual(['E1 · Pilot', 'Episode 2', 'E3 · Harbour']);
    expect(within(list).getAllByRole('button', { name: /^Mark S1 E\d as watched$/ })).toHaveLength(3);
    // The seasons are a rail entered on the season shown.
    const tabs = within(page).getByRole('tablist', { name: 'Seasons' });
    expect(tabs).toHaveAttribute('data-nav-zone', 'rail');
    expect(tabs).toHaveAttribute('data-nav-entry');
    expect(within(tabs).getByRole('tab', { name: /^Season 1,/ })).toHaveAttribute('data-nav-entry-target');
    expect(within(tabs).getByRole('tab', { name: /^Season 2,/ })).not.toHaveAttribute('data-nav-entry-target');
  });

  it('moving onto a season (remote focus) shows it', async () => {
    renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    act(() => within(page).getByRole('tab', { name: /^Season 2,/ }).focus());
    expect(within(page).getByRole('tab', { name: /^Season 2,/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(page).getByRole('list', { name: 'Season 2' })).toBeInTheDocument();
  });

  it('per-episode options (Menu key / hold OK): play, mark watched, mark the earlier ones, mark the season; Back returns to the row', async () => {
    const user = userEvent.setup();
    renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    const row = within(page).getByRole('button', { name: /^S1 E3 · Harbour/ });
    act(() => row.focus());
    fireEvent.keyDown(row, { key: 'ContextMenu' });
    const sheet = await screen.findByRole('dialog', { name: 'S1 E3 · Harbour' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Play', 'Mark as watched', 'Mark earlier episodes as watched', 'Mark season as watched']);
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Play' }));
    await user.click(within(sheet).getByRole('button', { name: 'Mark earlier episodes as watched' }));
    expect(Object.keys(library.get().watched).sort()).toEqual(['m11', 'm12']);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'S1 E3 · Harbour' })).toBeNull());
    expect(document.activeElement).toBe(row);
    // The tick beside the row toggles it directly.
    await user.click(within(page).getByRole('button', { name: 'Mark S1 E3 as watched' }));
    expect(library.get().watched.m13).toBeDefined();
    expect(within(page).getByRole('button', { name: 'Mark S1 E3 as unwatched' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Back from the player lands on the episode just played, also when the player moved on to the next one by itself', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    await user.click(within(page).getByRole('button', { name: /^S1 E3 · Harbour/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/m13'));
    // The player finished E3 and went on to S2 E1 (its "next episode"), which was left half-way.
    act(() => { library.saveProgress('m13', 2390, 2400); });
    await new Promise((r) => setTimeout(r, 5));
    act(() => { library.saveProgress('m21', 1200, 2400); });
    await act(() => router.navigate(-1));
    const again = await screen.findByRole('article', { name: 'Meridian' });
    expect(within(again).getByRole('tab', { name: /^Season 2,/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(document.activeElement).toBe(within(again).getByRole('button', { name: /^S2 E1 · Return/ })));
  });

  it('Back after Continue lands on Continue', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=xtseries%3A1', repoOf(catalogue).repo);
    const page = await screen.findByRole('article', { name: 'Meridian' });
    await user.click(within(page).getByRole('button', { name: 'Play · S1 E1' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/m11'));
    act(() => { library.saveProgress('m11', 600, 2400); });
    await act(() => router.navigate(-1));
    const again = await screen.findByRole('article', { name: 'Meridian' });
    await waitFor(() => expect(document.activeElement).toBe(within(again).getByRole('button', { name: 'Continue · S1 E1' })));
  });

  it('a failure of the provider shows one notice with Try again (details and episodes come from the same request)', async () => {
    const fail = async () => { throw new TypeError('Failed to fetch'); };
    renderApp('/series?item=xtseries%3A50', repoOf([show('xtseries:50', 'Offline Show')], { details: fail, loadEpisodes: fail }).repo);
    const page = await screen.findByRole('article', { name: 'Offline Show' });
    expect(await within(page).findByText("Couldn't load the episodes from the provider.")).toBeInTheDocument();
    await waitFor(() => expect(within(page).getAllByRole('alert')).toHaveLength(1));
    expect(within(page).getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
  });
});

describe('Home → series details', () => {
  it('a series card and the hero\'s Details open the series page; Back returns focus to what opened it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/home', repoOf(catalogue).repo);
    const featured = await screen.findByRole('list', { name: 'Featured series' });
    const card = within(featured).getAllByRole('button')[1]!;
    const name = card.getAttribute('aria-label')!.split(',')[0]!;
    await user.click(card);
    await waitFor(() => expect(router.state.location.pathname).toBe('/series'));
    expect(router.state.location.search).toMatch(/^\?item=xtseries/);
    expect(await screen.findByRole('article', { name })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('list', { name: 'Featured series' })).getAllByRole('button')[1]));
  });

  it('an old /home?item= link to a series goes to its page', async () => {
    const { router } = renderApp('/home?item=xtseries%3A1', repoOf(catalogue).repo);
    await waitFor(() => expect(router.state.location.pathname).toBe('/series'));
    expect(await screen.findByRole('article', { name: 'Meridian' })).toBeInTheDocument();
  });
});
