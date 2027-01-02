import type { MediaItem } from '@nexus/core';
import { _resetProfiles, grantChannelPass, isAdultMediaItem, parental, resetParentalSession, saveProfile, setParentalPin, switchProfile, unlockAdult } from './parentalPin';
import { isAdultMediaCached, profileCatalogue } from './mediaFilter';

/**
 * The memoised parental filters of the catalogue (tab switches no longer filter it again) give exactly what the
 * rules in parentalPin.ts give, unmemoised.
 */
const PIN = '482916';
const item = (id: string, genres: string[], extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title: `Filme ${id}`, year: 2020, genres, synopsis: '', sourceId: 's1', url: `http://x/${id}.mp4`, ...extra });
const catalogue: MediaItem[] = [
  item('1', ['Drama']),
  item('2', ['XXX Adultos']),
  item('3', ['Filmes | Terror']),
  item('4', ['Documentários']),
  item('5', ['Comédia', 'Filmes | Terror']),
  item('6', ['Infantil']),
  item('7', ['+18']),
  item('8', []),
  item('9', ['Drama'], { kind: 'series', title: 'Série 9' }),
  item('10', ['Documentary', 'Drama']),
];
const unmemoised = (data: MediaItem[]) => {
  const p = parental();
  return p.profile.kind === 'adult' ? data : data.filter((m) => !p.mediaBlocked(m));
};

beforeEach(() => { localStorage.clear(); _resetProfiles(); resetParentalSession(); });

describe('profileCatalogue', () => {
  it('an adult profile sees the catalogue itself', () => {
    expect(profileCatalogue(catalogue, parental())).toBe(catalogue);
  });

  it('a child profile with group and category locks: the same titles as the unmemoised filter, one array per catalogue', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: ['Filmes | Terror'], blockedCategories: ['documentary'], blockedChannels: [] });
    expect(await switchProfile(kid.id)).toEqual({ ok: true });
    const expected = unmemoised(catalogue);
    expect(expected.map((m) => m.id)).toEqual(['1', '6', '8', '9']); // adult, the locked group and category left out
    const first = profileCatalogue(catalogue, parental());
    expect(first).toEqual(expected);
    expect(profileCatalogue(catalogue, parental())).toBe(first);
    // A pass or an unlock attempt rebuilds the parental snapshot: same rules, same list.
    grantChannelPass('some-channel');
    unlockAdult(true); // refused for a child profile
    expect(profileCatalogue(catalogue, parental())).toBe(first);
    expect(profileCatalogue(catalogue, parental())).toEqual(unmemoised(catalogue));
    // Another catalogue snapshot is filtered again.
    const next = [...catalogue, item('11', ['Filmes | Terror']), item('12', ['Ação'])];
    expect(profileCatalogue(next, parental())).toEqual(unmemoised(next));
  });

  it('other rules (another child profile, or back to the main profile) give their own list', async () => {
    await setParentalPin(PIN);
    const a = saveProfile({ name: 'A', kind: 'child', blockedGroups: ['Filmes | Terror'], blockedCategories: [], blockedChannels: [] });
    const b = saveProfile({ name: 'B', kind: 'child', blockedGroups: [], blockedCategories: ['kids'], blockedChannels: [] });
    await switchProfile(a.id);
    const forA = profileCatalogue(catalogue, parental());
    expect(forA).toEqual(unmemoised(catalogue));
    await switchProfile(b.id);
    const forB = profileCatalogue(catalogue, parental());
    expect(forB).toEqual(unmemoised(catalogue));
    expect(forB.map((m) => m.id)).not.toEqual(forA.map((m) => m.id));
    await switchProfile('main', PIN);
    expect(parental().profile.kind).toBe('adult');
    expect(profileCatalogue(catalogue, parental())).toBe(catalogue);
  });
});

describe('isAdultMediaCached', () => {
  it('answers what isAdultMediaItem answers, for every item and category set', () => {
    const more = [...catalogue, item('20', ['Adultos', 'Drama']), item('21', ['Drama', 'Adultos']), item('22', ['Porn Movies']), item('23', ['Erótico'])];
    for (const m of more) expect(isAdultMediaCached(m)).toBe(isAdultMediaItem(m));
    for (const m of more) expect(isAdultMediaCached({ ...m })).toBe(isAdultMediaItem(m)); // a copy, same categories
  });
});
