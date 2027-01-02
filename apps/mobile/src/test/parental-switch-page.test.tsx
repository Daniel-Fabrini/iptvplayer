import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { _resetProfiles, parental, resetParentalSession, saveProfile, setParentalPin } from '../state/parentalPin';
import { localeStore } from '../i18n';

/**
 * Device test (test APK 3): "Use this profile" on a child profile in Parental settings looked like it did nothing.
 * The switch happened, the page (adult only) turned into the PIN gate at once, and the PIN there switched back to the
 * adult profile, under a stale "Using profile Kids" message. Now the app leaves for Home in the child profile; the
 * rules (free into a child profile, PIN to leave it, the gate for this page) are unchanged.
 */
const PIN = '482916';
beforeEach(() => { localeStore.set('en'); localStorage.clear(); _resetProfiles(); resetParentalSession(); });
afterEach(() => { resetParentalSession(); });

describe('Parental settings: switching to a child profile', () => {
  it('goes to Home in the child profile; opening the page again asks for the PIN, which switches back, with no stale message', async () => {
    await setParentalPin(PIN);
    saveProfile({ name: 'Kids', kind: 'child', blockedGroups: [], blockedCategories: ['kids'], blockedChannels: [] });
    const user = userEvent.setup();
    const { router } = renderApp('/settings/parental');
    const main = await screen.findByRole('main');
    await user.type(within(main).getByLabelText('Six-digit PIN'), PIN);
    await user.click(within(main).getByRole('button', { name: 'Open' }));
    await user.click(await within(main).findByRole('button', { name: /^Kids/ }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/home'));
    expect(parental().profile.name).toBe('Kids');
    expect(screen.getByRole('button', { name: /^Profile: Kids/ })).toBeInTheDocument(); // the header avatar follows

    // Back to the page: the gate (the PIN leaves the child profile), then the page with no "Using profile Kids".
    await router.navigate('/settings/parental');
    const gate = await screen.findByRole('main');
    expect(await within(gate).findByText(/which switches back to the adult profile/)).toBeInTheDocument();
    expect(within(gate).queryByRole('button', { name: 'Change PIN' })).toBeNull(); // still locked for the child
    await user.type(within(gate).getAllByLabelText('Six-digit PIN')[0]!, PIN);
    await user.click(within(gate).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(parental().profile.kind).toBe('adult'));
    expect(await within(screen.getByRole('main')).findByRole('button', { name: 'Change PIN' })).toBeInTheDocument();
    expect(screen.queryByText(/Using profile Kids/)).toBeNull();
  });
});
