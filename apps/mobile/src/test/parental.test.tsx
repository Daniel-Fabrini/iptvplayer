import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Channel } from '@nexus/core';
import { renderApp } from './renderApp';
import { DEMO_CHANNELS } from '../data/demo';
import {
  checkParentalPin, getLockedChannels, parental, pinState, resetParentalSession, setChannelLocked, setParentalPin, unlockAdult,
} from '../state/parentalPin';

const PIN = '482916';
const [first, second, third] = DEMO_CHANNELS as [Channel, Channel, Channel];
const playerPath = (c: Channel) => `/player/live/${encodeURIComponent(c.key)}`;

/** In-memory stand-in for the Android shell's Keystore-backed store. */
function fakeSecureShell(opts: { failSet?: boolean; failGet?: boolean } = {}) {
  const data = new Map<string, string>();
  const play = vi.fn((_request: string) => true);
  window.NexusAndroid = {
    play, version: () => 'test',
    secureGet: (k) => { if (opts.failGet) throw new Error('Java exception was raised during method invocation'); return data.get(k) ?? null; },
    secureSet: (k, v) => { if (opts.failSet) return false; data.set(k, v); return true; },
    secureRemove: (k) => data.delete(k),
  };
  return { data, play };
}

beforeEach(() => { localStorage.clear(); resetParentalSession(); });
afterEach(() => { delete window.NexusAndroid; resetParentalSession(); });

describe('parental storage', () => {
  it('migrates browser-stored settings into the secure store and only then deletes the plain copy', () => {
    localStorage.setItem('nexus.parental.locked-channels.v1', JSON.stringify([first.key]));
    const { data } = fakeSecureShell();
    expect(getLockedChannels()).toEqual([first.key]);
    expect(data.get('nexus.parental.locked-channels.v1')).toBe(JSON.stringify([first.key]));
    expect(localStorage.getItem('nexus.parental.locked-channels.v1')).toBeNull();
  });

  it('keeps the plain copy when the secure store refuses it, and reports failed writes', () => {
    localStorage.setItem('nexus.parental.locked-channels.v1', JSON.stringify([first.key]));
    fakeSecureShell({ failSet: true });
    expect(getLockedChannels()).toEqual([first.key]);
    expect(localStorage.getItem('nexus.parental.locked-channels.v1')).not.toBeNull();
    expect(() => setChannelLocked(second.key, true)).toThrow(/not saved/);
  });

  it('writes PIN hashes to the secure store in the shell, never the PIN itself', async () => {
    const { data } = fakeSecureShell();
    await setParentalPin(PIN);
    const stored = data.get('nexus.parental.pin.v1')!;
    expect(stored).toBeTruthy();
    expect(stored).not.toContain(PIN);
    expect(localStorage.getItem('nexus.parental.pin.v1')).toBeNull();
    expect(pinState()).toBe('set');
  });

  it('fails closed when stored data is damaged or unreadable', async () => {
    localStorage.setItem('nexus.parental.pin.v1', '{"salt":"x"');
    expect(pinState()).toBe('unreadable');
    expect(await checkParentalPin(PIN)).toMatchObject({ ok: false, reason: 'unreadable' });
    localStorage.clear();
    fakeSecureShell({ failGet: true });
    expect(pinState()).toBe('unreadable');
  });

  it('pauses PIN entry after five wrong attempts, with growing delays', async () => {
    await setParentalPin(PIN);
    const t = 1_000_000;
    for (let i = 0; i < 4; i++) expect(await checkParentalPin('000000', t)).toMatchObject({ reason: 'wrong' });
    expect(await checkParentalPin('000000', t)).toMatchObject({ reason: 'throttled', retryInMs: 30_000 });
    expect(await checkParentalPin(PIN, t + 10_000)).toMatchObject({ reason: 'throttled' }); // even the right PIN waits
    expect(await checkParentalPin('000000', t + 30_000)).toMatchObject({ reason: 'throttled', retryInMs: 60_000 });
    expect(await checkParentalPin(PIN, t + 90_000)).toEqual({ ok: true });
  });
});

describe('parental policy', () => {
  const adult: Channel = { ...first, key: 'x:adult', name: 'Late Night', group: 'XXX Adults' };

  it('restricts locked and adult channels until unlocked for the session', () => {
    setChannelLocked(second.key, true);
    expect(parental().restricted(second)).toBe(true);
    expect(parental().restricted(adult)).toBe(true);
    expect(parental().hidden(adult)).toBe(true);
    expect(parental().restricted(third)).toBe(false);
    unlockAdult(true);
    expect(parental().hidden(adult)).toBe(false);
    expect(parental().restricted(adult)).toBe(false);
    expect(parental().restricted(second)).toBe(true); // an explicit lock is not lifted by the adult switch
  });
});

