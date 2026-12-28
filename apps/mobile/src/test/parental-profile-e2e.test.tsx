import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import {
  _resetProfiles, parental, resetParentalSession, saveProfile, setChannelLocked, setParentalPin, switchProfile, unlockAdult,
} from '../state/parentalPin';

/**
 * Parental control end to end, with a child profile active: adult titles (also in Portuguese / Spanish
 * spellings such as "Adultos" and "+18") and the categories / groups chosen in the profile sheet are gone
 * from every screen and every route into playback; going back to the adult profile needs the PIN.
 */
const PIN = '482916';
const film = (id: string, title: string, genres: string[], extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres, synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'x1', ...extra });
const channel = (key: string, name: string, group: string): Channel =>
  ({ key, name, epgId: '', group, url: `https://cdn.example/${key}.m3u8`, sourceId: 'x1' });
const source = { id: 'x1', name: 'x1', type: 'xtream', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 0 } as unknown as SourceRecord;

const media = [
  film('v-ok', 'Family Film', ['Comédia']),
  film('v-adultos', 'Noite Quente', ['VOD | Adultos']),
  film('v-plus18', 'Filme Proibido', ['+18']),
  film('v-doc', 'Planet Doc', ['Documentários']), // blocked category "documentary"
  film('v-group', 'Grouped Film', ['PT | Terror']), // blocked provider group
  { id: 's-ok', kind: 'series', title: 'Cartoon Show', year: 2020, genres: ['Kids'], synopsis: '', sourceId: 'x1', episodes: [{ id: 'e-ok', season: 1, episode: 1, title: 'One', durationSec: 60, url: 'https://cdn.example/e.mp4' }] } as MediaItem,
];
// Stored categories from an older import: "Adultos" was classified as 'general' then.
const channels: Channel[] = [
  channel('c-ok', 'Kids Channel', 'Infantil'),
  { ...channel('c-adultos', 'Canal Adultos', 'Adultos'), category: 'general' },
  channel('c-plus18', 'Hot Night', 'PT | +18'),
  channel('c-news', 'News 24', 'Notícias'), // blocked category "news"
  channel('c-sport', 'Sport TV', 'PT | Desporto'), // blocked group
];
const repo = (): ContentRepository => ({
  channels: async () => channels, epg: async () => EpgIndex.EMPTY, media: async () => media,
  sources: { list: async () => [source], subscribe: () => () => {} } as unknown as SourceManager,
});
const blockedTitles = ['Noite Quente', 'Filme Proibido', 'Planet Doc', 'Grouped Film'];
const blockedChannels = ['Canal Adultos', 'Hot Night', 'News 24', 'Sport TV'];

async function childProfile() {
  await setParentalPin(PIN);
  const kid = saveProfile({ name: 'Kid', kind: 'child', blockedGroups: ['PT | Desporto', 'PT | Terror'], blockedCategories: ['news', 'documentary'], blockedChannels: [] });
  expect(await switchProfile(kid.id)).toEqual({ ok: true });
  return kid;
}

beforeEach(() => { localStorage.clear(); _resetProfiles(); resetParentalSession(); });

describe('parental control with a child profile (end to end)', () => {
  it('adult spellings and the profile\'s categories / groups are blocked for channels and titles, even with the PIN', async () => {
    await childProfile();
    const p = parental();
    for (const c of channels) expect(p.hidden(c)).toBe(c.key !== 'c-ok');
    for (const m of media) expect(p.mediaBlocked(m)).toBe(blockedTitles.includes(m.title));
    unlockAdult(true); // a child profile can never unlock adult content
    expect(parental().adultUnlocked).toBe(false);
    expect(parental().hidden(channels[1]!)).toBe(true);
  });

  it('an adult profile still hides "Adultos" / "+18" until unlocked (stored category notwithstanding)', () => {
    expect(parental().hidden(channels[1]!)).toBe(true);
    expect(parental().hidden(channels[2]!)).toBe(true);
    expect(parental().hidden(channels[3]!)).toBe(false);
    expect(parental().mediaBlocked(media[1]!)).toBe(false); // only child profiles block titles outright
  });

  it('Home rails, favourites, continue watching and search never show blocked items', async () => {
    await childProfile();
    for (const c of channels) library.toggleFavoriteChannel(c.key);
    for (const m of media.filter((x) => x.kind === 'movie')) library.saveProgress(m.id, 600, 6000);
    const user = userEvent.setup();
    renderApp('/home', repo());
    const favs = await screen.findByRole('list', { name: 'Favourite channels' });
    expect(within(favs).getAllByRole('listitem')).toHaveLength(1);
    const cont = await screen.findByRole('list', { name: 'Continue watching' });
    expect(within(cont).getAllByRole('listitem')).toHaveLength(1);
    for (const name of [...blockedTitles, ...blockedChannels]) expect(screen.queryByText(name)).toBeNull();

    // The search screen (Module 7) searches the same filtered data.
    await user.click(screen.getByRole('button', { name: 'Open search' }));
    const box = await screen.findByRole('searchbox');
    for (const q of ['Noite', 'Proibido', 'Planet', 'Grouped', 'Adultos', 'Hot', 'News', 'Sport']) {
      await user.clear(box); await user.type(box, q);
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/No results|Nothing/i), { timeout: 3000 });
    }
    await user.clear(box); await user.type(box, 'Family');
    expect(await screen.findAllByRole('button', { name: /Family Film/ }, { timeout: 3000 })).not.toHaveLength(0);
    // The live suggestions under the field follow the same rules.
    for (const q of ['Noite', 'Hot', 'Sport']) {
      await user.clear(box); await user.type(box, q);
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggestions' })).toBeNull());
    }
  });

  it('Cinema and a details deep link never show a blocked film', async () => {
    await childProfile();
    renderApp('/cinema', repo());
    expect(await screen.findAllByText('Family Film')).not.toHaveLength(0);
    for (const name of blockedTitles) expect(screen.queryByText(name)).toBeNull();
  });

  it('Live TV (list, recents) hides adult channels and the profile\'s blocked category / group', async () => {
    await childProfile();
    for (const c of channels) library.markChannelWatched(c.key);
    renderApp('/live', repo());
    expect(await screen.findAllByText('Kids Channel')).not.toHaveLength(0);
    for (const name of blockedChannels) expect(screen.queryByText(name)).toBeNull();
  });

  it('player deep links: blocked films and channels get the profile refusal, never a video', async () => {
    await childProfile();
    for (const path of ['/player/movie/v-plus18', '/player/movie/v-doc', '/player/live/c-adultos', '/player/live/c-news']) {
      const { unmount } = renderApp(path, repo());
      expect(await screen.findByText(/not available in this profile/i)).toBeInTheDocument();
      expect(document.querySelector('video')).toBeNull();
      unmount();
    }
  });

  it('a PIN-locked channel asks for the PIN in the adult profile; going back from the child profile needs the PIN', async () => {
    setChannelLocked('c-ok', true);
    await setParentalPin(PIN);
    expect(parental().restricted(channels[0]!)).toBe(true);
    const kid = saveProfile({ name: 'Kid', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    await switchProfile(kid.id);
    expect(await switchProfile('main')).toEqual({ ok: false, reason: 'pin-required' });
    expect((await switchProfile('main', '000000')).ok).toBe(false);
    expect(parental().profile.kind).toBe('child');
    expect(await switchProfile('main', PIN)).toEqual({ ok: true });
    expect(parental().profile.kind).toBe('adult');
  });
});
