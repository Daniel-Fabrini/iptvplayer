import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { buildPairUrl } from '../pairing/protocol';
import type { NexusAndroidBridge } from '../native/bridge';

const SID = 'AAAAAAAAAAAAAAAAAAAAAA';
const K = 'A'.repeat(43);
const PLAYLIST = readFileSync(join(__dirname, '../../../../packages/core/fixtures/provider-playlist.m3u'), 'utf8');

function shell() {
  const results: unknown[][] = [];
  const bridge = {
    play: () => true, version: () => 'test',
    pairingStart: () => JSON.stringify({ sessionId: SID, url: buildPairUrl('192.168.1.20', 50123, SID, K), ip: '192.168.1.20', port: 50123, expiresAt: Date.now() + 300_000, ssidAvailable: false }),
    pairingStop: () => true,
    pairingResult: (...a: unknown[]) => { results.push(a); return true; },
  } as NexusAndroidBridge;
  window.NexusAndroid = bridge;
  return results;
}

const send = (ev: object) => act(() => { window.__nexusPairing?.(JSON.stringify({ sessionId: SID, ...ev })); });

function setup(path: string) {
  const manager = new SourceManager({ fetch: async (u) => (u.startsWith('https://prov.test/') ? new Response(PLAYLIST) : new Response('no', { status: 401 })), parseGuide: async (j) => runGuideJob(j) });
  return { manager, ...renderApp(path, new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }))) };
}

afterEach(() => { delete window.NexusAndroid; });

describe('TV onboarding: the phone (QR) is the primary way to add a list', () => {
  it('manual entry stays reachable as the secondary option', async () => {
    shell();
    const user = userEvent.setup();
    const { router } = setup('/sources/pair');
    await user.click(await screen.findByRole('button', { name: 'Type it with the remote' }));
    await screen.findByRole('heading', { name: 'Add source' });
    expect(router.state.location.search).toBe('?manual=1');
    expect(screen.getByRole('button', { name: 'Set up from your phone' })).toBeInTheDocument();
  });

  it('Sources → + goes to the QR flow on a TV', async () => {
    shell();
    const user = userEvent.setup();
    const { router } = setup('/sources');
    await user.click(await screen.findByRole('button', { name: 'Add source' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sources/pair'));
  });

  it('the welcome panel (no list yet) makes the QR option the first-focused primary action', async () => {
    shell();
    setup('/welcome');
    // Module 10: one row per way to add a list; the phone (QR) row is the primary one, the typed-in ones are not.
    const primary = await screen.findByRole('button', { name: /^Add with your phone \(QR code\)/ });
    expect(primary).toHaveAttribute('data-nav-primary');
    expect(screen.getByRole('button', { name: /^Xtream Codes account/ })).not.toHaveAttribute('data-nav-primary');
  });

  it('phones keep the form', async () => {
    const { router } = setup('/sources/new');
    await screen.findByRole('heading', { name: 'Add source' });
    expect(router.state.location.pathname).toBe('/sources/new');
  });
});

describe('Set up from your phone (TV screen)', () => {
  it('is offered on Add source only inside the TV app', async () => {
    setup('/sources/new');
    await screen.findByRole('heading', { name: 'Add source' });
    expect(screen.queryByRole('button', { name: 'Set up from your phone' })).toBeNull();
  });

  it('explains that a browser needs the TV app', async () => {
    setup('/sources/pair');
    expect(await screen.findByText(/needs the PIPO app on your TV/)).toBeInTheDocument();
  });

  it('QR → code → summary without password → confirm → straight to Home, existing sources kept', async () => {
    const results = shell();
    const user = userEvent.setup();
    const { manager, router } = setup('/sources/new');
    await manager.add({ type: 'm3u-file', name: 'Old list', text: '#EXTM3U\n#EXTINF:-1,Old\nhttp://x/old.m3u8', declaredAuthorized: true });
    // On a TV "Add source" opens the phone (QR) flow directly; typing with the remote is secondary.
    expect(await screen.findByRole('img', { name: /Scan this code/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sources/pair');
    expect(screen.getByText(/Point your phone’s camera/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Type it with the remote' })).toBeInTheDocument();
    expect(screen.getByText('Waiting for your phone…')).toBeInTheDocument();
    expect(screen.getByText(/192\.168\.1\.20:50123/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(K); // the secret only lives inside the QR image
    expect(screen.getByText(/The code expires in [45]:\d\d/)).toBeInTheDocument();
    send({ type: 'connected', code: '4821' });
    expect(screen.getByText('4821')).toBeInTheDocument();
    send({ type: 'payload', payload: { type: 'xtream', name: 'Sala', server: 'http://prov.test:8080', username: 'joao', password: 'S3CRET' } });
    expect(screen.getByText('Configuration received')).toBeInTheDocument();
    expect(screen.getByText('prov.test:8080')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('S3CRET');
    expect(document.body.textContent).not.toContain('joao');
    const confirm = screen.getByRole('button', { name: 'Confirm and add' });
    expect(screen.getByText(/you declare that you are authorised/)).toBeInTheDocument();
    await user.click(confirm);
    // Xtream login is refused by the fake provider (401) → failure is reported and the source removed.
    expect(await screen.findByText(/refused the username or password/)).toBeInTheDocument();
    expect(results.at(-1)).toEqual([SID, false, 'auth']);
    expect((await manager.list()).some((s) => s.name === 'Sala')).toBe(false);
    send({ type: 'payload', payload: { type: 'm3u-url', name: 'Lista', url: 'https://prov.test/list.m3u' } });
    await user.click(screen.getByRole('button', { name: 'Confirm and add' }));
    // No completion step: straight to Home.
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(screen.queryByText('Done: “Lista” was added.')).toBeNull();
    expect(results.at(-1)).toEqual([SID, true, 'ok']);
    await waitFor(async () => expect((await manager.list()).map((s) => s.name)).toEqual(expect.arrayContaining(['Lista', 'Old list'])));
  });

  it('expired and burned codes offer a new code', async () => {
    shell();
    const user = userEvent.setup();
    setup('/sources/pair');
    await screen.findByText('Waiting for your phone…');
    send({ type: 'expired' });
    expect(screen.getByText('The code expired. Create a new one.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New code' }));
    expect(screen.getByText('Waiting for your phone…')).toBeInTheDocument();
    send({ type: 'error', code: 'burned' });
    expect(screen.getByText(/Too many invalid attempts/)).toBeInTheDocument();
  });
});
