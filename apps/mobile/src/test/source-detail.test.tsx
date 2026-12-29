import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FetchLike } from '@nexus/core';
import { renderApp } from './renderApp';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';
import { runGuideJob } from '../sources/guide';
import { REFRESH_SETTINGS_KEY, refreshSettings } from '../state/refresh';
import { describeSourceError } from '../sources/text';
import { SourceError } from '@nexus/core';
import { t } from '../i18n';

const PLAYLIST = '#EXTM3U url-tvg="https://epg.test/g.xml"\n#EXTINF:-1 tvg-id="one.pt",One\nhttp://h/1.m3u8\n#EXTINF:-1,Two\nhttp://h/2.m3u8\n';

function setup(path: string, fetch: FetchLike = () => Promise.reject(new TypeError('Failed to fetch'))) {
  const manager = new SourceManager({ fetch, parseGuide: async (j) => runGuideJob(j) });
  const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
  return { manager, ...renderApp(path, repo) };
}

afterEach(() => { localStorage.removeItem(REFRESH_SETTINGS_KEY); refreshSettings.reload(); });

describe('Source page (/sources/:id)', () => {
  it('opens from the list and updates the source now, showing counts and the next automatic update', async () => {
    const user = userEvent.setup();
    const fetch: FetchLike = async (url) => (url.includes('epg.test') ? new Response('', { status: 404 }) : new Response(PLAYLIST));
    const { manager, router } = setup('/sources', fetch);
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: /^Mine,/ }));
    expect(router.state.location.pathname).toBe(`/sources/${s.id}`);
    await user.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(await screen.findByText('Updated: 2 channels.')).toBeInTheDocument();
    const facts = screen.getByRole('heading', { name: 'Details' }).parentElement!;
    expect(within(facts).getByText('Last update')).toBeInTheDocument();
    expect(within(facts).getByText(/in 12 h \(only while the app is open\)/)).toBeInTheDocument();
    // The guide failed (404) but the channels were updated; the reason is shown.
    expect(within(facts).getByText(/Guide unavailable/)).toBeInTheDocument();
  });

  it('keeps focus on the actions while a refresh runs (Cancel update) and gives it back to Update now after', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let hold = false;
    const fetch: FetchLike = async (url) => {
      if (hold) await gate;
      return url.includes('epg.test') ? new Response('', { status: 404 }) : new Response(PLAYLIST);
    };
    const { manager } = setup('/sources', fetch);
    await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: /^Mine,/ }));
    const update = await screen.findByRole('button', { name: 'Update now' });
    hold = true;
    await user.click(update); // focused, as with the remote's OK
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel update' })).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Update now' })).toBeDisabled();
    release();
    expect(await screen.findByText('Updated: 2 channels.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update now' })).toHaveFocus());
  });

  it('edits guide settings and the time correction in 30-minute steps, within ±12 h', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    const s = await manager.add({ type: 'm3u-url', name: 'Mine', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: /^Mine,/ }));
    await user.click(await screen.findByRole('button', { name: '30 minutes later' }));
    await waitFor(async () => expect((await manager.get(s.id))!.settings?.epgTimeShiftMinutes).toBe(30));
    expect(await screen.findByText('+0.5 h')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '30 minutes earlier' }));
    await user.click(screen.getByRole('button', { name: '30 minutes earlier' }));
    await waitFor(async () => expect((await manager.get(s.id))!.settings?.epgTimeShiftMinutes).toBe(-30));

    await user.click(screen.getByRole('radio', { name: 'External guide address' }));
    const save = screen.getByRole('button', { name: 'Save guide settings' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('XMLTV address'), 'ftp://bad');
    await user.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(/http:\/\/ or https:\/\//);
    await user.clear(screen.getByLabelText('XMLTV address'));
    await user.type(screen.getByLabelText('XMLTV address'), 'https://epg.example/guide.xml.gz');
    await user.click(save);
    expect(await screen.findByText(/Guide settings saved/)).toBeInTheDocument();
    expect(await manager.guideUrl(s.id)).toBe('https://epg.example/guide.xml.gz');
    expect((await manager.get(s.id))!.settings?.guideMode).toBe('custom');
  });

  it('explains a restored source without connection details and lets the user enter them', async () => {
    const user = userEvent.setup();
    const { manager } = setup('/sources');
    const { idMap } = await manager.importFromBackup([{ id: 'x', name: 'Restored', type: 'xtream', enabled: true, authorization: { level: 'declared' }, settings: {} }], 'merge');
    const id = idMap.x!;
    expect((await manager.get(id))!.status).toBe('needs-credentials');
    await user.click(await screen.findByRole('button', { name: /^Restored, Needs connection details/ }));
    expect(await screen.findByText(/no saved connection details/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeDisabled();
    await user.type(screen.getByLabelText('Server'), 'https://srv.test');
    await user.type(screen.getByLabelText('Username'), 'u');
    await user.type(screen.getByLabelText('Password'), 'p@ss word');
    await user.click(screen.getByRole('button', { name: 'Save connection details' }));
    await waitFor(async () => expect((await manager.get(id))!.status).toBe('never-synced'));
    // The page re-reads the source after the store changes: wait for the re-render (flaky on slow CI runners).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update now' })).toBeEnabled());
  });

  it('shows "not found" for a removed source', async () => {
    setup('/sources/nope');
    expect(await screen.findByText('This source no longer exists')).toBeInTheDocument();
  });
});