describe('parental gate in the player', () => {
  it('asks for the PIN on a direct link to a locked channel and plays only after the right PIN', async () => {
    await setParentalPin(PIN);
    setChannelLocked(first.key, true);
    const user = userEvent.setup();
    renderApp(playerPath(first));
    const gate = await screen.findByRole('dialog', { name: 'Protected channel' });
    expect(document.querySelector('video')).toBeNull();

    await user.type(within(gate).getByLabelText('Six-digit PIN'), '111111');
    await user.click(within(gate).getByRole('button', { name: 'Unlock & watch' }));
    expect(await within(gate).findByRole('alert')).toHaveTextContent('Incorrect PIN');
    expect(document.querySelector('video')).toBeNull();

    await user.type(within(gate).getByLabelText('Six-digit PIN'), PIN);
    await user.click(within(gate).getByRole('button', { name: 'Unlock & watch' }));
    await waitFor(() => expect(document.querySelector('video')).not.toBeNull());
  });

  it('never hands a locked channel to the native player, and keeps locked channels out of its zapping list', async () => {
    const { play } = fakeSecureShell();
    await setParentalPin(PIN);
    setChannelLocked(first.key, true);
    setChannelLocked(third.key, true);

    renderApp(playerPath(first));
    expect(await screen.findByRole('dialog', { name: 'Protected channel' })).toBeInTheDocument();
    expect(play).not.toHaveBeenCalled();

    resetParentalSession();
    renderApp(playerPath(second));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const keys = (JSON.parse(play.mock.calls[0]![0]) as { items: { key: string }[] }).items.map((i) => i.key);
    expect(keys).toContain(second.key);
    expect(keys).not.toContain(first.key);
    expect(keys).not.toContain(third.key);
  });
});

describe('Live TV parental controls', () => {
  it('creates a PIN while locking a channel; the lock persists and the channel then asks for the PIN', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    // Lock lives in the row options sheet (Menu key / hold OK on TV, long-press on a phone).
    fireEvent.keyDown(list.querySelector('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(await screen.findByRole('button', { name: 'Protect channel' }));
    const sheet = await screen.findByRole('dialog', { name: 'Protect channel' });
    await user.type(within(sheet).getByLabelText('New six-digit PIN'), PIN);
    await user.type(within(sheet).getByLabelText('Confirm PIN'), '482917');
    await user.click(within(sheet).getByRole('button', { name: 'Create PIN' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('do not match');
    await user.clear(within(sheet).getByLabelText('Confirm PIN'));
    await user.type(within(sheet).getByLabelText('Confirm PIN'), PIN);
    await user.click(within(sheet).getByRole('button', { name: 'Create PIN' }));
    await waitFor(() => expect(getLockedChannels()).toHaveLength(1));
    const locked = getLockedChannels()[0]!;
    expect(localStorage.getItem('nexus.parental.pin.v1')).not.toContain(PIN);

    await router.navigate(`/player/live/${encodeURIComponent(locked)}`);
    expect(await screen.findByRole('dialog', { name: 'Protected channel' })).toBeInTheDocument();
  });
});

describe('changing the parental PIN', () => {
  it('requires the current PIN, then replaces it', async () => {
    await setParentalPin(PIN);
    const user = userEvent.setup();
    renderApp('/live');
    await user.click(await screen.findByRole('button', { name: 'Filters' }));
    await user.click(await screen.findByRole('button', { name: 'Parental controls & profiles' }));
    // The parental settings page is protected by the PIN itself.
    await user.type(await screen.findByLabelText('Six-digit PIN'), PIN);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(await screen.findByRole('button', { name: 'Change PIN' }));
    const sheet = await screen.findByRole('dialog', { name: 'Change PIN' });
    await user.type(within(sheet).getByLabelText('Six-digit PIN'), PIN);
    await user.click(within(sheet).getByRole('button', { name: 'Continue' }));
    await user.type(await within(sheet).findByLabelText('New six-digit PIN'), '135790');
    await user.type(within(sheet).getByLabelText('Confirm PIN'), '135790');
    await user.click(within(sheet).getByRole('button', { name: 'Save new PIN' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change PIN' })).toBeNull());
    expect(await checkParentalPin('135790')).toEqual({ ok: true });
    expect(await checkParentalPin(PIN)).toMatchObject({ ok: false });
  });
});
