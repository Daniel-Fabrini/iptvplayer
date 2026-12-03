import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './renderApp';
import { DEMO_CHANNELS } from '../data/demo';
import { _resetProfiles, parental, setParentalPin } from '../state/parentalPin';

const PIN = '482916';
beforeEach(() => _resetProfiles());

describe('parental settings and profiles (UI)', () => {
  it('asks for the PIN before opening, adds a child profile blocking a group, and Live TV then hides it', async () => {
    await setParentalPin(PIN);
    const group = DEMO_CHANNELS[0]!.group;
    const hiddenName = DEMO_CHANNELS[0]!.name;
    const user = userEvent.setup();
    const { router } = renderApp('/settings/parental');
    await user.type(await screen.findByLabelText('Six-digit PIN'), PIN);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(await screen.findByRole('button', { name: 'Add child profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add child profile' });
    await user.click(within(within(dialog).getByRole('group', { name: 'Blocked provider groups' })).getByRole('checkbox', { name: group }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Use this profile' }));
    await waitFor(() => expect(parental().profile.kind).toBe('child'));

    await router.navigate('/live');
    await screen.findAllByRole('button', { name: new RegExp(DEMO_CHANNELS.find((c) => c.group !== group)!.name) });
    expect(screen.queryByText(hiddenName)).not.toBeInTheDocument();

    // Back in settings, the child profile cannot edit its rules without the PIN.
    await router.navigate('/settings/parental');
    expect(await screen.findByText(/A child profile is active/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add child profile' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Six-digit PIN'), PIN);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(parental().profile.kind).toBe('adult'));
  });
});
