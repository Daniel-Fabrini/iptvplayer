import type { Episode, MediaItem } from '@nexus/core';
import { library, type LibraryState } from '../state/library';
import type { MediaList } from '../state/mediaLists';
import {
  activeItem, activeVersion, chosenVersion, hasVersions, inAnyList, isFavouriteTitle, markTitleWatched, titleIds, titleIndex, titleProgress,
  titlesOf, titleWatched, titleWatchedMap, toggleFavouriteTitle, versionActivity, versionDetails, versionLabels,
  playerTitle,
} from './titleVersions';
import { ALL, FAVOURITES, filterMedia } from './vodModel';
import { continueWatching, viewHistory } from './home/homeModel';
import { continuingMovies, resolveIds } from './movies/moviesModel';
import { continuingSeries, seriesCardState } from './series/seriesModel';
import { t } from '../i18n';

/**
 * Language versions in the app (titleVersions.ts and the models that read titles): one card per title, the viewer's
 * own data following the title across its versions, the version a title opens in, and the readable labels.
 */
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2019, genres: ['Drama'], synopsis: '', sourceId: 's1', url: `http://x/${id}.mp4`, ...extra });
const ep = (id: string, season: number, episode: number): Episode => ({ id, season, episode, title: `E${episode}`, durationSec: 1500, url: `http://x/${id}.mp4` });
const series = (id: string, title: string, episodes?: Episode[]): MediaItem =>
  ({ id, kind: 'series', title, year: 2020, genres: ['Drama'], synopsis: '', sourceId: 's1', ...(episodes ? { episodes } : {}) });
const lib = (patch: Partial<LibraryState> = {}): LibraryState => ({ version: 2, favoriteChannels: [], favoriteMedia: [], recentChannels: [], progress: {}, watched: {}, ...patch });
const tr = (key: Parameters<typeof t>[0], vars?: Record<string, string | number>) => t(key, vars, 'pt-BR');

const raw = [
  movie('xtvod:1', 'Filme (Dublado)'),
  movie('xtvod:2', 'Outro filme'),
  movie('xtvod:3', 'Filme (Legendado)', { poster: 'http://p/3.jpg', rating: '★ 7.0' }),
  movie('xtvod:4', 'Filme [DUAL]'),
];
const titles = titlesOf(raw);
const filme = titles.find((m) => m.title === 'Filme')!;

describe('titlesOf / titleIndex', () => {
  it('one item per title, memoised per list', () => {
    expect(titles.map((m) => m.title)).toEqual(['Filme', 'Outro filme']);
    expect(titlesOf(raw)).toBe(titles);
    expect(hasVersions(filme)).toBe(true);
    expect(titleIds(filme).sort()).toEqual(['xtvod:1', 'xtvod:3', 'xtvod:4']);
    expect(titleIds(titles[1]!)).toEqual(['xtvod:2']);
  });
  it('every version id finds its title (links, favourites and list entries of any version)', () => {
    const byId = titleIndex(titles);
    for (const id of ['xtvod:1', 'xtvod:3', 'xtvod:4']) expect(byId.get(id)).toBe(filme);
    expect(byId.get('xtvod:2')).toBe(titles[1]);
  });
  it('an adult version never joins a title (it could leak through the picker)', () => {
    const items = [movie('a', 'Filme (Dublado)', { genres: ['XXX Adultos'] }), movie('b', 'Filme (Legendado)')];
    expect(titlesOf(items)).toHaveLength(2);
  });
});

