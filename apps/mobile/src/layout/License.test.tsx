import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LicenseAboutSection, LicenseCard, LicenseGate } from './License';
import { FALLBACK_PRICE, cardDismissed, licenseStore, resetLicenseForTests } from '../state/license';
import { installRemoteNavigation } from './remoteNavigation';

const info = (o: Record<string, unknown>, billing: Record<string, unknown> = { status: 'ready', pending: false }) =>
  JSON.stringify({ channel: 'production', debug: false, daysLeft: 0, periodDays: 3, billing, ...o });

function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }

function renderGate(path = '/live') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<LicenseGate />}>
          <Route path="/live" element={<p>live screen</p>} />
          <Route path="/home" element={<p>home screen</p>} />
          <Route path="/player/:kind/:id" element={<p>player screen</p>} />
          <Route path="/settings" element={<p>settings screen</p>} />
          <Route path="/settings/about" element={<p>about screen</p>} />
          <Route path="/settings/player" element={<p>player settings screen</p>} />
        </Route>
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

function shell(license: string | undefined, billing = true) {
  const bridge = {
    play: () => true, version: () => 't', licenseInfo: vi.fn(() => license as string),
    ...(billing ? { billingBuy: vi.fn(() => true), billingRestore: vi.fn(() => true) } : {}),
  };
  window.NexusAndroid = bridge;
  resetLicenseForTests();
  return bridge;
}

describe('LicenseGate states', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });

  it('fresh install: "checking" first (never a fresh trial), then the paywall when the server says expired', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'checking', locked: true }) };
    renderGate();
    expect(screen.queryByText('live screen')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Checking licence…' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Checking licence…' })).toHaveAttribute('aria-busy', 'true');
    act(() => { licenseStore.receive(info({ status: 'expired', locked: true })); });
    expect(screen.getByRole('heading', { name: 'Your free trial has ended' })).toBeInTheDocument();
    expect(screen.queryByText('live screen')).toBeNull();
  });

  it('opens the screen once the shell confirms an active trial', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'checking', locked: true }) };
    renderGate();
    act(() => { licenseStore.receive(info({ status: 'trial', daysLeft: 2, locked: false })); });
    expect(screen.getByText('live screen')).toBeInTheDocument();
  });

  it('with the remote, the screen’s primary control takes focus when the check gives way to it', () => {
    vi.useFakeTimers();
    try {
      shell(info({ status: 'checking', locked: true }));
      render(
        <MemoryRouter initialEntries={['/live']}>
          <main id="main" data-testid="main">
            <Routes><Route element={<LicenseGate />}><Route path="/live" element={<button type="button" data-nav-primary>Watch</button>} /></Route></Routes>
          </main>
        </MemoryRouter>,
      );
      const main = screen.getByTestId('main');
      main.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 960, height: 480, right: 960, bottom: 480, toJSON: () => ({}) }) as DOMRect;
      const off = installRemoteNavigation(main);
      act(() => { licenseStore.receive(info({ status: 'trial', daysLeft: 2, locked: false })); });
      const watch = screen.getByRole('button', { name: 'Watch' });
      watch.getBoundingClientRect = () => ({ x: 20, y: 40, left: 20, top: 40, width: 120, height: 40, right: 140, bottom: 80, toJSON: () => ({}) }) as DOMRect;
      act(() => { vi.advanceTimersByTime(700); });
      expect(document.activeElement).toBe(watch);
      off();
    } finally { vi.useRealTimers(); }
  });

  it('debug builds never lock, even while checking or expired', () => {
    window.NexusAndroid = { play: () => true, version: () => 't', licenseInfo: () => info({ status: 'expired', locked: true, debug: true }) };
    renderGate();
    expect(screen.getByText('live screen')).toBeInTheDocument();
  });

  // What is locked, and where, is decided by state/license.ts (unchanged in Module 10): this pins it at the UI level.
  const LOCKED_PAYWALL = 'Your free trial has ended';
  const LOCKED_CHECKING = 'Checking licence…';
  const cases: [string, string | undefined, string | undefined][] = [
    // [state, what /live, /home and the player show (undefined = the screen itself)]
    ['no shell (browser)', undefined, undefined],
    ['production trial', info({ status: 'trial', daysLeft: 2, locked: false }), undefined],
    ['production expired, release', info({ status: 'expired', locked: true }), LOCKED_PAYWALL],
    ['production expired, debug', info({ status: 'expired', locked: true, debug: true }), undefined],
    ['production expired, shell says unlocked', info({ status: 'expired', locked: false }), undefined],
    ['production checking, release', info({ status: 'checking', locked: true }), LOCKED_CHECKING],
    ['production checking, debug', info({ status: 'checking', locked: true, debug: true }), undefined],
    ['purchased', info({ status: 'purchased', locked: false }), undefined],
    ['closed test', info({ channel: 'closed', status: 'closed', daysLeft: 9, periodDays: 16, locked: false }), undefined],
    ['closed test ended', info({ channel: 'closed', status: 'closed-ended', daysLeft: 0, periodDays: 16, locked: true }), undefined],
  ];
  it.each(cases)('gating unchanged: %s', (_name, license, lockedWith) => {
    for (const [path, screenText] of [['/live', 'live screen'], ['/home', 'home screen'], ['/player/live/x', 'player screen'], ['/settings/player', 'player settings screen']] as const) {
      if (license) shell(license); else { delete window.NexusAndroid; resetLicenseForTests(); }
      const { unmount } = renderGate(path);
      if (lockedWith) {
        expect(screen.getByRole('heading', { name: lockedWith }), path).toBeInTheDocument();
        expect(screen.queryByText(screenText), path).toBeNull();
      } else {
        expect(screen.getByText(screenText), path).toBeInTheDocument();
      }
      unmount();
    }
    // Settings and About always stay open.
    for (const [path, screenText] of [['/settings', 'settings screen'], ['/settings/about', 'about screen']] as const) {
      if (license) shell(license); else { delete window.NexusAndroid; resetLicenseForTests(); }
      const { unmount } = renderGate(path);
      expect(screen.getByText(screenText), path).toBeInTheDocument();
      unmount();
    }
  });
});

