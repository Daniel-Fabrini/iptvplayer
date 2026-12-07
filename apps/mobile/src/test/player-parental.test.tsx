import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { EpgIndex, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { _resetProfiles, saveProfile, setParentalPin, switchProfile } from '../state/parentalPin';

const mp4 = (id: string) => `https://cdn.example/${id}.mp4`;
const repoOf = (media: MediaItem[]): ContentRepository => ({ channels: async () => [], epg: async () => EpgIndex.EMPTY, media: async () => media });

const adultFilm: MediaItem = { id: 'x1', kind: 'movie', title: 'Late Film', year: 2020, genres: ['Adult'], synopsis: '', url: mp4('x1') };
const show: MediaItem = {
  id: 's1', kind: 'series', title: 'Show', year: 2020, genres: ['Drama'], synopsis: '',
  episodes: [1, 2, 3].map((n) => ({ id: `s1e${n}`, season: 1, episode: n, title: `Ep ${n}`, durationSec: 60, url: mp4(`s1e${n}`) })),
};

afterEach(() => { _resetProfiles(); });

describe('player: parental controls on film routes', () => {
  it('an adult film opened by its address asks for the PIN, and a child profile can never play it', async () => {
    renderApp(`/player/movie/${adultFilm.id}`, repoOf([adultFilm]));
    expect(await screen.findByRole('dialog', { name: /protected/i })).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
  });

  it('a child profile gets a final refusal (no PIN form) for adult films', async () => {
    await setParentalPin('246810');
    saveProfile({ id: 'kid', name: 'Kid', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    expect((await switchProfile('kid')).ok).toBe(true);
    renderApp(`/player/movie/${adultFilm.id}`, repoOf([adultFilm]));
    expect(await screen.findByText(/not available in this profile|isn't available/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /protected/i })).toBeNull();
  });
});

describe('player: next episode', () => {
  it('moves to the next episode once, not two episodes ahead', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { router } = renderApp('/player/episode/s1e1', repoOf([show]));
      const video = await waitFor(() => { const v = document.querySelector('video'); if (!v) throw new Error('no video'); return v; });
      // The engine binds to the <video> in an effect: fire until it has seen the end.
      await waitFor(() => { act(() => { fireEvent(video, new Event('ended')); }); expect(screen.getByText(/Next episode in/)).toBeInTheDocument(); });
      for (let i = 0; i < 7; i++) await act(async () => { vi.advanceTimersByTime(1000); });
      await waitFor(() => expect(router.state.location.pathname).toBe('/player/episode/s1e2'));
      // Episode 2 is loading/playing: no countdown, and it stays on episode 2.
      for (let i = 0; i < 8; i++) await act(async () => { vi.advanceTimersByTime(1000); });
      expect(router.state.location.pathname).toBe('/player/episode/s1e2');
      expect(screen.queryByText(/Next episode in/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