describe('activeVersion: the version a title opens and plays in', () => {
  const ids = (m: MediaItem, opts: Parameters<typeof activeVersion>[1]) => activeVersion(m, opts)?.item.id;
  it('defaults by language: Dublado in Portuguese, else dual audio, else subtitled', () => {
    expect(ids(filme, { lib: lib(), locale: 'pt-BR' })).toBe('xtvod:1');
    expect(ids(filme, { lib: lib(), locale: 'pt-PT' })).toBe('xtvod:1');
    expect(ids(filme, { lib: lib(), locale: 'en' })).toBe('xtvod:4');
    const noDual = titlesOf([movie('a', 'X (Dublado)'), movie('b', 'X (Legendado)')])[0]!;
    expect(ids(noDual, { lib: lib(), locale: 'es' })).toBe('b');
  });
  it('the version being watched comes before the default (continuing resumes the version actually watched)', () => {
    const l = lib({ progress: { 'xtvod:3': { position: 600, duration: 6000, updatedAt: 50 } } });
    expect(ids(filme, { lib: l, locale: 'pt-BR' })).toBe('xtvod:3');
    expect(versionActivity(raw[2]!, l)).toBe(50);
  });
  it('the remembered choice comes first; found again by id, else language and quality, else language', () => {
    const l = lib({ progress: { 'xtvod:3': { position: 600, duration: 6000, updatedAt: 50 } } });
    const choices = { [filme.versionKey!]: { id: 'xtvod:4', lang: 'dual' as const, at: 1 } };
    expect(ids(filme, { lib: l, locale: 'pt-BR', choices })).toBe('xtvod:4');
    const renumbered = { [filme.versionKey!]: { id: 'xtvod:99', lang: 'sub' as const, at: 1 } };
    expect(ids(filme, { lib: lib(), locale: 'pt-BR', choices: renumbered })).toBe('xtvod:3');
    expect(chosenVersion(filme.versions!, { id: 'gone', lang: 'original', at: 1 })).toBeUndefined();
    expect(activeItem(titles[1]!, { lib: lib(), locale: 'pt-BR' })).toBe(titles[1]);
  });
  it('series: the version whose episodes were watched last', () => {
    const [s] = titlesOf([series('xtseries:1', 'Série (Dublada)', [ep('d1', 1, 1)]), series('xtseries:2', 'Série (Legendada)', [ep('l1', 1, 1), ep('l2', 1, 2)])]);
    expect(activeVersion(s!, { lib: lib(), locale: 'pt-BR' })?.item.id).toBe('xtseries:1');
    expect(activeVersion(s!, { lib: lib({ watched: { l1: { at: 9 } } }), locale: 'pt-BR' })?.item.id).toBe('xtseries:2');
  });
});

describe('the viewer\'s data follows the title', () => {
  it('progress: the most recent of its versions; watched: any version', () => {
    const l = lib({
      progress: { 'xtvod:1': { position: 100, duration: 6000, updatedAt: 10 }, 'xtvod:3': { position: 900, duration: 6000, updatedAt: 20 } },
      watched: { 'xtvod:4': { at: 5 } },
    });
    expect(titleProgress(filme, l)).toEqual({ id: 'xtvod:3', progress: l.progress['xtvod:3'] });
    expect(titleWatched(filme, l)).toBe(true);
    expect(titleWatched(filme, lib())).toBe(false);
  });
  it('favourites, lists and watched marks across versions', () => {
    expect(isFavouriteTitle(filme, ['xtvod:4'])).toBe(true);
    expect(isFavouriteTitle(filme, ['xtvod:2'])).toBe(false);
    const lists: MediaList[] = [{ id: 'l', name: 'L', items: ['xtvod:1'], createdAt: 0, updatedAt: 0 }];
    expect(inAnyList(filme, lists)).toBe(true);
    toggleFavouriteTitle(filme);
    expect(library.get().favoriteMedia).toEqual([filme.id]);
    library.toggleFavoriteMedia('xtvod:1'); // marked on another version too
    toggleFavouriteTitle(filme);
    expect(library.get().favoriteMedia).toEqual([]);
    markTitleWatched(filme, true);
    expect(Object.keys(library.get().watched).sort()).toEqual(['xtvod:1', 'xtvod:3', 'xtvod:4']);
    markTitleWatched(filme, false);
    expect(library.get().watched).toEqual({});
  });
  it('rankings see a title watched in another version as watched (read-only map)', () => {
    const w = { 'xtvod:1': { at: 3 } };
    const map = titleWatchedMap(w, titles);
    expect(map[filme.id]).toEqual({ at: 3 });
    expect(w).toEqual({ 'xtvod:1': { at: 3 } });
    expect(titleWatchedMap({}, titles)).toEqual({});
  });
  it('Favourites grid, rails and counts list the title once', () => {
    expect(filterMedia(titles, { genre: FAVOURITES, query: '', favourites: ['xtvod:4'] })).toEqual([filme]);
    expect(filterMedia(titles, { genre: ALL, query: 'filme', favourites: [] })).toHaveLength(2);
    expect(filterMedia(titles, { genre: ALL, query: 'legendado', favourites: [] })).toHaveLength(0); // the title, not the tag
    expect(resolveIds(['xtvod:1', 'xtvod:2', 'xtvod:4'], titleIndex(titles))).toEqual([filme, titles[1]]);
  });
  it('continue watching: one card under the title, resuming the version actually watched', () => {
    const l = lib({ progress: {
      'xtvod:1': { position: 100, duration: 6000, updatedAt: 10 },
      'xtvod:3': { position: 900, duration: 6000, updatedAt: 20 },
      'xtvod:2': { position: 300, duration: 6000, updatedAt: 15 },
    } });
    const out = continueWatching(titles, l);
    expect(out.map((e) => [e.item.title, e.route])).toEqual([['Filme', '/player/movie/xtvod%3A3'], ['Outro filme', '/player/movie/xtvod%3A2']]);
    expect(continuingMovies(titles, l)).toHaveLength(2);
    expect(viewHistory(titles, l).map((e) => e.itemId)).toEqual([filme.id, 'xtvod:2', filme.id]);
  });
  it('series: continue and the card follow each version\'s own episode ids', () => {
    const [s] = titlesOf([series('xtseries:1', 'Série (Dublada)', [ep('d1', 1, 1), ep('d2', 1, 2)]), series('xtseries:2', 'Série (Legendada)', [ep('l1', 1, 1), ep('l2', 1, 2)])]);
    const l = lib({ watched: { l1: { at: 1 } }, progress: { l2: { position: 300, duration: 1500, updatedAt: 2 } } });
    const c = continuingSeries([s!], l);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ progressId: 'l2', route: '/player/episode/l2' });
    expect(c[0]!.item).toBe(s);
    expect(seriesCardState(s!, l)).toEqual({ watched: false, progress: 0.6 });
    expect(seriesCardState(s!, lib({ watched: { d1: { at: 1 }, d2: { at: 1 } } }))).toEqual({ watched: true });
  });
});

