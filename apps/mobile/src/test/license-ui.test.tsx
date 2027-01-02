import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { installLicenseHook, resetLicenseForTests } from '../state/license';

const json = (o: Record<string, unknown>, billing: Record<string, unknown> = { status: 'ready', pending: false, price: 'R$ 7,99' }) =>
  JSON.stringify({ channel: 'production', debug: false, status: 'trial', daysLeft: 2, periodDays: 3, locked: false, billing, ...o });

function shell(license: string) {
  const bridge = { play: () => true, version: () => 't', licenseInfo: vi.fn(() => license), billingBuy: vi.fn(() => true), billingRestore: vi.fn(() => true) };
  window.NexusAndroid = bridge;
  installLicenseHook();
  resetLicenseForTests();
  return bridge;
}

describe('licence UI', () => {
  afterEach(() => { delete window.NexusAndroid; resetLicenseForTests(); });

  it('Home shows the trial card with the Play price; Buy calls billing; dismiss hides it', async () => {
    const bridge = shell(json({}));
    const user = userEvent.setup();
    renderApp('/home');
    const card = await screen.findByRole('status', { name: 'Licence' });
    expect(card).toHaveTextContent('Free trial · 2 days left');
    expect(card).toHaveTextContent('Then R$ 7,99 for life: a one-time payment, no subscription.');
    await user.click(within(card).getByRole('button', { name: /Buy/ }));
    expect(bridge.billingBuy).toHaveBeenCalled();
    await user.click(within(card).getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByRole('status', { name: 'Licence' })).toBeNull();
  });

  it('closed channel: informational card, nothing locked', async () => {
    shell(json({ channel: 'closed', status: 'closed', daysLeft: 10, periodDays: 16 }, { status: 'idle', pending: false }));
    renderApp('/home');
    const card = await screen.findByRole('status', { name: 'Licence' });
    expect(card).toHaveTextContent('Closed test');
    expect(card).toHaveTextContent('10 days left');
    expect(within(card).queryByRole('button', { name: /Buy/ })).toBeNull();
  });

  it('expired trial locks the app behind the paywall, except Settings and About; a purchase unlocks it', async () => {
    const bridge = shell(json({ status: 'expired', daysLeft: 0, locked: true }));
    const user = userEvent.setup();
    const { router } = renderApp('/live');
    expect(await screen.findByRole('heading', { name: 'Your free trial has ended' })).toBeInTheDocument();
    const buy = screen.getByRole('button', { name: 'Buy · R$ 7,99' });
    expect(buy).toHaveAttribute('data-nav-primary');
    await user.click(screen.getByRole('button', { name: 'Restore purchase' }));
    expect(bridge.billingRestore).toHaveBeenCalled();
    await act(() => router.navigate('/settings/about'));
    expect(await screen.findByRole('heading', { name: 'Licence' })).toBeInTheDocument();
    await act(() => router.navigate('/home'));
    expect(await screen.findByRole('heading', { name: 'Your free trial has ended' })).toBeInTheDocument();
    act(() => { window.__nexusLicense?.(json({ status: 'purchased', daysLeft: 0, locked: false })); });
    expect(screen.queryByRole('heading', { name: 'Your free trial has ended' })).toBeNull();
    expect(screen.queryByRole('status', { name: 'Licence' })).toBeNull();
  });

  it('without Play Billing: explains it, and Buy reconnects to Play instead of buying', async () => {
    const bridge = shell(json({ status: 'expired', daysLeft: 0, locked: true }, { status: 'unavailable', pending: false }));
    renderApp('/cinema');
    expect(await screen.findByText('Purchase available only in the Play Store version')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /Buy/ }));
    expect(bridge.billingBuy).not.toHaveBeenCalled();
    expect(bridge.billingRestore).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/Install PIPO from the Google Play Store/);
    expect(screen.getAllByText(/7,99 €/).length).toBeGreaterThan(0);
  });

  it('debug builds never lock', async () => {
    shell(json({ status: 'expired', daysLeft: 0, locked: false, debug: true }));
    renderApp('/settings/player');
    expect(screen.queryByRole('heading', { name: 'Your free trial has ended' })).toBeNull();
  });
});