describe('Automatic updates settings (/settings/updates)', () => {
  it('is linked from Settings, persists frequency and on-start, is honest about background updates', async () => {
    const user = userEvent.setup();
    const { router } = setup('/settings');
    await user.click(await screen.findByRole('button', { name: /Automatic updates/ }));
    expect(router.state.location.pathname).toBe('/settings/updates');
    expect(screen.getByRole('note')).toHaveTextContent(/no background updates/);
    const [list, guide] = screen.getAllByRole('radio', { name: 'Every 12 hours' });
    expect(list).toHaveAttribute('aria-checked', 'true');
    expect(guide).toHaveAttribute('aria-checked', 'false');
    expect(screen.getAllByRole('radio', { name: 'Every 6 hours' })[1]).toHaveAttribute('aria-checked', 'true'); // guide default
    await user.click(screen.getAllByRole('radio', { name: 'Every 6 hours' })[0]!);
    await user.click(screen.getAllByRole('radio', { name: 'Off' })[1]!);
    await user.click(screen.getByRole('switch', { name: 'Update when the app starts' }));
    expect(JSON.parse(localStorage.getItem(REFRESH_SETTINGS_KEY)!)).toEqual({ interval: '6h', guideInterval: 'off', onStart: false });
  });

  it('updates all sources now and reports failures without losing data', async () => {
    const user = userEvent.setup();
    const fetch: FetchLike = async (url) => (url.includes('bad') ? new Response('', { status: 401 }) : new Response(PLAYLIST));
    const { manager } = setup('/settings/updates', fetch);
    await manager.add({ type: 'm3u-url', name: 'Good', url: 'https://p.test/good.m3u', declaredAuthorized: true });
    await manager.add({ type: 'm3u-url', name: 'Bad', url: 'https://p.test/bad.m3u', declaredAuthorized: true });
    await user.click(await screen.findByRole('button', { name: 'Update all now' }));
    const status = await screen.findByText(/could not be updated/);
    expect(status).toHaveTextContent('1 source could not be updated. Its previous data is kept.');
    expect(screen.getByText('Updated 1 source.')).toBeInTheDocument();
    // Plain words, whose fault: the provider refused the login.
    expect(screen.getByText(/The provider did not accept the username or password/)).toBeInTheDocument();
  });
});

describe('Sources: last update + Update now', () => {
  it('shows when the lists were last updated, and keeps the old data with a discreet note when a refresh failed', async () => {
    const user = userEvent.setup();
    let fail = false;
    const fetch: FetchLike = async () => (fail ? new Response('', { status: 503 }) : new Response(PLAYLIST));
    const { manager } = setup('/sources', fetch);
    const s = await manager.add({ type: 'm3u-url', name: 'Good', url: 'https://p.test/good.m3u', declaredAuthorized: true });
    await manager.sync(s.id);
    expect(await screen.findByText('Last update just now')).toBeInTheDocument();
    fail = true;
    await manager.sync(s.id).catch(() => undefined);
    expect(await screen.findByText(/previous channels and guide are still shown/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeInTheDocument();
    expect((await manager.channels(s.id)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Update now' }));
  });
});

describe('Source error text', () => {
  it('translates codes and keeps the English message as fallback', () => {
    const e = new SourceError('timeout', 'No response after 30s.', undefined, { params: { seconds: 30 } });
    expect(describeSourceError(e)).toBe('No response after 30s.');
    expect(describeSourceError(e, (k, v) => t(k, v, 'pt-PT'))).toBe('Sem resposta após 30 s.');
    expect(describeSourceError(new SourceError('http', 'x', 503), (k, v) => t(k, v, 'pt-BR'))).toBe('O servidor do provedor falhou (503). Tente mais tarde.');
    expect(describeSourceError(new Error('Weird thing'))).toBe('Weird thing');
  });
});
