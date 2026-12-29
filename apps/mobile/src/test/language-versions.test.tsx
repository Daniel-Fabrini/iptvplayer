import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Episode, type MediaDetails, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { VERSION_CHOICE_KEY, versionChoices } from '../state/versionChoice';
import { setIncognito } from '../state/incognito';
import { localeStore } from '../i18n';
import { resetVodViewMemory } from '../screens/movies/moviesView';
import { resetSeriesMemory } from '../screens/MediaDetail';

/**
 * Language versions of films and series (a device test: "Filme (Dublado)" and "Filme (Legendado)" listed apart, each
 * with one audio track): one card per title, "Versão" on its page, Play / episodes following the version chosen, the
 * choice remembered (not while incognito), the viewer's history following the title.
 */
const own = () => ({ id: 'src1', name: 'Minha lista', type: 'xtream', enabled: true, status: 'ok', createdAt: 1 }) as unknown as SourceRecord;
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2019, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'src1', ...extra });
const ep = (id: string, season: number, episode: number, title: string): Episode => ({ id, season, episode, title, durationSec: 2400, url: `https://cdn.example/${id}.mp4` });
const show = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'series', title, year: 2020, genres: ['Drama'], synopsis: 'Uma série.', sourceId: 'src1', ...extra });

function repo(media: MediaItem[], details: (s: string, id: string) => Promise<MediaDetails> = async () => ({})): ContentRepository {
  const subscribe = () => () => {};
  return {
    channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media,
    sources: {
      list: async () => [own()], subscribe, subscribeProgress: subscribe, isSyncing: () => false, mediaDetails: details,
      loadEpisodes: async (_s: string, id: string) => media.find((m) => m.id === id)?.episodes ?? [],
    } as unknown as SourceManager,
    subscribe,
  };
}

const films = [
  movie('xtvod:1', 'Aurora (Dublado)'),
  movie('xtvod:2', 'Aurora (Legendado)', { poster: 'https://img.example/2.jpg', rating: '★ 7.4' }),
  movie('xtvod:3', 'Aurora [DUAL]'),
  movie('xtvod:4', 'Brisa (Dublado)'),
  movie('xtvod:5', 'Cais'),
];

beforeEach(() => { resetVodViewMemory(); resetSeriesMemory(); versionChoices.reload(); });
afterEach(() => { localeStore.reload(); });

