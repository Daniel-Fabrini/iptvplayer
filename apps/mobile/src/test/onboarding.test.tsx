import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { EpgIndex, SourceError, type SourceRecord } from '@nexus/core';
import { renderApp } from './renderApp';
import { routes } from '../App';
import { RouteError } from '../layout/LibraryStates';
import type { ContentRepository } from '../data/repository';
import type { SourceManager } from '../sources/SourceManager';

/** Module 10: splash, welcome / onboarding, global states (load error, crash fallback, offline). */

// One screen that always fails to render in this file (the crash fallback inside the shell). The message carries a
// credential, which must never reach the log unmasked.
vi.mock('../screens/Reminders', () => ({
  Reminders: () => { throw new Error('boom at http://ana:secretpass@provider.example/get.php?username=ana&password=secretpass'); },
}));

const own = (id = 'src1') => ({ id, name: 'Minha lista', type: 'm3u-url', enabled: true, status: 'ok', createdAt: 1 }) as unknown as SourceRecord;
function failingRepo(error: unknown = new SourceError('network', 'offline')): ContentRepository {
  const subscribe = () => () => {};
  return {
    channels: async () => { throw error; }, epg: async () => EpgIndex.EMPTY, media: async () => { throw error; },
    sources: { list: async () => [own()], subscribe, subscribeProgress: subscribe, isSyncing: () => false } as unknown as SourceManager,
    subscribe,
  };
}

/** The Android shell (remote likely); `pairing` adds the phone pairing a TV shell offers. */
function androidShell(pairing = false) {
  window.NexusAndroid = { play: () => true, version: () => 't', ...(pairing ? { pairingStart: () => JSON.stringify({ error: 'no-network' }), pairingStop: () => true } : {}) };
}

function onLine(value: boolean) {
  return vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
}

afterEach(() => { delete window.NexusAndroid; vi.useRealTimers(); vi.restoreAllMocks(); });

