import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EpgIndex, type Channel, type MediaItem, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';
import { library } from '../state/library';
import { _resetProfiles, MAIN_PROFILE_ID, saveProfile, setParentalPin, switchProfile } from '../state/parentalPin';
import { switchToProfile } from '../state/profileSession';

const PIN = '482916';
const film = (id: string, title: string): MediaItem =>
  ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', url: `https://cdn.example/${id}.mp4`, sourceId: 'x1' });
const channel = (key: string, name: string): Channel =>
  ({ key, name, epgId: '', group: 'Generalistas', url: `https://cdn.example/${key}.m3u8`, sourceId: 'x1' });
const repo = (): ContentRepository => ({
  channels: async () => [channel('x1:rtp1', 'RTP 1'), channel('x1:panda', 'Panda')],
  epg: async () => EpgIndex.EMPTY,
  media: async () => [film('xtvod:1', 'Night Harbour'), film('xtvod:2', 'Little Fox')],
  sources: { list: async () => [{ id: 'x1', name: 'x1', type: 'xtream', enabled: true, status: 'ok', authorization: { level: 'declared' }, createdAt: 0, channelCount: 2 } as unknown as SourceRecord], subscribe: () => () => {} } as unknown as SourceManager,
});
const rail = (name: string) => screen.queryByRole('list', { name });

beforeEach(() => { _resetProfiles(); });

describe('Home follows the active profile (per-profile library)', () => {
  it('continue watching and favourites belong to the profile: a new child profile sees none of main\'s, and back again', async () => {
    library.toggleFavoriteChannel('x1:rtp1');
    library.saveProgress('xtvod:1', 600, 6000);
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Kid', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    renderApp('/home', repo());
    expect(within(await screen.findByRole('list', { name: 'Continue watching' })).getByRole('button', { name: /^Night Harbour/ })).toBeInTheDocument();
    expect(within(rail('Favourite channels')!).getByRole('button', { name: /^RTP 1/ })).toBeInTheDocument();

    await act(async () => { expect((await switchToProfile(kid.id)).ok).toBe(true); });
    await waitFor(() => expect(rail('Continue watching')).toBeNull());
    expect(rail('Favourite channels')).toBeNull();

    // The child's own favourite and progress show up for the child only.
    act(() => { library.toggleFavoriteChannel('x1:panda'); library.saveProgress('xtvod:2', 300, 6000); });
    expect(within(await screen.findByRole('list', { name: 'Favourite channels' })).getByRole('button', { name: /^Panda/ })).toBeInTheDocument();
    expect(within(rail('Continue watching')!).queryByRole('button', { name: /^Night Harbour/ })).toBeNull();

    await act(async () => { expect((await switchToProfile(MAIN_PROFILE_ID, PIN)).ok).toBe(true); });
    await waitFor(() => expect(within(rail('Favourite channels')!).queryByRole('button', { name: /^Panda/ })).toBeNull());
    expect(within(rail('Favourite channels')!).getByRole('button', { name: /^RTP 1/ })).toBeInTheDocument();
    expect(within(rail('Continue watching')!).getByRole('button', { name: /^Night Harbour/ })).toBeInTheDocument();
    expect(within(rail('Continue watching')!).queryByRole('button', { name: /^Little Fox/ })).toBeNull();
  });

  it('re-renders with the new profile\'s data even when the profile changes outside the UI wrapper', async () => {
    library.saveProgress('xtvod:1', 600, 6000);
    const ana = saveProfile({ name: 'Ana', kind: 'adult', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    renderApp('/home', repo());
    expect(await screen.findByRole('list', { name: 'Continue watching' })).toBeInTheDocument();
    await act(async () => { await switchProfile(ana.id); });
    await waitFor(() => expect(rail('Continue watching')).toBeNull());
  });
});

describe('restoring a backup with data of a profile this device does not have', () => {
  it('says how many profiles were not restored, and restores main\'s data into main only', async () => {
    const text = JSON.stringify({ format: 'nexus-backup', version: 1, createdAt: '2026-01-01T00:00:00Z', app: 'PIPO', parts: {
      library: { favoriteChannels: ['fav-main'] },
      profileData: { version: 1, profiles: { 'p-other-device': { library: { favoriteChannels: ['fav-other'] } } } },
    } });
    const user = userEvent.setup();
    renderApp('/settings/backup');
    await user.upload(await screen.findByTestId('backup-file'), new File([text], 'b.json', { type: 'application/json' }));
    expect(await screen.findByText('Other profiles: favourites, history, lists and reminders')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('The data of 1 profile that does not exist on this device was not restored.')).toBeInTheDocument();
    expect(library.get().favoriteChannels).toEqual(['fav-main']);
  });
});