describe('paywall (honest commerce)', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });

  it('shows the Play price as a one-time payment, Restore, what stays available and the ways out; no urgency', async () => {
    const bridge = shell(info({ status: 'expired', locked: true }, { status: 'ready', pending: false, price: 'R$ 8,49' }));
    const user = userEvent.setup();
    renderGate('/live');
    const wall = screen.getByRole('region', { name: 'Your free trial has ended' });
    expect(wall).toHaveTextContent('Unlock PIPO for good for R$ 8,49, a one-time payment. No subscription.');
    expect(within(wall).getByText('R$ 8,49')).toBeInTheDocument();
    expect(wall).toHaveTextContent('One-time payment · lifetime licence');
    expect(wall).toHaveTextContent('Payment is handled by Google Play.');
    const keeps = within(wall).getByRole('list', { name: 'Still available' });
    expect(keeps).toHaveTextContent('Your lists, favourites and settings stay saved on this device.');
    expect(keeps).toHaveTextContent('Settings and About stay open.');
    expect(keeps).toHaveTextContent('“Restore purchase” brings it back with the same Google account.');
    // Nothing invented: no other price, no discount, no countdown or timer.
    expect(wall.textContent).not.toMatch(/%|discount|offer|only today|hurry|\d+:\d\d/i);
    expect(within(wall).queryByRole('timer')).toBeNull();
    // Buy (primary for the remote) opens Play's sheet; Restore asks Play again.
    const buy = within(wall).getByRole('button', { name: 'Buy · R$ 8,49' });
    expect(buy).toHaveAttribute('data-nav-primary');
    await user.click(buy);
    expect(bridge.billingBuy).toHaveBeenCalledTimes(1);
    expect(bridge.billingRestore).not.toHaveBeenCalled();
    await user.click(within(wall).getByRole('button', { name: 'Restore purchase' }));
    expect(bridge.billingRestore).toHaveBeenCalledTimes(1);
    // The ways out that existed before stay: Settings and About.
    await user.click(within(wall).getByRole('button', { name: 'Settings' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/settings');
    expect(screen.getByText('settings screen')).toBeInTheDocument();
  });

  it('About is reachable from the paywall', async () => {
    shell(info({ status: 'expired', locked: true }));
    renderGate('/home');
    await userEvent.setup().click(screen.getByRole('button', { name: 'About & privacy' }));
    expect(screen.getByText('about screen')).toBeInTheDocument();
  });

  it('falls back to the stored price; Play not ready: Buy reconnects (Restore) and explains, never a silent no-op', async () => {
    const bridge = shell(info({ status: 'expired', locked: true }, { status: 'connecting', pending: false }));
    const user = userEvent.setup();
    renderGate('/live');
    expect(screen.getAllByText(FALLBACK_PRICE).length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('Connecting to Google Play…');
    await user.click(screen.getByRole('button', { name: `Buy · ${FALLBACK_PRICE}` }));
    expect(bridge.billingBuy).not.toHaveBeenCalled();
    expect(bridge.billingRestore).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/Install PIPO from the Google Play Store/);
  });

  it('a shell without billing calls: no purchase buttons and no Restore promise, the price and the ways out remain', () => {
    shell(info({ status: 'expired', locked: true }), false);
    renderGate('/live');
    const wall = screen.getByRole('region', { name: 'Your free trial has ended' });
    expect(within(wall).queryByRole('button', { name: /Buy/ })).toBeNull();
    expect(within(wall).queryByRole('button', { name: 'Restore purchase' })).toBeNull();
    expect(wall).not.toHaveTextContent('Restore purchase');
    expect(wall).toHaveTextContent(FALLBACK_PRICE);
    expect(within(wall).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(within(wall).getByRole('button', { name: 'About & privacy' })).toBeInTheDocument();
  });

  it('a pending payment is said plainly', () => {
    shell(info({ status: 'expired', locked: true }, { status: 'ready', pending: true }));
    renderGate('/live');
    expect(screen.getByRole('status')).toHaveTextContent('Payment pending. PIPO unlocks as soon as Google Play confirms it.');
  });
});

describe('Home licence card', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });
  const card = () => render(<MemoryRouter><LicenseCard /></MemoryRouter>);

  it('trial: days left and the price as a one-time payment, Buy / Restore, dismissed for the session', async () => {
    const bridge = shell(info({ status: 'trial', daysLeft: 1, locked: false }, { status: 'ready', pending: false, price: '7,99 €' }));
    const user = userEvent.setup();
    card();
    const c = screen.getByRole('status', { name: 'Licence' });
    expect(c).toHaveTextContent('Free trial · 1 day left');
    expect(c).toHaveTextContent('Then 7,99 € for life: a one-time payment, no subscription.');
    await user.click(within(c).getByRole('button', { name: 'Restore purchase' }));
    expect(bridge.billingRestore).toHaveBeenCalledTimes(1);
    await user.click(within(c).getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByRole('status', { name: 'Licence' })).toBeNull();
    expect(cardDismissed()).toBe(true);
  });

  it('with the remote, dismissing hands focus to the next control (never lost to the page)', async () => {
    shell(info({ status: 'trial', daysLeft: 2, locked: false }));
    render(<MemoryRouter><main id="main"><button type="button">Before</button><LicenseCard /><button type="button">Next rail</button></main></MemoryRouter>);
    const close = screen.getByRole('button', { name: 'Dismiss notice' });
    close.focus();
    await userEvent.setup().click(close);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next rail' })));
  });

  it('shows the billing state under the price while Play is not ready', () => {
    shell(info({ status: 'trial', daysLeft: 3, locked: false }, { status: 'unavailable', pending: false }));
    card();
    expect(screen.getByRole('status', { name: 'Licence' })).toHaveTextContent('Purchase available only in the Play Store version');
  });

  it('nothing once purchased, while checking, or without a shell', () => {
    for (const lic of [info({ status: 'purchased', locked: false }), info({ status: 'checking', locked: true }), undefined]) {
      if (lic) shell(lic); else { delete window.NexusAndroid; resetLicenseForTests(); }
      const { unmount } = card();
      expect(screen.queryByRole('status', { name: 'Licence' })).toBeNull();
      unmount();
    }
  });
});

