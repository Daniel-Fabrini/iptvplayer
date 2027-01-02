import { act, waitFor } from '@testing-library/react';
import { type Channel, type EpgIndex, type MediaItem } from '@nexus/core';
import { renderApp } from './renderApp';
import type { ContentRepository } from '../data/repository';
import { GUIDE_WAIT_MS } from '../player/PlayerScreen';

/** Device test ("demora muito para iniciar"): the player never waits long for the TV guide before opening. */
const ch = (key: string, name: string): Channel => ({ key, name, epgId: `${key}.id`, group: 'BR', country: 'BR', url: `http://h/${key}.m3u8` });
const CHANNELS = [ch('a', 'Canal A'), ch('b', 'Canal B')];

afterEach(() => { delete window.NexusAndroid; vi.useRealTimers(); });

it(`a guide still loading holds the native player at most ${GUIDE_WAIT_MS} ms`, async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const play = vi.fn((_j: string) => true);
  window.NexusAndroid = { play, version: () => 't' };
  const repo: ContentRepository = { channels: async () => CHANNELS, epg: () => new Promise<EpgIndex>(() => undefined), media: async (): Promise<MediaItem[]> => [] };
  renderApp('/player/live/a', repo);
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  expect(play).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(GUIDE_WAIT_MS + 50); });
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(GUIDE_WAIT_MS).toBeLessThanOrEqual(400);
});
