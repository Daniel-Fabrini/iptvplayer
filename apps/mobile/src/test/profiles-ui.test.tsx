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
    await user.click(await screen.findByRole('button', { name: /Use this profile/ }));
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

  it('creating the PIN keeps the page open; each profile row is one wide button (remote target) that switches to it', async () => {
    const user = userEvent.setup();
    renderApp('/settings/parental');
    await user.click(await screen.findByRole('button', { name: 'Create PIN' }));
    const pinDialog = await screen.findByRole('dialog');
    await user.type(within(pinDialog).getByLabelText('New six-digit PIN'), PIN);
    await user.type(within(pinDialog).getByLabelText(/Confirm/), PIN);
    await user.click(within(pinDialog).getByRole('button', { name: /Create PIN/ }));
    // No "enter the PIN to open" right after creating it.
    await user.click(await screen.findByRole('button', { name: 'Add child profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add child profile' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    const rows = await screen.findAllByRole('button', { name: /Adult|Child/ });
    const main = rows.find((b) => b.classList.contains('profile-row__main') && b.getAttribute('aria-current'))!;
    const kid = rows.find((b) => b.classList.contains('profile-row__main') && !b.getAttribute('aria-current'))!;
    expect(main).toBeTruthy();
    expect(kid).toHaveTextContent('Use this profile');
    // Document order = remote order: Change PIN → profile rows → Add child profile.
    const order = [screen.getByRole('button', { name: 'Change PIN' }), main, kid, screen.getByRole('button', { name: 'Add child profile' })];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(kid);
    await waitFor(() => expect(parental().profile.kind).toBe('child'));
  });

  it('the child profile sheet keeps Cancel / Save in a sticky footer; Right from any item jumps to Save, Left returns', async () => {
    await setParentalPin(PIN);
    const user = userEvent.setup();
    renderApp('/settings/parental');
    await screen.findByRole('heading', { level: 1 });
    const pinField = screen.queryByLabelText('Six-digit PIN'); // the page stays unlocked for the session once opened
    if (pinField) { await user.type(pinField, PIN); await user.click(screen.getByRole('button', { name: 'Open' })); }
    await user.click(await screen.findByRole('button', { name: 'Add child profile' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add child profile' });
    const footer = dialog.querySelector('.profile-editor__actions')!;
    const save = within(footer as HTMLElement).getByRole('button', { name: 'Save' });
    expect(within(footer as HTMLElement).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    const boxes = within(dialog).getAllByRole('checkbox');
    const item = boxes[Math.floor(boxes.length / 2)]!;
    item.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(save);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(item);
    await user.click(within(footer as HTMLElement).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add child profile' })).not.toBeInTheDocument());
  });
});
