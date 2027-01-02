import { MAX_ONLINE_SUBTITLES, ONLINE_SUBTITLES_KEY, onlineSubtitleChoices, receiveSubtitleChoice, sanitizeOnlineSubtitles } from './onlineSubtitles';
import { setIncognito } from './incognito';
import { _resetProfiles, saveProfile } from './parentalPin';
import { switchToProfile } from './profileSession';
import { PROFILE_DATA_KEYS, profileKey } from './profileScope';
import { installNativeHooks } from '../native/bridge';

/** The online subtitle chosen per film / episode: per profile, reported by the native player, never while incognito. */
const stored = (k = ONLINE_SUBTITLES_KEY) => JSON.parse(localStorage.getItem(k) ?? 'null');
const pick = { fileId: 123, language: 'pt-br', release: 'Matrix.1999', format: 'srt' as const };

beforeEach(() => { _resetProfiles(); onlineSubtitleChoices.reload(); });

describe('onlineSubtitleChoices', () => {
  it('remembers the subtitle chosen per item and forgets it when subtitles are turned off', () => {
    expect(PROFILE_DATA_KEYS).toContain(ONLINE_SUBTITLES_KEY);
    installNativeHooks();
    expect(window.__nexusSubtitleChoice).toBeTypeOf('function');
    window.__nexusSubtitleChoice!(JSON.stringify({ item: 'xtvod:1', ...pick }));
    expect(onlineSubtitleChoices.get('xtvod:1')).toMatchObject(pick);
    expect(stored()['xtvod:1']).toMatchObject(pick);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'xtvod:1', off: true }))).toBe(true);
    expect(onlineSubtitleChoices.get('xtvod:1')).toBeUndefined();
  });

  it('refuses invalid reports', () => {
    expect(receiveSubtitleChoice('nope')).toBe(false);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'x', fileId: -1, language: 'pt-br', format: 'srt' }))).toBe(false);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'x', fileId: 1, language: 'klingon', format: 'srt' }))).toBe(false);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'x', fileId: 1, language: 'en', format: 'ass' }))).toBe(false);
    expect(sanitizeOnlineSubtitles({ a: { fileId: 1, language: 'EN', format: 'vtt', at: 5 }, b: 'x' })).toEqual({ a: { fileId: 1, language: 'en', format: 'vtt', at: 5 } });
    const many = Object.fromEntries(Array.from({ length: MAX_ONLINE_SUBTITLES + 5 }, (_, i) => [`k${i}`, { ...pick, at: i }]));
    expect(Object.keys(sanitizeOnlineSubtitles(many))).toHaveLength(MAX_ONLINE_SUBTITLES);
  });

  it('is kept per viewer profile', async () => {
    onlineSubtitleChoices.remember('xtvod:1', pick, 1);
    const ana = saveProfile({ name: 'Ana', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchToProfile(ana.id);
    expect(onlineSubtitleChoices.get('xtvod:1')).toBeUndefined();
    onlineSubtitleChoices.remember('xtvod:1', { ...pick, fileId: 9 }, 2);
    expect(stored(profileKey(ONLINE_SUBTITLES_KEY, ana.id))['xtvod:1'].fileId).toBe(9);
    expect(stored()['xtvod:1'].fileId).toBe(123);
  });

  it('incognito: nothing is remembered or forgotten', () => {
    onlineSubtitleChoices.remember('xtvod:1', pick, 1);
    const before = localStorage.getItem(ONLINE_SUBTITLES_KEY);
    expect(setIncognito(true)).toBe(true);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'xtvod:2', ...pick }))).toBe(false);
    expect(receiveSubtitleChoice(JSON.stringify({ item: 'xtvod:1', off: true }))).toBe(false);
    expect(localStorage.getItem(ONLINE_SUBTITLES_KEY)).toBe(before);
  });
});
