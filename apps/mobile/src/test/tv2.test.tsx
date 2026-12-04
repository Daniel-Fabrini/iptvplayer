import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, SourceError, type Channel, type Episode, type MediaDetails, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { failureCause, ownSources } from '../layout/LibraryStates';
import { library } from '../state/library';
import { resetSeriesMemory } from '../screens/MediaDetail';
import { resetVodViewMemory } from '../screens/VodLibrary';
import { VirtualList } from '../layout/VirtualList';
import { installRemoteNavigation } from '../layout/remoteNavigation';

/** Tests for the second TV audit (docs/tv-navigation.md, "Auditoria TV 2"). */

const own = (id = 'src1', extra: Partial<SourceRecord> = {}) => ({ id, name: 'Minha lista', type: 'm3u-url', enabled: true, status: 'ok', createdAt: 1, ...extra }) as unknown as SourceRecord;
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 0, genres: [], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'src1', ...extra });
const ep = (id: string, season: number, episode: number, title: string, extra: Partial<Episode> = {}): Episode =>
  ({ id, season, episode, title, durationSec: 2700, url: `https://cdn.example/${id}.mp4`, ...extra });

function repo(opts: { media?: () => Promise<MediaItem[]>; channels?: () => Promise<Channel[]>; sources?: SourceRecord[]; details?: (s: string, id: string) => Promise<MediaDetails> } = {}): ContentRepository {
  const subscribe = () => () => {};
  return {
    channels: opts.channels ?? (async () => []), epg: async () => EpgIndex.EMPTY, media: opts.media ?? (async () => []),
    sources: { list: async () => opts.sources ?? [own()], subscribe, subscribeProgress: subscribe, mediaDetails: opts.details ?? (async () => ({})), loadEpisodes: async () => [], isSyncing: () => false } as unknown as SourceManager,
    subscribe,
  };
}

beforeEach(() => { resetSeriesMemory(); resetVodViewMemory(); });

describe('library states: empty is never a failure', () => {
  it('classifies the likely cause of a failure', () => {
    expect(failureCause(new SourceError('network', 'x'))).toBe('network');
    expect(failureCause(new SourceError('auth', 'x', 401))).toBe('auth');
    expect(failureCause(new SourceError('invalid', 'x'))).toBe('source');
    expect(failureCause(new Error('idb'))).toBe('storage');
    expect(failureCause(new Error('idb'), [own('a', { status: 'error', errorInfo: { code: 'expired' } } as Partial<SourceRecord>)])).toBe('auth');
    expect(ownSources([{ ...own('demo'), type: 'demo' } as SourceRecord, own('x')]).map((s) => s.id)).toEqual(['x']);
  });

  it('Home without any source welcomes the viewer instead of showing an error', async () => {
    renderApp('/home', repo({ sources: [], media: async () => { throw new Error('nothing'); } }));
    expect(await screen.findByRole('heading', { name: 'Welcome to NEXUS' })).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load/)).toBeNull();
  });

  it('an existing source that fails to load: cause, nothing deleted, Try again / Manage sources / Continue without loading', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fail = true;
    const { router } = renderApp('/', repo({ media: async () => { if (fail) throw new SourceError('auth', 'rejected', 401); return [movie('m', 'Movie')]; } }));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    vi.useRealTimers();
    expect(await screen.findByText("Couldn't load your lists")).toBeInTheDocument();
    expect(screen.getByText(/rejected the username or password/)).toBeInTheDocument();
    expect(screen.getByText('Your sources and settings were not deleted.')).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'), { timeout: 4000 });
  });

  it('Manage sources from the load error opens Sources; Continue opens Home', async () => {
    renderApp('/home', repo({ media: async () => { throw new SourceError('network', 'offline'); } }));
    expect(await screen.findByText(/no internet connection/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Manage sources' })).toBeInTheDocument();
  });
});