describe('Settings → Sobre licence section', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });
  const about = () => render(<MemoryRouter><LicenseAboutSection /></MemoryRouter>);

  it('trial: state, days left, price line and the purchase actions', () => {
    shell(info({ status: 'trial', daysLeft: 2, locked: false }, { status: 'ready', pending: false, price: '7,99 €' }));
    about();
    const s = screen.getByRole('region', { name: 'Licence' });
    expect(s).toHaveTextContent('Free trial');
    expect(s).toHaveTextContent('2 days left');
    expect(s).toHaveTextContent('Then 7,99 € for life: a one-time payment, no subscription.');
    expect(within(s).getByRole('button', { name: 'Buy · 7,99 €' })).toBeInTheDocument();
    expect(within(s).getByRole('button', { name: 'Restore purchase' })).toBeInTheDocument();
  });

  it('purchased, expired in a debug build, and no shell', () => {
    shell(info({ status: 'purchased', locked: false }));
    const a = about();
    expect(screen.getByRole('region', { name: 'Licence' })).toHaveTextContent('Lifetime licence active. Thank you!');
    expect(screen.queryByRole('button', { name: /Buy/ })).toBeNull();
    a.unmount();
    shell(info({ status: 'expired', locked: false, debug: true }));
    const b = about();
    expect(screen.getByRole('region', { name: 'Licence' })).toHaveTextContent('Debug build: the app is never locked.');
    b.unmount();
    delete window.NexusAndroid; resetLicenseForTests();
    about();
    expect(screen.getByRole('region', { name: 'Licence' })).toHaveTextContent('No licence information in this version');
  });
});
