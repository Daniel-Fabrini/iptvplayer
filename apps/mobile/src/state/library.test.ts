import { library } from './library';

describe('library store', () => {
  it('toggles favourites and keeps recents unique, newest first, capped at 20', () => {
    library.toggleFavoriteChannel('a');
    library.toggleFavoriteChannel('b');
    library.toggleFavoriteChannel('a');
    expect(library.get().favoriteChannels).toEqual(['b']);

    for (let i = 0; i < 25; i++) library.markChannelWatched(`c${i}`);
    library.markChannelWatched('c10');
    const r = library.get().recentChannels;
    expect(r[0]).toBe('c10');
    expect(r).toHaveLength(20);
    expect(new Set(r).size).toBe(20);
  });

  it('tracks viewing progress and drops finished or barely-started items', () => {
    library.saveProgress('m1', 600, 6000);
    expect(library.get().progress.m1).toMatchObject({ position: 600, duration: 6000 });
    library.saveProgress('m1', 5800, 6000);
    expect(library.get().progress.m1).toBeUndefined();
    library.saveProgress('m2', 2, 6000);
    expect(library.get().progress.m2).toBeUndefined();
    library.saveProgress('live', 100, Infinity);
    expect(library.get().progress.live).toBeUndefined();
  });

  it('persists to localStorage and survives corrupt data', () => {
    library.toggleFavoriteMedia('x');
    expect(JSON.parse(localStorage.getItem('nexus.library.v1')!).favoriteMedia).toEqual(['x']);
    localStorage.setItem('nexus.library.v1', '{not json');
    library.reload();
    expect(library.get().favoriteMedia).toEqual([]);
  });
});

describe('library — watched, continue watching, migration', () => {
  it('marks finished titles (>95%) as watched and keeps the saveProgress signature', () => {
    library.saveProgress('xtep:9', 600, 3000);
    expect(library.get().watched['xtep:9']).toBeUndefined();
    library.saveProgress('xtep:9', 2900, 3000);
    expect(library.get().progress['xtep:9']).toBeUndefined();
    expect(library.get().watched['xtep:9']?.at).toEqual(expect.any(Number));
    // Rewatching keeps the tick and offers a resume point again.
    library.saveProgress('xtep:9', 900, 3000);
    expect(library.get().progress['xtep:9']).toMatchObject({ position: 900 });
    expect(library.get().watched['xtep:9']).toBeDefined();
    // Garbage from a native bridge is ignored.
    library.saveProgress('xtep:9', Number.NaN, 3000);
    expect(library.get().progress['xtep:9']).toMatchObject({ position: 900 });
  });

  it('marks one or many ids watched/unwatched; watched clears the resume point', () => {
    library.saveProgress('a', 100, 1000);
    library.markWatched('a', true);
    expect(library.get().watched.a).toBeDefined();
    expect(library.get().progress.a).toBeUndefined();
    library.markWatched(['b', 'c'], true);
    expect(Object.keys(library.get().watched).sort()).toEqual(['a', 'b', 'c']);
    library.markWatched(['a', 'c'], false);
    expect(Object.keys(library.get().watched)).toEqual(['b']);
  });

  it('removes a title from Continue watching only', () => {
    library.saveProgress('m', 100, 1000);
    library.toggleFavoriteMedia('m');
    library.removeFromContinue('m');
    library.removeFromContinue('unknown');
    expect(library.get().progress.m).toBeUndefined();
    expect(library.get().favoriteMedia).toEqual(['m']);
  });

  it('persists everything and survives a restart (re-read from storage)', () => {
    library.toggleFavoriteMedia('fav');
    library.saveProgress('p', 120, 1000);
    library.markWatched('w', true);
    const stored = JSON.parse(localStorage.getItem('nexus.library.v1')!);
    expect(stored.version).toBe(2);
    library.reload();
    const s = library.get();
    expect(s.favoriteMedia).toEqual(['fav']);
    expect(s.progress.p).toMatchObject({ position: 120, duration: 1000 });
    expect(s.watched.w).toBeDefined();
  });

  it('migrates a v1 record (no watched, no version) and drops damaged entries', () => {
    localStorage.setItem('nexus.library.v1', JSON.stringify({
      favoriteChannels: ['ch1', 'ch1', 7], favoriteMedia: ['m1'], recentChannels: ['r1'],
      progress: { ok: { position: 60, duration: 600, updatedAt: 5 }, bad: { position: 'x', duration: 10 }, zero: { position: 1, duration: 0 } },
    }));
    library.reload();
    const s = library.get();
    expect(s).toMatchObject({ version: 2, favoriteChannels: ['ch1'], favoriteMedia: ['m1'], recentChannels: ['r1'], watched: {} });
    expect(Object.keys(s.progress)).toEqual(['ok']);
    // The next write stores the migrated shape under the same key.
    library.markWatched('m1', true);
    expect(JSON.parse(localStorage.getItem('nexus.library.v1')!)).toMatchObject({ version: 2, watched: { m1: { at: expect.any(Number) } } });
  });

  it('falls back to an empty library for non-object data', () => {
    localStorage.setItem('nexus.library.v1', '[1,2]');
    library.reload();
    expect(library.get()).toMatchObject({ favoriteMedia: [], progress: {}, watched: {} });
  });
});