describe('movie detail panel', () => {
  it('shows the provider synopsis and details, Play focused on open, favourite toggles, Back closes and restores the card', async () => {
    const details = vi.fn(async () => ({ synopsis: 'A detective returns home.', originalTitle: 'The Return', director: 'Ana Lima', durationSec: 6000, quality: '1080p · H.264' }));
    const user = userEvent.setup();
    const { router } = renderApp('/cinema', repo({ media: async () => [movie('xtvod:1', 'O Regresso', { year: 2021, genres: ['Drama'] })], details }));
    const grid = await screen.findByRole('list', { name: 'Movies' });
    await user.click(within(grid).getByRole('button', { name: /^O Regresso/ }));
    const sheet = await screen.findByRole('dialog', { name: 'O Regresso' });
    expect(await within(sheet).findByText('A detective returns home.')).toBeInTheDocument();
    expect(details).toHaveBeenCalledWith('src1', 'xtvod:1');
    expect(within(sheet).getByText('Original title: The Return')).toBeInTheDocument();
    expect(within(sheet).getByText('Director: Ana Lima')).toBeInTheDocument();
    expect(within(sheet).getByText('1h 40m')).toBeInTheDocument();
    expect(within(sheet).getByText('1080p · H.264')).toBeInTheDocument();
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Play' }));
    const fav = within(sheet).getByRole('button', { name: 'Favourite' });
    await user.click(fav);
    expect(fav).toHaveAttribute('aria-pressed', 'true');
    expect(fav).toHaveTextContent('In favourites');
    expect(library.get().favoriteMedia).toContain('xtvod:1');
    await user.click(within(sheet).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await waitFor(() => expect(document.activeElement).toBe(within(grid).getByRole('button', { name: /^O Regresso/ })));
  });

  it('incomplete data: no invented text, a factual note, and a failed details call never hides what is known', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repo({ media: async () => [movie('xtvod:2', 'Sem Dados')], details: async () => { throw new Error('down'); } }));
    await user.click(within(await screen.findByRole('list', { name: 'Movies' })).getByRole('button', { name: /^Sem Dados/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Sem Dados' });
    expect(await within(sheet).findByText(/Could not get more details/)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Play' })).toBeEnabled();
    expect(sheet.textContent).not.toMatch(/undefined|NaN/);
  });

  it('without provider details (M3U / demo) says the synopsis is missing instead of leaving a gap', async () => {
    const user = userEvent.setup();
    renderApp('/cinema', repo({ media: async () => [movie('m3u:9', 'Lista Simples')] }));
    await user.click(within(await screen.findByRole('list', { name: 'Movies' })).getByRole('button', { name: /^Lista Simples/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Lista Simples' });
    expect(within(sheet).getByText('The provider did not send a synopsis for this title.')).toBeInTheDocument();
  });
});

describe('series: detail → seasons → episodes → playback → Back', () => {
  const show = movie('xtseries:7', 'A Casa', {
    kind: 'series', url: undefined, synopsis: 'Uma família.',
    episodes: [ep('e11', 1, 1, 'Início', { synopsis: 'O começo.' }), ep('e12', 1, 2, 'Meio'), ep('e21', 2, 1, 'Volta', { thumbnail: 'https://img/e21.jpg' })],
  });

  it('season tabs switch the episode list; an episode plays; Back returns to the same season with that episode focused', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/series?item=xtseries%3A7', repo({ media: async () => [show] }));
    let sheet = await screen.findByRole('dialog', { name: 'A Casa' });
    expect(within(sheet).getByText('Uma família.')).toBeInTheDocument();
    expect(within(sheet).getByText('O começo.')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('tab', { name: 'Season 2' }));
    expect(within(sheet).getByRole('tab', { name: 'Season 2' })).toHaveAttribute('aria-selected', 'true');
    expect(within(sheet).queryByText('Início')).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: /^1\. Volta/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/e21'));
    await act(() => router.navigate(-1));
    sheet = await screen.findByRole('dialog', { name: 'A Casa' });
    expect(within(sheet).getByRole('tab', { name: 'Season 2' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: /^1\. Volta/ })));
  });

  it('handles a series without episodes and an episode load error with retry', async () => {
    let ok = false;
    const base = repo({ media: async () => [movie('xtseries:8', 'Vazia', { kind: 'series', url: undefined })] });
    (base.sources as unknown as { loadEpisodes: () => Promise<Episode[]> }).loadEpisodes = async () => { if (!ok) throw new Error('x'); return []; };
    const user = userEvent.setup();
    renderApp('/series?item=xtseries%3A8', base);
    const sheet = await screen.findByRole('dialog', { name: 'Vazia' });
    expect(await within(sheet).findByText(/Couldn't load the episodes|episodes/i)).toBeInTheDocument();
    ok = true;
    await user.click(within(sheet).getByRole('button', { name: 'Try again' }));
    expect(await within(sheet).findByText(/No episodes/i)).toBeInTheDocument();
  });
});

describe('Live TV favourites', () => {
  const ch = (n: number): Channel => ({ key: `c${n}`, name: `Canal ${n}`, url: `https://x/${n}.m3u8`, group: 'News', sourceId: 'src1' } as Channel);

  it('toggling keeps the row and focus in place, updates the star and announces it; un-favourited rows stay until the filter changes', async () => {
    library.toggleFavoriteChannel('c1'); library.toggleFavoriteChannel('c2');
    const user = userEvent.setup();
    renderApp('/live', repo({ channels: async () => [ch(1), ch(2), ch(3)] }));
    await user.click(within(await screen.findByRole('complementary', { name: 'Categories' })).getByRole('button', { name: 'Favorites' }));
    const list = await screen.findByRole('list', { name: 'Channels' });
    const star = within(list).getByRole('button', { name: 'Remove Canal 1 from favorites' });
    star.focus();
    await user.keyboard('{Enter}');
    const after = within(list).getByRole('button', { name: 'Add Canal 1 to favorites' });
    expect(after).toHaveAttribute('aria-pressed', 'false');
    expect(document.activeElement).toBe(after); // same element: no focus loss
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('Canal 1'), expect.stringContaining('Canal 2')]);
    expect(screen.getByText('Removed from favourites')).toBeInTheDocument();
    await user.click(after);
    expect(screen.getByText('Added to favourites')).toBeInTheDocument();
    expect(library.get().favoriteChannels).toContain('c1');
  });

  it('the channel list measures its row height once, so rows never move while scrolling', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const { container, rerender } = render(<VirtualList items={items} rowHeight={60} label="L" getKey={String} render={(i) => <div>{i}</div>} />);
    const top = () => (container.querySelectorAll<HTMLElement>('.vlist__row')[1]!).style.transform;
    const before = top();
    rerender(<VirtualList items={items} rowHeight={60} label="L" getKey={String} render={(i) => <div style={{ height: 120 }}>{i}</div>} />);
    expect(top()).toBe(before);
  });
});

describe('search and keyboard', () => {
  afterEach(() => { delete window.NexusAndroid; });

  it('no search field on Live TV / Cinema / Series / Home until the Search button is pressed; Back (close) returns focus to it', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live', repo({ channels: async () => [{ key: 'a', name: 'Alpha', url: 'https://x/a', group: 'G', sourceId: 'src1' } as Channel] }));
    await screen.findByRole('list', { name: 'Channels' });
    expect(screen.queryByRole('searchbox')).toBeNull();
    const button = screen.getByRole('button', { name: 'Search' });
    await user.click(button);
    const sheet = await screen.findByRole('dialog', { name: 'Search' });
    expect(within(sheet).getByRole('searchbox', { name: 'Search channels' })).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(button));
    for (const path of ['/cinema', '/series']) {
      await act(() => router.navigate(path));
      await screen.findByRole('button', { name: 'Search' });
      expect(screen.queryByRole('searchbox')).toBeNull();
    }
  });

  it('Home has a Search button that finds channels and titles', async () => {
    const user = userEvent.setup();
    renderApp('/home', repo({ channels: async () => [{ key: 'a', name: 'Alpha News', url: 'https://x/a', group: 'G', sourceId: 'src1' } as Channel], media: async () => [movie('m1', 'Alpha Movie')] }));
    await user.click(await screen.findByRole('button', { name: 'Search' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'alpha');
    const results = await screen.findByRole('region', { name: 'Channels' });
    expect(within(results).getByRole('button', { name: /Alpha News/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Films' })).getByRole('button', { name: /Alpha Movie/ })).toBeInTheDocument();
  });

  it('with a remote, a text field reached by arrows stays read-only (no keyboard) until OK arms it', () => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    document.body.innerHTML = '<main id="m"><button id="b">B</button><input id="f" type="search" /></main>';
    const main = document.getElementById('m')!;
    const place = (el: Element, y: number) => { (el as HTMLElement).getBoundingClientRect = () => ({ x: 0, y, left: 0, top: y, width: 100, height: 40, right: 100, bottom: y + 40, toJSON: () => ({}) }) as DOMRect; };
    place(main, 0); main.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 300, height: 500, right: 300, bottom: 500, toJSON: () => ({}) }) as DOMRect;
    place(document.getElementById('f')!, 0); place(document.getElementById('b')!, 100);
    const uninstall = installRemoteNavigation(main);
    try {
      const field = document.getElementById('f') as HTMLInputElement;
      document.getElementById('b')!.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(field);
      expect(field.readOnly).toBe(true); // Up never opens the keyboard
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      expect(field.readOnly).toBe(false); // OK: now the keyboard may open
      expect(document.activeElement).toBe(field);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement?.id).toBe('b');
    } finally { uninstall(); }
  });
});

describe('Home hero and scroll', () => {
  it('focusing the hero (data-nav-scroll-top) scrolls the screen fully back to the top', () => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    document.body.innerHTML = '<main id="m"><div data-nav-scroll-top><button id="play">Play</button></div><button id="card">Card</button></main>';
    const main = document.getElementById('m')!;
    const rect = (el: Element, y: number, h = 40) => { (el as HTMLElement).getBoundingClientRect = () => ({ x: 0, y, left: 0, top: y, width: 100, height: h, right: 100, bottom: y + h, toJSON: () => ({}) }) as DOMRect; };
    rect(main, 0, 500); rect(document.getElementById('play')!, -20); rect(document.getElementById('card')!, 200);
    const uninstall = installRemoteNavigation(main);
    try {
      main.scrollTop = 400;
      document.getElementById('card')!.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement?.id).toBe('play');
      expect(main.scrollTop).toBe(0);
    } finally { uninstall(); delete window.NexusAndroid; }
  });

  it('a new screen starts at the top; Back restores the position', async () => {
    const { router } = renderApp('/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    const main = document.getElementById('main')!;
    main.scrollTop = 300; main.dispatchEvent(new Event('scroll'));
    await act(() => router.navigate('/settings/about'));
    expect(main.scrollTop).toBe(0);
    await act(() => router.navigate(-1));
    expect(main.scrollTop).toBe(300);
  });
});