describe('films in several language versions', () => {
  it('the catalogue shows one card per title, named without the version', async () => {
    renderApp('/cinema', repo(films));
    const all = await screen.findByRole('region', { name: 'All movies' });
    const cards = within(all).getAllByRole('listitem').map((li) => li.getAttribute('data-id'));
    expect(cards).toEqual(['xtvod:2', 'xtvod:4', 'xtvod:5']);
    expect(within(all).getByRole('button', { name: /^Aurora, 2019/ })).toBeInTheDocument();
    expect(within(all).queryByText(/Legendado|Dublado \(|DUAL/)).toBeNull();
    // A single-version title keeps the provider's name as it is.
    expect(within(all).getByRole('button', { name: /^Brisa \(Dublado\)/ })).toBeInTheDocument();
  });

  it('the page offers "Versão"; Play follows the version chosen, which is remembered', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/cinema?item=xtvod%3A1', repo(films));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    const picker = within(page).getByRole('radiogroup', { name: 'Version' });
    const options = within(picker).getAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual(['Dubbed', 'Subtitled', 'Dual audio']);
    // English: dual audio before any choice.
    expect(within(picker).getByRole('radio', { name: 'Dual audio' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(picker).getByRole('radio', { name: 'Subtitled' }));
    expect(within(picker).getByRole('radio', { name: 'Subtitled' })).toHaveAttribute('aria-checked', 'true');
    expect(JSON.parse(localStorage.getItem(VERSION_CHOICE_KEY)!)).toEqual({ 'movie:aurora:y2019': expect.objectContaining({ id: 'xtvod:2', lang: 'sub' }) });
    await user.click(within(page).getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/xtvod%3A2'));
    // Back from the player: the same version, its resume point.
    act(() => library.saveProgress('xtvod:2', 1200, 6000));
    await act(() => router.navigate(-1));
    const again = await screen.findByRole('article', { name: 'Aurora' });
    expect(within(again).getByRole('radio', { name: 'Subtitled' })).toHaveAttribute('aria-checked', 'true');
    expect(within(again).getByRole('button', { name: 'Resume 20:00' })).toBeInTheDocument();
  });

  it('Portuguese viewers get Dublado by default (pt-BR "Dublado", pt-PT "Dobrado")', async () => {
    localStorage.setItem('nexus.locale.v1', 'pt-BR');
    localeStore.reload();
    renderApp('/cinema?item=xtvod%3A2', repo(films));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    const picker = within(page).getByRole('radiogroup', { name: 'Versão' });
    expect(within(picker).getByRole('radio', { name: 'Dublado' })).toHaveAttribute('aria-checked', 'true');
    expect(within(picker).getAllByRole('radio').map((o) => o.textContent)).toEqual(['Dublado', 'Legendado', 'Dual áudio']);
  });

  it('a film started in another version resumes that version; favourite and watched belong to the title', async () => {
    library.saveProgress('xtvod:2', 600, 6000);
    const user = userEvent.setup();
    const { router } = renderApp('/cinema?item=xtvod%3A3', repo(films));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    expect(within(page).getByRole('radio', { name: 'Subtitled' })).toHaveAttribute('aria-checked', 'true');
    expect(within(page).getByRole('button', { name: 'Resume 10:00' })).toBeInTheDocument();
    await user.click(within(page).getByRole('button', { name: 'Favourite' }));
    expect(library.get().favoriteMedia).toEqual(['xtvod:2']);
    // Continue watching on Home: one card under the title, resuming the version watched.
    await act(() => router.navigate('/home'));
    const continuing = await screen.findByRole('list', { name: 'Continue watching' });
    expect(within(continuing).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(continuing).getByRole('button', { name: /^Aurora/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/movie/xtvod%3A2'));
  });

  it('marking a film watched or unwatched marks every version', async () => {
    const user = userEvent.setup();
    renderApp('/cinema?item=xtvod%3A3', repo(films));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    await user.click(within(page).getByRole('button', { name: 'Mark as watched' }));
    expect(Object.keys(library.get().watched).sort()).toEqual(['xtvod:1', 'xtvod:2', 'xtvod:3']);
    await user.click(within(page).getByRole('button', { name: 'Mark as unwatched' }));
    expect(library.get().watched).toEqual({});
  });

  it('a title with one version has no picker', async () => {
    renderApp('/cinema?item=xtvod%3A5', repo(films));
    const page = await screen.findByRole('article', { name: 'Cais' });
    expect(within(page).queryByRole('radiogroup')).toBeNull();
  });

  it('incognito: the choice applies but is not stored', async () => {
    setIncognito(true);
    const user = userEvent.setup();
    renderApp('/cinema?item=xtvod%3A1', repo(films));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    await user.click(within(page).getByRole('radio', { name: 'Dubbed' }));
    expect(within(page).getByRole('radio', { name: 'Dubbed' })).toHaveAttribute('aria-checked', 'true');
    expect(localStorage.getItem(VERSION_CHOICE_KEY)).toBeNull();
  });

  it('the page describes the title from its best version, the trailer follows the version chosen', async () => {
    const details = async (_s: string, id: string): Promise<MediaDetails> => (id === 'xtvod:2' ? { synopsis: 'Plot of Aurora', trailer: 'aaaaaaaaaaa' } : id === 'xtvod:1' ? { trailer: 'bbbbbbbbbbb' } : {});
    const user = userEvent.setup();
    renderApp('/cinema?item=xtvod%3A1', repo(films, details));
    const page = await screen.findByRole('article', { name: 'Aurora' });
    expect(await within(page).findByText('Plot of Aurora')).toBeInTheDocument();
    await user.click(within(page).getByRole('radio', { name: 'Dubbed' }));
    await user.click(await within(page).findByRole('button', { name: 'Trailer' }));
    await waitFor(() => expect(document.querySelector('iframe')?.getAttribute('src')).toMatch(/bbbbbbbbbbb/));
  });
});

describe('series in several language versions', () => {
  const dub = show('xtseries:1', 'Maré (Dublada)', { episodes: [ep('d11', 1, 1, 'Chegada'), ep('d12', 1, 2, 'Partida')] });
  const leg = show('xtseries:2', 'Maré (Legendada)', { poster: 'https://img.example/s2.jpg', episodes: [ep('l11', 1, 1, 'Arrival'), ep('l12', 1, 2, 'Departure'), ep('l21', 2, 1, 'Return')] });

  it('one card; the seasons and episodes follow the version chosen; each version keeps its own progress', async () => {
    library.markWatched('l11', true);
    const user = userEvent.setup();
    const { router } = renderApp('/series', repo([dub, leg]));
    const all = await screen.findByRole('region', { name: 'All series' });
    expect(within(all).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(all).getByRole('button', { name: /^Maré/ }));
    const page = await screen.findByRole('article', { name: 'Maré' });
    // The version watched opens: Legendada, continuing with its second episode.
    expect(within(page).getByRole('radio', { name: 'Subtitled' })).toHaveAttribute('aria-checked', 'true');
    expect(await within(page).findByRole('button', { name: /^S1 E2 · Departure/ })).toBeInTheDocument();
    expect(within(page).getByRole('button', { name: /^Continue · S1 E2/ })).toBeInTheDocument();
    // Dublada: its own episodes and its own (empty) history.
    await user.click(within(page).getByRole('radio', { name: 'Dubbed' }));
    expect(await within(page).findByRole('button', { name: /^S1 E2 · Partida/ })).toBeInTheDocument();
    expect(within(page).queryByRole('button', { name: /Departure/ })).toBeNull();
    await user.click(within(page).getByRole('button', { name: /^Play · S1 E1/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/d11'));
    expect(library.get().watched).toEqual({ l11: expect.anything() }); // nothing moved between versions
  });

  it('search finds the title once', async () => {
    const user = userEvent.setup();
    renderApp('/search', repo([dub, leg, ...films]));
    const box = await screen.findByRole('searchbox');
    await user.type(box, 'mar');
    const series = await screen.findByRole('region', { name: /^Series/ });
    expect(within(series).getAllByRole('button', { name: /^Maré/ })).toHaveLength(1);
  });
});
