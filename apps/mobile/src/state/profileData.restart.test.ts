import { library } from './library';
import { mediaLists } from './mediaLists';
import { _resetProfiles, MAIN_PROFILE_ID, resetParentalSession, saveProfile, setParentalPin } from './parentalPin';
import { switchToProfile } from './profileSession';

/** Kept in its own file: re-importing the modules re-registers the backup parts for the rest of a file. */
describe('per-profile library data — a new session', () => {
  beforeEach(() => { localStorage.clear(); _resetProfiles(); resetParentalSession(); library.reload(); mediaLists.reload(); });

  it('keeps the isolation after a restart: the persisted active profile reads its own keys, main keeps its own', async () => {
    library.toggleFavoriteChannel('src:main');
    mediaLists.create('Main list');
    await setParentalPin('482916');
    const kid = saveProfile({ name: 'Kid', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchToProfile(kid.id);
    library.toggleFavoriteChannel('src:kids');

    // Fresh modules, as after an app restart (storage kept, nothing in memory).
    vi.resetModules();
    const fresh = await import('./library');
    const freshLists = await import('./mediaLists');
    const freshPin = await import('./parentalPin');
    const freshSession = await import('./profileSession');
    expect(freshPin.parental().profile.id).toBe(kid.id);
    expect(fresh.library.get().favoriteChannels).toEqual(['src:kids']);
    expect(freshLists.mediaLists.get().lists).toEqual([]);
    expect((await freshSession.switchToProfile(MAIN_PROFILE_ID, '482916')).ok).toBe(true);
    expect(fresh.library.get().favoriteChannels).toEqual(['src:main']);
    expect(freshLists.mediaLists.get().lists.map((l) => l.name)).toEqual(['Main list']);
  });
});
