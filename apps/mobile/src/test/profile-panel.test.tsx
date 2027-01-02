import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { _resetProfiles, parental, saveProfile, setParentalPin, switchProfile } from '../state/parentalPin';
import { isIncognito } from '../state/incognito';
import { library } from '../state/library';
import { handleSystemBack } from '../native/bridge';

/** Module 7 — the profile panel beside the header avatar: profiles (PIN rules unchanged), add / manage, Settings, incognito. */
const PIN = '482916';
const avatar = () => screen.getByRole('button', { name: /^Profile: / });
async function openPanel(path = '/home') {
  const user = userEvent.setup();
  const r = renderApp(path);
  await user.click(await screen.findByRole('button', { name: /^Profile: Main \(adult\)/ }));
  return { user, ...r, panel: await screen.findByRole('dialog', { name: 'Profiles' }) };
}
async function withChild() {
  await setParentalPin(PIN);
  return saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
}

beforeEach(() => _resetProfiles());

describe('profile panel', () => {
  it('the avatar opens a floating panel: active profile, the others, add / manage profiles, Settings, incognito', async () => {
    await withChild();
    const { panel, user, router } = await openPanel();
    expect(avatar()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(avatar()).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByText('Main (adult)')).toBeInTheDocument();
    expect(within(panel).getByText('Active')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Switch to Kids' })).toBeInTheDocument();
    for (const name of ['Add profile', 'Manage profiles', 'Settings']) expect(within(panel).getByRole('button', { name })).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: /Incognito mode/ })).toHaveAttribute('aria-checked', 'false');
    // Focus starts on the first item; Back / Escape (the dialog's cancel) closes and focus returns to the avatar.
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Switch to Kids' }));
    expect(handleSystemBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Profiles' })).toBeNull());
    expect(document.activeElement).toBe(avatar());
    await user.click(avatar());
    await user.click(within(await screen.findByRole('dialog', { name: 'Profiles' })).getByRole('button', { name: 'Manage profiles' }));
    expect(router.state.location.pathname).toBe('/settings/parental');
  });

  it('switching into a child profile is free; leaving it needs the PIN (wrong PIN refused, right PIN switches)', async () => {
    const kid = await withChild();
    const { panel, user } = await openPanel();
    await user.click(within(panel).getByRole('button', { name: 'Switch to Kids' }));
    await waitFor(() => expect(parental().profile.id).toBe(kid.id));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Profiles' })).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Profile: Kids' }));
    const again = await screen.findByRole('dialog', { name: 'Profiles' });
    await user.click(within(again).getByRole('button', { name: 'Switch to Main (adult), PIN needed' }));
    expect(await within(again).findByText('Enter the parental PIN to switch to Main (adult).')).toBeInTheDocument();
    const field = within(again).getByLabelText('Six-digit PIN');
    await user.type(field, '000000');
    await user.click(within(again).getByRole('button', { name: 'Continue' }));
    expect(await within(again).findByRole('alert')).toHaveTextContent(/wrong|incorrect/i);
    expect(parental().profile.id).toBe(kid.id);
    await user.type(within(again).getByLabelText('Six-digit PIN'), PIN);
    await user.click(within(again).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(parental().profile.id).toBe('main'));
  });

  it('incognito: on from the panel, shown on the avatar and in the panel, off again; nothing recorded meanwhile', async () => {
    const { panel, user } = await openPanel();
    await user.click(within(panel).getByRole('switch', { name: /Incognito mode/ }));
    expect(isIncognito()).toBe(true);
    expect(within(panel).getByRole('switch', { name: /Incognito mode/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(panel).getByRole('status')).toHaveTextContent('Incognito mode is on');
    expect(avatar()).toHaveAccessibleName('Profile: Main (adult), Incognito mode is on');
    library.saveProgress('movie:1', 600, 6000);
    expect(library.get().progress).toEqual({});
    await user.click(within(panel).getByRole('switch', { name: /Incognito mode/ }));
    expect(isIncognito()).toBe(false);
    expect(avatar()).toHaveAccessibleName('Profile: Main (adult)');
  });

  it('a child profile shows incognito disabled, with the reason', async () => {
    const kid = await withChild();
    await switchProfile(kid.id);
    const user = userEvent.setup();
    renderApp('/home');
    await user.click(await screen.findByRole('button', { name: 'Profile: Kids' }));
    const panel = await screen.findByRole('dialog', { name: 'Profiles' });
    const toggle = within(panel).getByRole('switch', { name: /Incognito mode/ });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveTextContent('Not available in child profiles.');
    await user.click(toggle);
    expect(isIncognito()).toBe(false);
  });

  it('"Add profile" opens the existing flow: after the PIN, the new child profile sheet', async () => {
    await setParentalPin(PIN);
    const { panel, user, router } = await openPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add profile' }));
    expect(router.state.location.pathname).toBe('/settings/parental');
    await user.type(await screen.findByLabelText('Six-digit PIN'), PIN);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByRole('dialog', { name: 'Add child profile' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('without a PIN yet, "Add profile" starts by creating it (child profiles need one)', async () => {
    const { panel, user } = await openPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add profile' }));
    expect(await screen.findByLabelText('New six-digit PIN')).toBeInTheDocument();
  });
});