describe('labels and details', () => {
  it('readable names, a claimed quality, numbered when two would read the same', () => {
    expect(versionLabels(filme.versions!, tr)).toEqual(['Dublado', 'Legendado', 'Dual áudio']);
    expect(versionLabels(filme.versions!, (k, v) => t(k, v, 'pt-PT'))).toEqual(['Dobrado', 'Legendado', 'Dual áudio']);
    expect(versionLabels(filme.versions!, (k, v) => t(k, v, 'en'))).toEqual(['Dubbed', 'Subtitled', 'Dual audio']);
    expect(versionLabels(filme.versions!, (k, v) => t(k, v, 'es'))).toEqual(['Doblado', 'Subtitulado', 'Audio dual']);
    const [q] = titlesOf([movie('a', 'Q 4K Dublado'), movie('b', 'Q Dublado'), movie('c', 'Q (Legendado)'), movie('d', 'Q (Legendado)'), movie('e', 'Q (Nacional)')]);
    expect(versionLabels(q!.versions!, tr)).toEqual(['Dublado · 4K', 'Dublado', 'Legendado', 'Legendado 2', 'Nacional']);
  });
  it('describes the title from the best version, the file from the chosen one', () => {
    const own = { synopsis: 'own plot', quality: '720p · H.264', durationSec: 100, trailer: 'aaaaaaaaaaa' };
    const best = { synopsis: 'best plot', cast: 'A, B', quality: '4K · HEVC', durationSec: 200, trailer: 'bbbbbbbbbbb', backdrop: 'http://b.jpg' };
    expect(versionDetails(own, best)).toEqual({ synopsis: 'best plot', cast: 'A, B', backdrop: 'http://b.jpg', quality: '720p · H.264', durationSec: 100, trailer: 'aaaaaaaaaaa' });
    expect(versionDetails({}, best)).toEqual({ synopsis: 'best plot', cast: 'A, B', backdrop: 'http://b.jpg', durationSec: 200, trailer: 'bbbbbbbbbbb' });
    expect(versionDetails(own, own)).toBe(own);
  });
});

describe('playerTitle: the player shows the clean title and the version under it', () => {
  const m = (title: string, genres: string[] = []): MediaItem => ({ id: 'x', kind: 'movie', title, year: 2019, genres, synopsis: '' });
  it('a language version reads as its title plus the details pages\' label', () => {
    expect(playerTitle(m('Filme (Dublado)'), t)).toEqual({ title: 'Filme', version: 'Dubbed' });
    expect(playerTitle(m('Filme - LEG 4K'), t)).toEqual({ title: 'Filme', version: 'Subtitled · 4K' });
    expect(playerTitle(m('Filme', ['Filmes Legendados']), t)).toEqual({ title: 'Filme', version: 'Subtitled' });
  });
  it('a title that names no version stays as the provider wrote it', () => {
    expect(playerTitle(m('Filme (2019) 1080p'), t)).toEqual({ title: 'Filme (2019) 1080p' });
    expect(playerTitle(m('Dual'), t)).toEqual({ title: 'Dual' });
  });
});
