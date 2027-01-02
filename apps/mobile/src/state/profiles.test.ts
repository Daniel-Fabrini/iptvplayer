import type { Channel } from '@nexus/core';
import {
  _resetProfiles, deleteProfile, grantChannelPass, listProfiles, parental, resetParentalSession, saveProfile, setParentalPin, switchProfile, unlockAdult,
} from './parentalPin';

const PIN = '482916';
const ch = (key: string, group: string, name = key): Channel => ({ key, epgId: key, name, group, url: `https://x/${key}.m3u8` });
const news = ch('news', 'News');
const sports = ch('sports', 'Sports');
const adult = ch('xxx', 'Adult XXX', 'Hot TV');
const cartoons = ch('kids', 'Kids');

beforeEach(() => { localStorage.clear(); _resetProfiles(); resetParentalSession(); });

describe('viewer profiles', () => {
  it('starts with a single adult main profile and behaves as before', () => {
    expect(listProfiles()).toHaveLength(1);
    const p = parental();
    expect(p.profile.kind).toBe('adult');
    expect(p.blocked(adult)).toBe(false);
    expect(p.hidden(adult)).toBe(true); // adult channels still hidden until unlocked
    unlockAdult(true);
    expect(parental().hidden(adult)).toBe(false);
  });

  it('refuses a child profile without a PIN (the child could switch back freely)', () => {
    expect(() => saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] })).toThrow(/PIN/);
  });

  it('a child profile blocks adult content, chosen groups, categories and channels — even with the PIN', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: ['Sports'], blockedCategories: [], blockedChannels: ['news'] });
    expect(await switchProfile(kid.id)).toEqual({ ok: true });
    const p = parental();
    expect(p.profile.id).toBe(kid.id);
    for (const c of [adult, sports, news]) {
      expect(p.blocked(c)).toBe(true);
      expect(p.hidden(c)).toBe(true);
      expect(p.restricted(c)).toBe(true);
    }
    expect(p.blocked(cartoons)).toBe(false);
    // Neither the adult unlock nor a per-channel PIN pass opens them.
    unlockAdult(true);
    grantChannelPass(adult.key);
    grantChannelPass(news.key);
    expect(parental().adultUnlocked).toBe(false);
    expect(parental().restricted(adult)).toBe(true);
    expect(parental().restricted(news)).toBe(true);
  });

  it('leaving a child profile for an adult one needs the correct PIN', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchProfile(kid.id);
    expect(await switchProfile('main')).toEqual({ ok: false, reason: 'pin-required' });
    expect(await switchProfile('main', '000000')).toMatchObject({ ok: false, reason: 'wrong' });
    expect(parental().profile.id).toBe(kid.id);
    expect(await switchProfile('main', PIN)).toEqual({ ok: true });
    expect(parental().profile.kind).toBe('adult');
  });

  it('fails closed (child-like) when stored profiles are damaged', () => {
    localStorage.setItem('nexus.parental.profiles.v1', '{"profiles":[{"id":1}]');
    const p = parental();
    expect(p.profilesUnreadable).toBe(true);
    expect(p.blocked(adult)).toBe(true);
    unlockAdult(true);
    expect(parental().hidden(adult)).toBe(true);
  });

  it('keeps at least one adult profile and falls back to it when the active one is deleted', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    expect(() => deleteProfile('main')).toThrow(/adult/);
    await switchProfile(kid.id);
    deleteProfile(kid.id);
    expect(parental().profile.id).toBe('main');
  });

  it('persists the active profile across restarts (re-read from storage)', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchProfile(kid.id);
    resetParentalSession(); // app restart: session unlocks gone, stored profile remains
    expect(parental().profile.id).toBe(kid.id);
  });
});
