import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '@nexus/core';
import { LIBRARY_KEY, library } from './library';
import { health } from './health';
import { receiveTrackChoice, receiveZapTime, seriesTracks, zapTimes } from './playbackMemory';
import { canUseIncognito, endIncognito, isIncognito, onIncognitoEnd, setIncognito } from './incognito';
import { _resetProfiles, parental, saveProfile, setParentalPin, switchProfile } from './parentalPin';
import { switchToProfile } from './profileSession';
import { addRecentSearch, recentSearches } from './recentSearches';
import { createBackup } from './backup';
import { buildPlayRequest, receiveNativeProgress } from '../native/bridge';
import { idb } from '../storage/idb';
import { _castPhotoCache } from '../data/castPhotos';
import { _resetCredits, rememberCredits, useKnownCredits } from '../data/searchCredits';
import { readSearchSession, writeSearchSession } from '../screens/search/searchSession';
import { moviesView } from '../screens/movies/moviesView';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { renderHook } from '@testing-library/react';

/**
 * Incognito (Module 7): enforced in the persistence layer. While it is on, no viewing activity reaches
 * localStorage / IndexedDB (nor the stores' memory, so nothing can be flushed later); it is never stored itself,
 * ends with a profile switch, and a child profile cannot turn it on.
 */
const PIN = '482916';

function storage(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; out[k] = localStorage.getItem(k); }
  return out;
}

/** Everything a viewing session records on its own: VOD progress (web and native player), a title finished, a live
 * channel, its health, the zapping time, a track chosen in a series, a search, a details page's credits. */
function watchAndSearch() {
  library.saveProgress('movie:1', 600, 6000);
  library.saveProgress('movie:2', 5990, 6000); // finished: would be marked watched
  library.markChannelWatched('chan:1');
  receiveNativeProgress(JSON.stringify({ key: 'movie:3', positionMs: 900_000, durationMs: 6_000_000 }));
  health.reportOk('chan:1');
  health.reportFailure('chan:2', 'network');
  zapTimes.record({ ms: 640, engine: 'web', kind: 'zap' });
  receiveZapTime(JSON.stringify({ ms: 820, kind: 'start' }));
  seriesTracks.remember('series:1', 'audio', { language: 'pt' });
  receiveTrackChoice(JSON.stringify({ seriesId: 'series:2', subtitle: { language: 'en' } }));
  addRecentSearch('main', 'secret aurora');
  rememberCredits('series:1', 'Ana Ribeiro', 'Rui Mendes');
}

function nothingRecorded() {
  const lib = library.get();
  expect(lib.progress).toEqual({});
  expect(lib.watched).toEqual({});
  expect(lib.recentChannels).toEqual([]);
  expect(health.get()).toEqual({});
  expect(zapTimes.get()).toEqual([]);
  expect(seriesTracks.all()).toEqual({});
  expect(recentSearches('main')).toEqual([]);
  expect(renderHook(() => useKnownCredits()).result.current.size).toBe(0);
}

beforeEach(() => {
  _resetProfiles();
  library.reload(); health.reload(); zapTimes.reload(); seriesTracks.reload(); _resetCredits();
});

