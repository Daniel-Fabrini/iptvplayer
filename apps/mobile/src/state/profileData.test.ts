import type { Reminder } from '@nexus/core';
import { createBackup, openBackup, parseBackup, previewBackup, restoreBackup } from './backup';
import { library } from './library';
import { mediaLists } from './mediaLists';
import { reminders, syncNativeReminders } from './reminders';
import { sportsFollows } from './sportsFollows';
import { seriesTracks } from './playbackMemory';
import { _resetProfiles, MAIN_PROFILE_ID, parental, resetParentalSession, saveProfile, setParentalPin, switchProfile } from './parentalPin';
import { removeProfile, switchToProfile } from './profileSession';
import { PROFILE_DATA_KEYS, profileKey, pruneProfileData } from './profileScope';
import { setIncognito } from './incognito';
import { receiveNativeProgress } from '../native/bridge';
import { LIBRARY_KEY } from './library';
import { MEDIA_LISTS_KEY } from './mediaLists';
import { REMINDERS_KEY } from './reminders';
import { SPORTS_FOLLOWS_KEY } from './sportsFollows';
import { SERIES_TRACKS_KEY } from './playbackMemory';

const PIN = '482916';
const HOUR = 3_600_000;
const programme = (key: string, startIn = 2 * HOUR) => {
  const start = Date.now() + startIn;
  return { channelKey: key, channelName: key.toUpperCase(), programme: { title: `Show on ${key}`, start, stop: start + HOUR } };
};
const storedReminder = (key: string): Reminder => {
  const start = Date.now() + 2 * HOUR;
  return { id: `${key}@${start}`, channelKey: key, channelName: key, title: `Show on ${key}`, start, stop: start + HOUR, leadMinutes: 5, status: 'scheduled', createdAt: 1 } as Reminder;
};

