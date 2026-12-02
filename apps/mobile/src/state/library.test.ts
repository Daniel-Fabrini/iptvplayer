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