describe('incognito: the persistence layer records nothing', () => {
  it('is off by default, and the flag itself is never stored', () => {
    expect(isIncognito()).toBe(false);
    const before = storage();
    expect(setIncognito(true)).toBe(true);
    expect(isIncognito()).toBe(true);
    expect(storage()).toEqual(before);
    expect(JSON.stringify(storage())).not.toMatch(/incognit/i);
  });

  it('while on: no history, progress, watched mark, recent channel, health, zap time, track memory or search key is written', () => {
    library.toggleFavoriteChannel('chan:fav'); // something already there
    const before = storage();
    setIncognito(true);
    watchAndSearch();
    expect(storage()).toEqual(before); // byte for byte: not one key added or changed
    nothingRecorded();
  });

  it('explicit actions still work while on (favourites, lists of watched by hand)', () => {
    setIncognito(true);
    library.toggleFavoriteMedia('movie:9');
    library.markWatched('episode:1', true);
    expect(JSON.parse(localStorage.getItem(LIBRARY_KEY)!).favoriteMedia).toEqual(['movie:9']);
    expect(library.get().watched['episode:1']).toBeTruthy();
  });

  it('turning it off mid-session flushes nothing that happened while it was on; recording resumes after', () => {
    setIncognito(true);
    watchAndSearch();
    library.toggleFavoriteMedia('movie:fav'); // an explicit write in between must not carry incognito activity either
    setIncognito(false);
    nothingRecorded();
    const stored = JSON.stringify(storage());
    for (const trace of ['movie:1', 'movie:2', 'movie:3', 'chan:1', 'chan:2', 'series:1', 'series:2', 'secret aurora']) expect(stored).not.toContain(trace);
    library.saveProgress('movie:after', 600, 6000);
    addRecentSearch('main', 'after');
    expect(library.get().progress['movie:after']).toBeTruthy();
    expect(recentSearches('main')).toEqual(['after']);
  });

  it('a backup made after an incognito session contains none of its activity', async () => {
    library.toggleFavoriteChannel('chan:fav');
    setIncognito(true);
    watchAndSearch();
    setIncognito(false);
    const file = await createBackup();
    const text = JSON.stringify(file);
    const lib = file.parts!.library as { progress: object; watched: object; recentChannels: string[]; favoriteChannels: string[] };
    expect(lib.favoriteChannels).toEqual(['chan:fav']);
    expect(lib.progress).toEqual({});
    expect(lib.watched).toEqual({});
    expect(lib.recentChannels).toEqual([]);
    for (const trace of ['movie:1', 'movie:3', 'chan:1', 'series:1', 'series:2', 'secret aurora', 'Ana Ribeiro']) expect(text).not.toContain(trace);
  });

  it('IndexedDB: cast-photo lookups stay in memory and are forgotten when it ends', async () => {
    setIncognito(true);
    await _castPhotoCache.set('wd:ana ribeiro', { v: 'https://photo.test/a.jpg', t: 1 });
    expect(await idb.get('meta', 'castPhoto.v1:wd:ana ribeiro')).toBeUndefined();
    expect((await _castPhotoCache.get('wd:ana ribeiro'))?.v).toBe('https://photo.test/a.jpg'); // this session only
    endIncognito();
    expect(await _castPhotoCache.get('wd:ana ribeiro')).toBeUndefined();
    await _castPhotoCache.set('wd:rui mendes', { v: 'https://photo.test/r.jpg', t: 1 }); // outside incognito: cached as before
    expect(await idb.get('meta', 'castPhoto.v1:wd:rui mendes')).toBeTruthy();
  });

  it('memory kept for the session (search screen, catalogue searches) is discarded when it ends', () => {
    setIncognito(true);
    writeSearchSession('main', { query: 'secret', person: 'Someone' });
    moviesView.set({ query: 'secret film' });
    const hook = vi.fn();
    const off = onIncognitoEnd(hook);
    setIncognito(false);
    off();
    expect(hook).toHaveBeenCalledTimes(1);
    expect(readSearchSession('main')).toMatchObject({ query: '', person: null });
    expect(moviesView.get().query).toBe('');
  });

  it('the native player is told to record nothing (no progress / zap / track events, no stream info)', () => {
    const items = [{ key: 'movie:1', title: 'A', url: 'https://x/a.mp4' }];
    expect(buildPlayRequest(items, 'movie:1', { live: false }).incognito).toBeUndefined();
    expect(buildPlayRequest(items, 'movie:1', { live: false, incognito: true }).incognito).toBe(true);
  });
});

