import { act, screen } from '@testing-library/react';
import { EpgIndex, type Channel, type MediaItem } from '@nexus/core';
import { renderApp } from '../test/renderApp';
import { playerOverlay } from './overlayState';

/** Auditoria TV 3, #3: distinct player states; the loader never sits over the centred controls. */
describe('playerOverlay', () => {
  const s = (status: Parameters<typeof playerOverlay>[0]['status'], offline = false) => ({ status, offline });
  it('before the first frame: centred loader, no controls (loading, a stall, a reconnect)', () => {
    for (const st of ['idle', 'loading', 'buffering', 'recovering'] as const) {
      expect(playerOverlay(s(st), false)).toMatchObject({ loader: true, chip: false, controls: false });
    }
  });
  it('after it: a discreet chip, controls usable, never the centred loader', () => {
    expect(playerOverlay(s('buffering'), true)).toEqual({ kind: 'buffering', loader: false, chip: true, controls: true });
    expect(playerOverlay(s('recovering'), true)).toMatchObject({ kind: 'reconnecting', loader: false, chip: true });
    expect(playerOverlay(s('recovering', true), true)).toMatchObject({ kind: 'offline', loader: false, chip: true });
    expect(playerOverlay(s('paused'), true)).toEqual({ kind: 'paused', loader: false, chip: true, controls: true });
  });
  it('playing shows nothing; error shows only the error panel (no loader, no controls)', () => {
    expect(playerOverlay(s('playing'), true)).toEqual({ kind: 'playing', loader: false, chip: false, controls: true });
    expect(playerOverlay(s('error'), false)).toEqual({ kind: 'error', loader: false, chip: false, controls: false });
    expect(playerOverlay(s('error'), true)).toMatchObject({ loader: false, controls: false });
  });
  it('no state shows the loader together with the controls', () => {
    for (const st of ['idle', 'loading', 'playing', 'paused', 'buffering', 'recovering', 'ended', 'error'] as const) {
      for (const started of [false, true]) {
        const o = playerOverlay(s(st), started);
        expect(o.loader && o.controls).toBe(false);
      }
    }
  });
});

describe('web player screen while loading', () => {
  it('shows "Opening <channel>" and no play/pause control until the first frame', async () => {
    const c: Channel = { key: 'c1', epgId: 'e1', name: 'Canal Um', number: 1, group: 'News', url: 'https://example.test/1.m3u8' };
    renderApp(`/player/live/${encodeURIComponent(c.key)}`, { channels: async () => [c], epg: async () => EpgIndex.EMPTY, media: async (): Promise<MediaItem[]> => [] });
    await screen.findByLabelText('Canal Um video');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByText('Opening Canal Um')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Play|Pause)$/ })).toBeNull();
  });
});
