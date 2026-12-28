import { RECENT_MAX, RECENT_SEARCHES_KEY, addRecentSearch, clearRecentSearches, pruneRecentSearches, recentSearches, reloadRecentSearches, removeRecentSearch } from './recentSearches';
import { setIncognito } from './incognito';
import { _resetProfiles, resetParentalSession, saveProfile, setParentalPin, switchProfile } from './parentalPin';
import { removeProfile } from './profileSession';

/** Recent searches (Module 7): per profile, capped, folded duplicates, never while incognito, gone with their profile. */
const PIN = '482916';
async function twoProfiles() {
  await setParentalPin(PIN);
  return saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
}

beforeEach(() => { _resetProfiles(); reloadRecentSearches(); });

describe('recent searches', () => {
  it('most recent first, case / accent duplicates folded into the newest, at most ten, short queries ignored', () => {
    addRecentSearch('main', 'Notícias');
    addRecentSearch('main', 'aurora');
    addRecentSearch('main', '  noticias ');
    addRecentSearch('main', 'a');
    expect(recentSearches('main')).toEqual(['noticias', 'aurora']);
    for (let i = 0; i < 14; i++) addRecentSearch('main', `query ${i}`);
    expect(recentSearches('main')).toHaveLength(RECENT_MAX);
    expect(recentSearches('main')[0]).toBe('query 13');
    removeRecentSearch('main', 'QUERY 13');
    expect(recentSearches('main')[0]).toBe('query 12');
  });

  it('are kept per profile: A never sees B\'s; clearing in B leaves A\'s intact', async () => {
    const kid = await twoProfiles();
    addRecentSearch('main', 'adult thing');
    await switchProfile(kid.id);
    addRecentSearch(kid.id, 'cartoons');
    expect(recentSearches(kid.id)).toEqual(['cartoons']);
    expect(recentSearches(kid.id)).not.toContain('adult thing');
    clearRecentSearches(kid.id);
    expect(recentSearches(kid.id)).toEqual([]);
    expect(recentSearches('main')).toEqual(['adult thing']);
    // Stored under the profile ids (survives a restart, still separate).
    reloadRecentSearches();
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!).byProfile).toEqual({ main: ['adult thing'] });
  });

  it('deleting a profile deletes its searches; a profile that no longer exists has none', async () => {
    const kid = await twoProfiles();
    addRecentSearch(kid.id, 'cartoons');
    addRecentSearch('main', 'news');
    removeProfile(kid.id);
    expect(recentSearches(kid.id)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!).byProfile).toEqual({ main: ['news'] });
    // Left over by another path (e.g. an older build): pruned, and never shown meanwhile.
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify({ version: 1, byProfile: { main: ['news'], ghost: ['old'] } }));
    reloadRecentSearches();
    expect(recentSearches('ghost')).toEqual([]);
    pruneRecentSearches();
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!).byProfile).toEqual({ main: ['news'] });
  });

  it('nothing is pruned while the stored profiles cannot be read (fail closed, never wiped)', () => {
    addRecentSearch('main', 'news');
    localStorage.setItem('nexus.parental.profiles.v1', '{broken');
    resetParentalSession(); // the profiles are read again: unreadable
    pruneRecentSearches();
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!).byProfile.main).toEqual(['news']);
  });

  it('are not written while incognito', () => {
    addRecentSearch('main', 'before');
    setIncognito(true);
    addRecentSearch('main', 'during');
    expect(recentSearches('main')).toEqual(['before']);
    expect(localStorage.getItem(RECENT_SEARCHES_KEY)).not.toContain('during');
  });
});
