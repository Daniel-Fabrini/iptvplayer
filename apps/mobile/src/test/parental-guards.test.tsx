import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Channel } from '@nexus/core';
import { renderApp } from './renderApp';
import { DEMO_CHANNELS } from '../data/demo';
import {
  _resetProfiles, checkParentalPin, parental, resetParentalSession, saveProfile, setChannelLocked, setParentalPin, switchProfile,
} from '../state/parentalPin';
import { localeStore } from '../i18n';

/**
 * Module 9 changed how the parental screens look, not what they allow. Every action the PIN guarded before still asks
 * for it, on phones (masked numeric fields) and on TV (the on-screen numeric pad): opening parental settings, editing /
 * deleting child profiles, changing the PIN, leaving a child profile, showing adult channels, unlocking a protected
 * channel. A wrong PIN never gets through.
 */
const PIN = '482916';
const [first] = DEMO_CHANNELS as [Channel];
const original = window.matchMedia;
const tv = () => {
  window.matchMedia = ((q: string) => ({ matches: /min-width: 760px|pointer: none/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
};
beforeEach(() => { localeStore.set('en'); localStorage.clear(); _resetProfiles(); resetParentalSession(); });
afterEach(() => { window.matchMedia = original; resetParentalSession(); });

async function typePin(scope: HTMLElement, label: string, pin: string, user: ReturnType<typeof userEvent.setup>) {
  await user.type(within(scope).getByLabelText(label), pin);
}

describe('PIN guards on the parental screens (Module 9)', () => {
  it('TV (runs first: the page then is still locked): the PIN prompt is the on-screen numeric pad; a wrong PIN stays locked', async () => {
    tv();
    await setParentalPin(PIN);
    const user = userEvent.setup();
    renderApp('/settings/parental');
    const main = await screen.findByRole('main');
    const pad = await within(main).findByRole('group', { name: 'Six-digit PIN' });
    expect(within(main).queryByLabelText('Six-digit PIN', { selector: 'input' })).toBeNull(); // no text field, no system keyboard
    for (const k of '123456') await user.click(within(pad).getByRole('button', { name: k }));
    await user.click(within(main).getByRole('button', { name: 'Open' }));
    expect(await within(main).findByRole('alert')).toHaveTextContent('Incorrect PIN');
    expect(within(main).queryByRole('button', { name: 'Change PIN' })).toBeNull();
    // The remote's number keys type on the pad too (the right PIN is entered in the next test, on a phone).
    for (const k of '4829') fireEvent.keyDown(within(main).getByRole('group', { name: 'Six-digit PIN' }), { key: k });
    expect(main.querySelectorAll('.pin-pad__dot.is-filled')).toHaveLength(4);
    expect(within(main).getByRole('button', { name: 'Open' })).toBeDisabled();
  });

  it('opening parental settings needs the PIN: no profile controls before it, a wrong PIN stays locked', async () => {
    await setParentalPin(PIN);
    saveProfile({ name: 'Rita', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    const user = userEvent.setup();
    renderApp('/settings/parental');
    const main = await screen.findByRole('main');
    expect(await within(main).findByText('Enter your PIN to open parental settings.')).toBeInTheDocument();
    for (const name of ['Change PIN', 'Add child profile', 'Edit Rita']) expect(within(main).queryByRole('button', { name })).toBeNull();
    await typePin(main, 'Six-digit PIN', '111111', user);
    await user.click(within(main).getByRole('button', { name: 'Open' }));
    expect(await within(main).findByRole('alert')).toHaveTextContent('Incorrect PIN');
    expect(within(main).queryByRole('button', { name: 'Edit Rita' })).toBeNull();
    await typePin(main, 'Six-digit PIN', PIN, user);
    await user.click(within(main).getByRole('button', { name: 'Open' }));
    // Editing and deleting a child profile are reachable only now; deleting also asks for confirmation.
    await user.click(await within(main).findByRole('button', { name: 'Edit Rita' }));
    const editor = await screen.findByRole('dialog', { name: 'Edit Rita' });
    await user.click(within(editor).getByRole('button', { name: 'Delete profile' }));
    expect(parental().profiles.map((p) => p.name)).toContain('Rita'); // nothing deleted before confirming
    expect(within(editor).getByRole('alertdialog')).toHaveTextContent('Delete the profile “Rita”?');
  });

  it('changing the PIN asks for the current one first; a wrong current PIN changes nothing', async () => {
    await setParentalPin(PIN);
    const user = userEvent.setup();
    renderApp('/settings/parental');
    const main = await screen.findByRole('main');
    await screen.findByRole('heading', { level: 1 });
    // The page stays open for the session once the PIN was entered (unchanged behaviour): enter it when asked.
    const field = within(main).queryByLabelText('Six-digit PIN');
    if (field) { await user.type(field, PIN); await user.click(within(main).getByRole('button', { name: 'Open' })); }
    await user.click(await within(main).findByRole('button', { name: 'Change PIN' }));
    const sheet = await screen.findByRole('dialog', { name: 'Change PIN' });
    expect(within(sheet).getByText('Enter your current PIN.')).toBeInTheDocument();
    await typePin(sheet, 'Six-digit PIN', '000000', user);
    await user.click(within(sheet).getByRole('button', { name: 'Continue' }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent('Incorrect PIN');
    expect(within(sheet).queryByLabelText('New six-digit PIN')).toBeNull();
    expect(await checkParentalPin(PIN)).toEqual({ ok: true });
  });

  it('leaving a child profile needs the PIN (parental page); a wrong PIN keeps the child profile', async () => {
    await setParentalPin(PIN);
    const kid = saveProfile({ name: 'Rita', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });
    expect(await switchProfile(kid.id)).toEqual({ ok: true });
    const user = userEvent.setup();
    renderApp('/settings/parental');
    const main = await screen.findByRole('main');
    expect(await within(main).findByText(/A child profile is active/)).toBeInTheDocument();
    await typePin(main, 'Six-digit PIN', '999999', user);
    await user.click(within(main).getByRole('button', { name: 'Continue' }));
    expect(await within(main).findByRole('alert')).toHaveTextContent('Incorrect PIN');
    expect(parental().profile.kind).toBe('child');
    await typePin(main, 'Six-digit PIN', PIN, user);
    await user.click(within(main).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(parental().profile.kind).toBe('adult'));
  });

  it('showing adult channels and unlocking a protected channel still ask for the PIN', async () => {
    await setParentalPin(PIN);
    const user = userEvent.setup();
    const { unmount } = renderApp('/live');
    await user.click(await screen.findByRole('button', { name: 'Filters' }));
    await user.click(await screen.findByRole('switch', { name: 'Show adult channels' }));
    const sheet = await screen.findByRole('dialog', { name: 'Parental controls' });
    expect(within(sheet).getByText(/Enter your six-digit PIN to show adult channels/)).toBeInTheDocument();
    expect(parental().adultUnlocked).toBe(false);
    unmount();

    setChannelLocked(first.key, true);
    renderApp('/live');
    const list = await screen.findByRole('list', { name: 'Channels' });
    fireEvent.keyDown(list.querySelector('.live-channel-with-guide')!, { key: 'ContextMenu' });
    await user.click(await screen.findByRole('button', { name: 'Unlock channel' }));
    const unlock = await screen.findByRole('dialog', { name: 'Unlock channel' });
    expect(within(unlock).getByLabelText('Six-digit PIN')).toHaveAttribute('type', 'password');
    expect(parental().locked.has(first.key)).toBe(true);
  });

});