const reloadAll = () => { library.reload(); mediaLists.reload(); reminders.reload(); sportsFollows.reload(); seriesTracks.reload(); };
const kidProfile = async () => {
  await setParentalPin(PIN);
  return saveProfile({ name: 'Kid', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
};
const adultProfile = () => saveProfile({ name: 'Ana', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
const raw = (key: string) => localStorage.getItem(key);

/** Main's data in every per-profile store. */
function fillMain() {
  library.toggleFavoriteChannel('src:rtp1');
  library.toggleFavoriteMedia('xtvod:1');
  library.saveProgress('xtvod:2', 600, 6000);
  library.markChannelWatched('src:sic');
  library.markWatched('xtep:1', true);
  mediaLists.create('Fim de semana', 'xtvod:3');
  sportsFollows.follow('team', 'FC Porto');
  reminders.add(programme('src:rtp1'));
  seriesTracks.remember('xtseries:9', 'audio', { language: 'por' });
}

function expectEmpty() {
  const lib = library.get();
  expect(lib.favoriteChannels).toEqual([]);
  expect(lib.favoriteMedia).toEqual([]);
  expect(lib.progress).toEqual({});
  expect(lib.recentChannels).toEqual([]);
  expect(lib.watched).toEqual({});
  expect(mediaLists.get().lists).toEqual([]);
  expect(sportsFollows.get().items).toEqual([]);
  expect(reminders.list()).toEqual([]);
  expect(seriesTracks.all()).toEqual({});
}

beforeEach(() => { localStorage.clear(); _resetProfiles(); resetParentalSession(); reloadAll(); });
afterEach(() => { delete window.NexusAndroid; });

describe('per-profile library data — upgrade', () => {
  it('existing data is the main profile\'s, read from the same keys and left byte-for-byte untouched', () => {
    const stored = {
      [LIBRARY_KEY]: JSON.stringify({ favoriteChannels: ['src:rtp1'], favoriteMedia: ['xtvod:1'], recentChannels: ['src:sic'], progress: { 'xtvod:2': { position: 600, duration: 6000, updatedAt: 5 } } }),
      [MEDIA_LISTS_KEY]: JSON.stringify({ version: 1, lists: [{ id: 'l_1', name: 'Fim de semana', items: ['xtvod:3'], createdAt: 1, updatedAt: 2 }] }),
      [SPORTS_FOLLOWS_KEY]: JSON.stringify({ version: 1, items: [{ kind: 'team', name: 'FC Porto', key: 'x', addedAt: 3 }] }),
      [SERIES_TRACKS_KEY]: JSON.stringify({ 'xtseries:9': { audio: { language: 'por' }, updatedAt: 4 } }),
    };
    for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
    reloadAll();
    expect(parental().profile.id).toBe(MAIN_PROFILE_ID);
    expect(library.get().favoriteChannels).toEqual(['src:rtp1']);
    expect(library.get().progress['xtvod:2']).toMatchObject({ position: 600 });
    expect(mediaLists.get().lists[0]).toMatchObject({ name: 'Fim de semana', items: ['xtvod:3'] });
    expect(sportsFollows.isFollowed('team', 'Porto')).toBe(true);
    expect(seriesTracks.get('xtseries:9')?.audio).toEqual({ language: 'por' });
    for (const [k, v] of Object.entries(stored)) expect(raw(k)).toBe(v); // reading never rewrites (no migration)
    expect(Object.keys(localStorage).filter((k) => k.includes('.p.'))).toEqual([]); // no derived key for main
  });

  it('every per-profile store is covered by deletion and pruning', () => {
    for (const k of [LIBRARY_KEY, MEDIA_LISTS_KEY, REMINDERS_KEY, SPORTS_FOLLOWS_KEY, SERIES_TRACKS_KEY, 'nexus.reminders.notified.v1']) expect(PROFILE_DATA_KEYS).toContain(k);
    expect(profileKey(LIBRARY_KEY, MAIN_PROFILE_ID)).toBe(LIBRARY_KEY);
    expect(profileKey(LIBRARY_KEY, 'p-1')).toBe(`${LIBRARY_KEY}.p.p-1`);
  });
});

describe('per-profile library data — isolation and switching', () => {
  it('a new child profile starts empty and never sees the main profile\'s history, favourites, lists, follows or reminders', async () => {
    fillMain();
    const before = Object.fromEntries([LIBRARY_KEY, MEDIA_LISTS_KEY, SPORTS_FOLLOWS_KEY, REMINDERS_KEY, SERIES_TRACKS_KEY].map((k) => [k, raw(k)]));
    const kid = await kidProfile();
    expect((await switchToProfile(kid.id)).ok).toBe(true);
    expectEmpty();

    // The child's own activity goes to its own keys only.
    library.toggleFavoriteChannel('src:kids');
    library.saveProgress('xtvod:kids', 300, 3000);
    mediaLists.create('Desenhos');
    sportsFollows.follow('team', 'Benfica');
    reminders.add(programme('src:kids'));
    seriesTracks.remember('xtseries:kids', 'subtitle', { off: true });
    expect(JSON.parse(raw(profileKey(LIBRARY_KEY, kid.id))!).favoriteChannels).toEqual(['src:kids']);
    expect(JSON.parse(raw(profileKey(MEDIA_LISTS_KEY, kid.id))!).lists[0].name).toBe('Desenhos');
    expect(JSON.parse(raw(profileKey(SPORTS_FOLLOWS_KEY, kid.id))!).items[0].name).toBe('Benfica');
    expect(JSON.parse(raw(profileKey(REMINDERS_KEY, kid.id))!)[0].channelKey).toBe('src:kids');
    expect(JSON.parse(raw(profileKey(SERIES_TRACKS_KEY, kid.id))!)['xtseries:kids']).toBeTruthy();
    for (const [k, v] of Object.entries(before)) expect(raw(k)).toBe(v); // main's keys untouched

    // Back to main (PIN): main's data, none of the child's.
    expect((await switchToProfile(MAIN_PROFILE_ID, PIN)).ok).toBe(true);
    expect(library.get().favoriteChannels).toEqual(['src:rtp1']);
    expect(library.get().progress['xtvod:2']).toBeTruthy();
    expect(library.get().progress['xtvod:kids']).toBeUndefined();
    expect(mediaLists.get().lists.map((l) => l.name)).toEqual(['Fim de semana']);
    expect(sportsFollows.isFollowed('team', 'Benfica')).toBe(false);
    expect(reminders.list().map((r) => r.channelKey)).toEqual(['src:rtp1']);
    expect(seriesTracks.get('xtseries:kids')).toBeUndefined();
  });

  it('two adult profiles keep separate data', async () => {
    fillMain();
    const ana = adultProfile();
    await switchToProfile(ana.id);
    expectEmpty();
    library.toggleFavoriteMedia('xtvod:ana');
    await switchToProfile(MAIN_PROFILE_ID);
    expect(library.get().favoriteMedia).toEqual(['xtvod:1']);
    await switchToProfile(ana.id);
    expect(library.get().favoriteMedia).toEqual(['xtvod:ana']);
  });

  it('a write right after a switch by any path lands in the new profile\'s key and carries nothing of the previous one', async () => {
    fillMain();
    const ana = adultProfile();
    const mainLibrary = raw(LIBRARY_KEY);
    await switchProfile(ana.id); // not through the UI wrapper: no explicit reload
    library.toggleFavoriteChannel('src:ana');
    mediaLists.create('Ana');
    sportsFollows.follow('athlete', 'Rosa Mota');
    expect(JSON.parse(raw(profileKey(LIBRARY_KEY, ana.id))!)).toMatchObject({ favoriteChannels: ['src:ana'], favoriteMedia: [], progress: {}, recentChannels: [] });
    expect(JSON.parse(raw(profileKey(MEDIA_LISTS_KEY, ana.id))!).lists.map((l: { name: string }) => l.name)).toEqual(['Ana']);
    expect(JSON.parse(raw(profileKey(SPORTS_FOLLOWS_KEY, ana.id))!).items).toHaveLength(1);
    expect(raw(LIBRARY_KEY)).toBe(mainLibrary);
  });

  it('native player events are recorded for the profile active when the page receives them', async () => {
    const ana = adultProfile();
    await switchToProfile(ana.id);
    expect(receiveNativeProgress(JSON.stringify({ key: 'xtvod:7', positionMs: 600_000, durationMs: 6_000_000 }))).toBe(true);
    expect(JSON.parse(raw(profileKey(LIBRARY_KEY, ana.id))!).progress['xtvod:7'].position).toBe(600);
    expect(raw(LIBRARY_KEY)).toBeNull();
  });

  it('while the stored profiles cannot be read, nothing is shown and nothing is written over any profile\'s data', () => {
    fillMain();
    const mainLibrary = raw(LIBRARY_KEY);
    localStorage.setItem('nexus.parental.profiles.v1', '{"profiles":[{"id":1}]');
    resetParentalSession();
    expect(parental().profilesUnreadable).toBe(true);
    expectEmpty();
    library.toggleFavoriteChannel('src:x'); // memory only
    expect(library.get().favoriteChannels).toEqual(['src:x']);
    expect(raw(LIBRARY_KEY)).toBe(mainLibrary);
    expect(Object.keys(localStorage).filter((k) => k.includes('.p.'))).toEqual([]);
  });
});

describe('per-profile library data — incognito', () => {
  it('incognito in a second adult profile records no history, progress or track memory in that profile\'s keys', async () => {
    const ana = adultProfile();
    await switchToProfile(ana.id);
    expect(setIncognito(true)).toBe(true);
    library.saveProgress('xtvod:1', 600, 6000);
    library.saveProgress('xtvod:2', 5990, 6000);
    library.markChannelWatched('src:rtp1');
    expect(seriesTracks.remember('xtseries:1', 'audio', { language: 'eng' })).toBe(false);
    receiveNativeProgress(JSON.stringify({ key: 'xtvod:3', positionMs: 600_000, durationMs: 6_000_000 }));
    expect(raw(profileKey(LIBRARY_KEY, ana.id))).toBeNull();
    expect(raw(profileKey(SERIES_TRACKS_KEY, ana.id))).toBeNull();
    expect(library.get().progress).toEqual({});
    expect(library.get().recentChannels).toEqual([]);
    expect(raw(LIBRARY_KEY)).toBeNull(); // and nothing leaked into main
    setIncognito(false);
  });
});

describe('per-profile library data — reminders', () => {
  it('the shell schedules only the active profile\'s reminders, again on every switch', async () => {
    const remindersSchedule = vi.fn((_json: string) => true);
    window.NexusAndroid = { play: () => true, version: () => 't', remindersSchedule };
    const scheduled = () => (JSON.parse(remindersSchedule.mock.calls.at(-1)![0]) as { channelKey?: string; id?: string }[]);
    reminders.add(programme('src:adult-film'));
    expect(scheduled()).toHaveLength(1);
    const kid = await kidProfile();
    await switchToProfile(kid.id);
    expect(scheduled()).toEqual([]); // the child does not get the adult's reminder
    reminders.add(programme('src:cartoons'));
    expect(JSON.stringify(scheduled())).toContain('src:cartoons');
    expect(JSON.stringify(scheduled())).not.toContain('src:adult-film');
    await switchToProfile(MAIN_PROFILE_ID, PIN);
    expect(JSON.stringify(scheduled())).toContain('src:adult-film');
    expect(JSON.stringify(scheduled())).not.toContain('src:cartoons');
  });

  it('leaves the shell\'s alarms alone while the profiles cannot be read', () => {
    const remindersSchedule = vi.fn((_json: string) => true);
    window.NexusAndroid = { play: () => true, version: () => 't', remindersSchedule };
    localStorage.setItem('nexus.parental.profiles.v1', 'garbage');
    resetParentalSession();
    expect(syncNativeReminders()).toBe(false);
    expect(remindersSchedule).not.toHaveBeenCalled();
  });
});

describe('per-profile library data — deletion and pruning', () => {
  it('deleting a profile removes its keys; other profiles and main keep theirs', async () => {
    fillMain();
    const kid = await kidProfile();
    const ana = adultProfile();
    for (const p of [kid, ana]) {
      await switchToProfile(p.id, PIN);
      library.toggleFavoriteChannel(`src:${p.id}`);
      mediaLists.create(p.name);
      reminders.add(programme(`src:${p.id}`));
    }
    await switchToProfile(MAIN_PROFILE_ID, PIN);
    const mainKeys = Object.fromEntries(PROFILE_DATA_KEYS.map((k) => [k, raw(k)]));
    removeProfile(kid.id);
    for (const base of PROFILE_DATA_KEYS) expect(raw(profileKey(base, kid.id))).toBeNull();
    expect(raw(profileKey(LIBRARY_KEY, ana.id))).not.toBeNull();
    for (const [k, v] of Object.entries(mainKeys)) expect(raw(k)).toBe(v);
  });

  it('deleting the active profile loads the profile that takes over', async () => {
    fillMain();
    const ana = adultProfile();
    await switchToProfile(ana.id);
    library.toggleFavoriteChannel('src:ana');
    removeProfile(ana.id);
    expect(parental().profile.id).toBe(MAIN_PROFILE_ID);
    expect(library.get().favoriteChannels).toEqual(['src:rtp1']);
    expect(raw(profileKey(LIBRARY_KEY, ana.id))).toBeNull();
  });

  it('pruning drops derived keys of profiles that no longer exist, never the main profile\'s keys', () => {
    fillMain();
    const ana = adultProfile();
    localStorage.setItem(profileKey(LIBRARY_KEY, 'p-gone'), '{}');
    localStorage.setItem(profileKey(REMINDERS_KEY, 'p-gone'), '[]');
    localStorage.setItem(profileKey(LIBRARY_KEY, ana.id), '{}');
    localStorage.setItem('nexus.library.v1.backup', 'unrelated');
    expect(pruneProfileData([MAIN_PROFILE_ID, ana.id])).toBe(2);
    expect(raw(profileKey(LIBRARY_KEY, 'p-gone'))).toBeNull();
    expect(raw(profileKey(LIBRARY_KEY, ana.id))).toBe('{}');
    expect(raw(LIBRARY_KEY)).not.toBeNull();
    expect(raw('nexus.library.v1.backup')).toBe('unrelated');
    expect(pruneProfileData([])).toBe(0); // no valid list: nothing pruned
  });
});

describe('per-profile library data — backup', () => {
  const roundTrip = async () => openBackup(parseBackup(JSON.stringify(await createBackup())));

  it('a backup made before profiles had their own data restores into the main profile, never the active one', async () => {
    const old = JSON.stringify({ format: 'nexus-backup', version: 1, createdAt: '2025-01-01T00:00:00Z', app: 'PIPO 1.3', parts: {
      library: { version: 2, favoriteChannels: ['src:old'], favoriteMedia: [], recentChannels: [], progress: {}, watched: {} },
      lists: { version: 1, lists: [{ id: 'l_old', name: 'Antiga', items: ['xtvod:1'], createdAt: 1, updatedAt: 1 }] },
      sports: { version: 1, items: [{ kind: 'team', name: 'Sporting', key: 'sporting', addedAt: 1 }] },
      reminders: [storedReminder('src:old')],
      seriesTracks: { 'xtseries:1': { audio: { language: 'por' }, updatedAt: 1 } },
    } });
    const ana = adultProfile();
    await switchToProfile(ana.id);
    const r = await restoreBackup(await openBackup(parseBackup(old)), { mode: 'merge', parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(r.skippedProfiles).toEqual([]);
    expectEmpty(); // the active (second) profile got nothing
    expect(raw(profileKey(LIBRARY_KEY, ana.id))).toBeNull();
    await switchToProfile(MAIN_PROFILE_ID);
    expect(library.get().favoriteChannels).toEqual(['src:old']);
    expect(mediaLists.get().lists.map((l) => l.name)).toEqual(['Antiga']);
    expect(sportsFollows.isFollowed('team', 'Sporting')).toBe(true);
    expect(reminders.list().map((r2: Reminder) => r2.channelKey)).toEqual(['src:old']);
    expect(seriesTracks.get('xtseries:1')).toBeTruthy();
  });

  it('a new backup carries every profile\'s data by id and restores each into its own profile', async () => {
    fillMain();
    const kid = await kidProfile();
    await switchToProfile(kid.id);
    library.toggleFavoriteChannel('src:kids');
    mediaLists.create('Desenhos', 'xtvod:kids');
    sportsFollows.follow('team', 'Benfica');
    reminders.add(programme('src:kids'));
    await switchToProfile(MAIN_PROFILE_ID, PIN);
    const content = await roundTrip();
    expect(Object.keys((content.profileData as { profiles: object }).profiles)).toEqual([kid.id]);
    expect(previewBackup(content).find((p) => p.part === 'profileData')?.summary.counts).toMatchObject({ favoriteChannels: 1, lists: 1, follows: 1, reminders: 1 });
    expect((content.library as { favoriteChannels: string[] }).favoriteChannels).toEqual(['src:rtp1']); // main only

    // Same device, data lost: everything comes back where it belongs.
    for (const k of Object.keys(localStorage)) if (PROFILE_DATA_KEYS.some((b) => k.startsWith(b))) localStorage.removeItem(k);
    reloadAll();
    const r = await restoreBackup(content, { mode: 'merge', parentalAuthorised: true });
    expect(r.failed).toEqual([]);
    expect(r.skippedProfiles).toEqual([]);
    expect(library.get().favoriteChannels).toEqual(['src:rtp1']);
    expect(mediaLists.get().lists.map((l) => l.name)).toEqual(['Fim de semana']);
    await switchToProfile(kid.id);
    expect(library.get().favoriteChannels).toEqual(['src:kids']);
    expect(mediaLists.get().lists.map((l) => l.name)).toEqual(['Desenhos']);
    expect(sportsFollows.isFollowed('team', 'Benfica')).toBe(true);
    expect(sportsFollows.isFollowed('team', 'FC Porto')).toBe(false);
    expect(reminders.list().map((x) => x.channelKey)).toEqual(['src:kids']);
  });

  it('a backup of a profile restored on a device without it: child profile recreated by the parental part gets its data', async () => {
    const kid = await kidProfile();
    await switchToProfile(kid.id);
    library.toggleFavoriteChannel('src:kids');
    await switchToProfile(MAIN_PROFILE_ID, PIN);
    const content = await roundTrip();
    localStorage.removeItem(profileKey(LIBRARY_KEY, kid.id));
    _resetProfiles(); // the profile is gone; the device keeps its PIN
    const r = await restoreBackup(content, { mode: 'merge', parentalAuthorised: true });
    expect(r.failed).toEqual([]);
    expect(r.skippedProfiles).toEqual([]);
    expect(JSON.parse(raw(profileKey(LIBRARY_KEY, kid.id))!).favoriteChannels).toEqual(['src:kids']);
    expect(library.get().favoriteChannels).toEqual([]); // main untouched
  });

  it('data of a profile that does not exist on this device is skipped and reported, never merged into main', async () => {
    const text = JSON.stringify({ format: 'nexus-backup', version: 1, createdAt: '', app: '', parts: {
      library: { favoriteChannels: ['src:main'] },
      profileData: { version: 1, profiles: {
        'p-elsewhere': { library: { favoriteChannels: ['src:stranger'] }, lists: { version: 1, lists: [{ id: 'l_x', name: 'Estranha', items: [] }] } },
        main: { library: { favoriteChannels: ['src:sneaky'] } },
      } },
    } });
    const r = await restoreBackup(await openBackup(parseBackup(text)), { mode: 'merge', parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(r.skippedProfiles).toEqual(['p-elsewhere']);
    expect(library.get().favoriteChannels).toEqual(['src:main']);
    expect(mediaLists.get().lists).toEqual([]);
    expect(Object.keys(localStorage).filter((k) => k.includes('.p.'))).toEqual([]);
  });

  it('replace only replaces the profiles in the backup; a device with only the main profile writes no profileData part', async () => {
    expect('profileData' in (await roundTrip())).toBe(false);
    const ana = adultProfile();
    const bea = saveProfile({ name: 'Bea', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchToProfile(ana.id);
    library.toggleFavoriteChannel('src:ana-old');
    const content = await roundTrip();
    library.toggleFavoriteChannel('src:ana-old'); // off
    library.toggleFavoriteChannel('src:ana-new');
    await switchToProfile(bea.id);
    library.toggleFavoriteChannel('src:bea');
    // Bea was in the backup (with nothing): replace takes the backup's (empty) library for her too.
    await restoreBackup(content, { mode: 'replace', parts: ['profileData'], parentalAuthorised: false });
    expect(library.get().favoriteChannels).toEqual([]);
    await switchToProfile(ana.id);
    expect(library.get().favoriteChannels).toEqual(['src:ana-old']);
  });

  it('encrypted backups carry the other profiles\' data inside the encrypted payload', async () => {
    const ana = adultProfile();
    await switchToProfile(ana.id);
    library.toggleFavoriteChannel('src:secret-ana');
    const file = await createBackup({ password: 'correct horse' });
    expect(JSON.stringify(file)).not.toContain('secret-ana');
    const content = await openBackup(parseBackup(JSON.stringify(file)), 'correct horse');
    expect(JSON.stringify(content.profileData)).toContain('secret-ana');
  }, 20_000);
});
