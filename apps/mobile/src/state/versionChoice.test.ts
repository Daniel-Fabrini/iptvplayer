import type { MediaItem, MediaVersion } from '@nexus/core';
import { renderHook, act } from '@testing-library/react';
import { MAX_VERSION_CHOICES, VERSION_CHOICE_KEY, sanitizeVersionChoices, useVersionChoices, versionChoices } from './versionChoice';
import { endIncognito, setIncognito } from './incognito';
import { _resetProfiles, saveProfile } from './parentalPin';
import { switchToProfile } from './profileSession';
import { PROFILE_DATA_KEYS, profileKey } from './profileScope';
import { createBackup, previewBackup } from './backup';

/** The language version chosen per title: per profile, never written while incognito, sane on damaged records. */
const item = (id: string): MediaItem => ({ id, kind: 'movie', title: id, year: 0, genres: [], synopsis: '' });
const version = (id: string, lang: MediaVersion['lang'], quality?: string): MediaVersion => ({ item: item(id), lang, ...(quality ? { quality } : {}) });
const KEY = 'movie:filme:y2019';
const stored = (k = VERSION_CHOICE_KEY) => JSON.parse(localStorage.getItem(k) ?? 'null');

beforeEach(() => { _resetProfiles(); versionChoices.reload(); });

describe('versionChoices', () => {
  it('remembers the version chosen per title, by id, language and quality', () => {
    versionChoices.remember(KEY, version('xtvod:3', 'sub', '4K'), 42);
    expect(versionChoices.get(KEY)).toEqual({ id: 'xtvod:3', lang: 'sub', quality: '4K', at: 42 });
    expect(stored()).toEqual({ [KEY]: { id: 'xtvod:3', lang: 'sub', quality: '4K', at: 42 } });
    expect(PROFILE_DATA_KEYS).toContain(VERSION_CHOICE_KEY);
  });

  it('is kept per viewer profile', async () => {
    versionChoices.remember(KEY, version('xtvod:1', 'dub'), 1);
    const ana = saveProfile({ name: 'Ana', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchToProfile(ana.id);
    expect(versionChoices.get(KEY)).toBeUndefined();
    versionChoices.remember(KEY, version('xtvod:3', 'sub'), 2);
    expect(stored(profileKey(VERSION_CHOICE_KEY, ana.id))).toEqual({ [KEY]: { id: 'xtvod:3', lang: 'sub', at: 2 } });
    expect(stored()).toEqual({ [KEY]: { id: 'xtvod:1', lang: 'dub', at: 1 } }); // the main profile's choice is untouched
  });

  it('incognito: the choice works for the session but is never written, and is forgotten when it ends', () => {
    versionChoices.remember(KEY, version('xtvod:1', 'dub'), 1);
    const before = localStorage.getItem(VERSION_CHOICE_KEY);
    expect(setIncognito(true)).toBe(true);
    const { result } = renderHook(() => useVersionChoices());
    act(() => versionChoices.remember(KEY, version('xtvod:3', 'sub'), 2));
    expect(result.current[KEY]?.id).toBe('xtvod:3');
    expect(versionChoices.get(KEY)?.id).toBe('xtvod:3');
    expect(localStorage.getItem(VERSION_CHOICE_KEY)).toBe(before);
    act(() => endIncognito());
    expect(versionChoices.get(KEY)?.id).toBe('xtvod:1');
    expect(result.current[KEY]?.id).toBe('xtvod:1');
  });

  it('normalises damaged records and keeps the newest choices', () => {
    expect(sanitizeVersionChoices({ a: { id: 'x', lang: 'dub', at: 1 }, b: { id: '', lang: 'dub' }, c: { id: 'y', lang: 'klingon' }, d: 'nope', e: { id: 'z', lang: 'sub', quality: '<script>' } }))
      .toEqual({ a: { id: 'x', lang: 'dub', at: 1 }, e: { id: 'z', lang: 'sub', at: 0 } });
    expect(sanitizeVersionChoices([1, 2])).toEqual({});
    const many = Object.fromEntries(Array.from({ length: MAX_VERSION_CHOICES + 5 }, (_, i) => [`k${i}`, { id: `v${i}`, lang: 'dub', at: i }]));
    const kept = sanitizeVersionChoices(many);
    expect(Object.keys(kept)).toHaveLength(MAX_VERSION_CHOICES);
    expect(kept.k0).toBeUndefined();
    expect(kept[`k${MAX_VERSION_CHOICES + 4}`]).toBeDefined();
  });

  it('is part of the profile\'s backup', async () => {
    versionChoices.remember(KEY, version('xtvod:3', 'sub'), 7);
    const file = await createBackup();
    expect(file.parts?.versionChoice).toEqual({ [KEY]: { id: 'xtvod:3', lang: 'sub', at: 7 } });
    expect(previewBackup(file.parts!).find((p) => p.part === 'versionChoice')?.summary.counts).toEqual({ versionChoices: 1 });
  });
});