describe('incognito and viewer profiles', () => {
  async function withChild() {
    await setParentalPin(PIN);
    return saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
  }

  it('a child profile can never turn it on', async () => {
    const kid = await withChild();
    await switchProfile(kid.id);
    expect(canUseIncognito()).toBe(false);
    expect(setIncognito(true)).toBe(false);
    expect(isIncognito()).toBe(false);
    library.saveProgress('movie:kid', 600, 6000); // a child's activity is recorded as usual
    expect(library.get().progress['movie:kid']).toBeTruthy();
  });

  it('switching profile ends it and discards its memory; switching back (with the PIN) does not bring it back', async () => {
    const kid = await withChild();
    setIncognito(true);
    writeSearchSession('main', { query: 'adult secret' });
    const hook = vi.fn();
    const off = onIncognitoEnd(hook);
    expect((await switchToProfile(kid.id)).ok).toBe(true);
    expect(isIncognito()).toBe(false);
    expect(hook).toHaveBeenCalled();
    expect(readSearchSession('main').query).toBe('');
    expect((await switchToProfile('main', PIN)).ok).toBe(true);
    expect(parental().profile.id).toBe('main');
    expect(isIncognito()).toBe(false);
    off();
  });

  it('a profile change by any other path ends it too (the gate follows the active profile)', async () => {
    const kid = await withChild();
    setIncognito(true);
    await switchProfile(kid.id); // not through the UI wrapper
    expect(isIncognito()).toBe(false);
    await switchProfile('main', PIN);
    expect(isIncognito()).toBe(false);
    library.saveProgress('movie:main', 600, 6000);
    expect(library.get().progress['movie:main']).toBeTruthy();
  });
});

describe('incognito: series episodes are not saved to IndexedDB', () => {
  const fx = (name: string) => readFileSync(join(__dirname, '../../../../packages/core/fixtures', name));
  const api = 'http://provider.test/player_api.php?username=u&password=hunter2';
  const info = JSON.stringify({ info: { plot: 'A show.' }, episodes: { '1': [{ id: 9001, episode_num: 1, title: 'Pilot', container_extension: 'mp4' }] } });
  const routes: Record<string, () => string | Uint8Array> = {
    [`${api}&action=get_live_categories`]: () => fx('xtream-live-categories.json'),
    [`${api}&action=get_live_streams`]: () => fx('xtream-live-streams.json'),
    [`${api}&action=get_vod_categories`]: () => '[]',
    [`${api}&action=get_vod_streams`]: () => '[]',
    [`${api}&action=get_series_categories`]: () => '[]',
    [`${api}&action=get_series_info`]: () => info,
    [`${api}&action=get_series`]: () => JSON.stringify([{ series_id: 77, name: 'Hidden Show' }]),
    [api]: () => fx('xtream-user.json'),
  };
  const fetch: FetchLike = async (url) => {
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new TypeError('Failed to fetch');
    return new Response(hit[1]() as BodyInit);
  };

  it('opening a series while incognito keeps its episodes in memory only (a restart does not have them)', async () => {
    const m = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
    const s = await m.add({ type: 'xtream', name: 'X', server: 'provider.test', username: 'u', password: 'hunter2', declaredAuthorized: true });
    await m.sync(s.id);
    setIncognito(true);
    expect((await m.loadEpisodes(s.id, 'xtseries:77')).map((e) => e.title)).toEqual(['Pilot']); // playback works
    await new Promise((r) => setTimeout(r, 40)); // a background save would have happened by now
    const again = new SourceManager({ fetch });
    expect((await again.media(s.id)).find((x) => x.id === 'xtseries:77')!.episodes).toBeUndefined();
  });
});

// Last: re-importing the modules (a restart) replaces the backup registry's parts with fresh copies.
describe('incognito: restart', () => {
  it('a restart starts with incognito off, and nothing of the incognito session shows up anywhere', async () => {
    setIncognito(true);
    watchAndSearch();
    vi.resetModules();
    const fresh = await import('./incognito');
    const lib = await import('./library');
    const recent = await import('./recentSearches');
    expect(fresh.isIncognito()).toBe(false);
    expect(lib.library.get().progress).toEqual({});
    expect(lib.library.get().recentChannels).toEqual([]);
    expect(recent.recentSearches('main')).toEqual([]);
  });
});