describe('splash', () => {
  it('the monogram stays still (it continues the launch screen); the step is announced under a progress line', async () => {
    renderApp('/');
    const logo = screen.getByRole('img', { name: 'PIPO' });
    expect(logo).not.toHaveClass('nx-monogram--animated');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(/Restoring your lists|Loading channels and titles/);
    expect(status.querySelector('.progress-line')).not.toBeNull();
    expect(screen.getByText('By Daniel Aleixo')).toBeInTheDocument();
  });

  it('a failed start: the load error takes the screen, Try again is focused for the remote and arrows move along the actions', async () => {
    androidShell();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp('/', failingRepo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    const panel = await screen.findByRole('alert');
    expect(panel).toHaveTextContent("Couldn't load your lists");
    expect(panel).toHaveTextContent(/no internet connection, or the provider’s server did not respond/);
    expect(panel).toHaveTextContent('Your sources and settings were not deleted.');
    await act(() => vi.advanceTimersByTimeAsync(100));
    const retry = within(panel).getByRole('button', { name: 'Try again' });
    expect(document.activeElement).toBe(retry);
    fireEvent.keyDown(retry, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Manage sources' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    const cont = within(panel).getByRole('button', { name: 'Continue without loading' });
    expect(document.activeElement).toBe(cont);
    fireEvent.keyDown(cont, { key: 'ArrowRight' }); // the last action: stays
    expect(document.activeElement).toBe(cont);
    fireEvent.keyDown(cont, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(retry);
  });

  it('without a remote nothing is focused for the viewer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp('/', failingRepo());
    await act(() => vi.advanceTimersByTimeAsync(2100));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(document.body);
  });

  it('says when the device itself is offline', async () => {
    onLine(false);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp('/', failingRepo());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(await screen.findByText('This device has no internet connection right now.')).toBeInTheDocument();
  });
});

describe('welcome', () => {
  it('phone / browser: Xtream, M3U link and M3U file each open the form on that kind', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/welcome');
    expect(await screen.findByRole('heading', { name: 'Welcome to PIPO' })).toBeInTheDocument();
    expect(screen.getByText('Your lists stay on this device and are only used to talk to your provider.')).toBeInTheDocument();
    const choices = screen.getByRole('heading', { name: 'Add list' }).parentElement!;
    expect(within(choices).getAllByRole('button').map((b) => b.querySelector('.set-row__label')?.textContent ?? b.textContent))
      .toEqual(expect.arrayContaining(['Xtream Codes account', 'Playlist link', 'Playlist file']));
    await user.click(screen.getByRole('button', { name: /^Playlist link/ }));
    expect(router.state.location.pathname).toBe('/sources/new');
    expect(router.state.location.search).toBe('?type=m3u-url');
    expect(await screen.findByRole('tab', { name: 'M3U link' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: /Playlist address/ })).toBeInTheDocument();
    await act(() => router.navigate('/welcome'));
    await user.click(await screen.findByRole('button', { name: /^Playlist file/ }));
    expect(await screen.findByRole('tab', { name: 'M3U file' })).toHaveAttribute('aria-selected', 'true');
  });

  it('TV with the shell: the phone (QR) first and recommended, then typing with the remote', async () => {
    androidShell(true);
    const user = userEvent.setup();
    const { router } = renderApp('/welcome');
    const phone = await screen.findByRole('button', { name: /^Add with your phone \(QR code\)/ });
    expect(phone).toHaveAttribute('data-nav-primary');
    expect(phone).toHaveTextContent('Recommended');
    expect(screen.getByText('Type it with the remote')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Xtream Codes account/ }));
    expect(router.state.location.pathname).toBe('/sources/new');
    expect(new URLSearchParams(router.state.location.search).get('manual')).toBe('1');
    expect(new URLSearchParams(router.state.location.search).get('type')).toBe('xtream');
    await act(() => router.navigate('/welcome'));
    await user.click(await screen.findByRole('button', { name: /^Add with your phone/ }));
    expect(router.state.location.pathname).toBe('/sources/pair');
  });

  it('an unknown ?type falls back to Xtream', async () => {
    renderApp('/sources/new?type=nope');
    expect(await screen.findByRole('tab', { name: 'Xtream Codes' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('crash fallback', () => {
  it('a screen that fails to render: the panel inside the shell (header still usable), the log masked, Go to Home', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    const { router } = renderApp('/settings/reminders');
    const panel = await screen.findByRole('alert');
    expect(within(panel).getByRole('heading', { name: 'Something went wrong on this screen' })).toBeInTheDocument();
    expect(panel).toHaveTextContent('Your lists and settings are still saved.');
    expect(panel).not.toHaveTextContent(/boom|secretpass|provider\.example/); // nothing technical on screen
    expect(screen.getByRole('navigation', { name: 'TV navigation' })).toBeInTheDocument();
    const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('[nexus/route] screen failed');
    expect(logged).not.toContain('secretpass');
    await user.click(within(panel).getByRole('button', { name: 'Go to Home' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(screen.queryByRole('heading', { name: 'Something went wrong on this screen' })).toBeNull();
  });

  it('over the whole screen (outside the shell): Try again focused for the remote, arrows move along the actions', async () => {
    androidShell();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => { throw new Error('x'); };
    const r: RouteObject[] = [{ path: '/', element: <Boom />, errorElement: <RouteError standalone /> }, { path: '/home', element: <p>home</p> }];
    const router = createMemoryRouter(r, { initialEntries: ['/'] });
    render(<RouterProvider router={router} />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    await waitFor(() => expect(document.activeElement).toBe(retry));
    fireEvent.keyDown(retry, { key: 'ArrowRight' });
    const home = screen.getByRole('button', { name: 'Go to Home' });
    expect(document.activeElement).toBe(home);
    await userEvent.setup().click(home);
    expect(router.state.location.pathname).toBe('/home');
  });

  it('every route has a fallback: the splash, the shell, the screens inside it and the player', () => {
    const splash = routes.find((x) => x.path === '/')!;
    expect(splash.errorElement).toBeTruthy();
    const shell = routes.find((x) => x.children?.some((c) => c.children?.some((s) => s.path === '/home')))!;
    expect(shell.errorElement).toBeTruthy();
    expect(shell.children![0]!.errorElement).toBeTruthy();
    const player = routes.find((x) => x.children?.some((c) => c.path === '/player/:kind/:id'))!;
    expect(player.errorElement).toBeTruthy();
    expect(player.children![0]!.errorElement).toBeTruthy();
  });
});

describe('offline notice', () => {
  it('appears when the device goes offline, folds to its title, says when it is back, then leaves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderApp('/home');
    await screen.findByRole('navigation', { name: 'TV navigation' });
    expect(screen.queryByText('No internet connection')).toBeNull();
    const spy = onLine(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(screen.getByText('No internet connection')).toBeInTheDocument();
    expect(screen.getByText(/Your saved library is still here/)).toBeInTheDocument();
    const live = screen.getByText('No internet connection').closest('[role="status"]')!;
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(within(live as HTMLElement).queryByRole('button')).toBeNull(); // never a focus stop
    await act(() => vi.advanceTimersByTimeAsync(8100));
    expect(screen.getByText('No internet connection').closest('.offline-banner')).toHaveClass('is-compact');
    spy.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(screen.getByText('Back online')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3300));
    expect(screen.queryByText('Back online')).toBeNull();
  });
});
