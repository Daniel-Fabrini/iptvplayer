import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { localeStore } from '../../i18n';
import {
  ActionBar, ChoiceRow, ConfirmSheet, DestructiveRow, FactList, FormField, InlineConfirm, Notice, SettingsPage, SettingsRow, SettingsSection, SettingsState, ToggleRow,
} from './SettingsKit';

beforeEach(() => localeStore.set('en'));

describe('settings primitives (Module 9)', () => {
  it('page: title (h1), subtitle and a back button; sections are labelled by their heading', async () => {
    const onBack = vi.fn();
    render(<MemoryRouter><SettingsPage title="Player" subtitle="Buffer and languages" onBack={onBack}>
      <SettingsSection title="Live TV" description="Applies to channels"><SettingsRow label="Row" /></SettingsSection>
    </SettingsPage></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1, name: 'Player' })).toBeInTheDocument();
    expect(screen.getByText('Buffer and languages')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Live TV' })).toHaveTextContent('Applies to channels');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('rows: a button with label, description, value and chevron when it does something; plain text otherwise', async () => {
    const onClick = vi.fn();
    render(<div className="set-group">
      <SettingsRow icon="server" label="Sources" description="Lists and accounts" value="2 lists" onClick={onClick} />
      <SettingsRow label="Static" value="v1" />
    </div>);
    const row = screen.getByRole('button', { name: /^Sources/ });
    expect(row).toHaveTextContent('Lists and accounts');
    expect(row).toHaveTextContent('2 lists');
    expect(row.querySelector('.set-row__chevron')).not.toBeNull();
    await userEvent.setup().click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Static/ })).toBeNull();
    expect(screen.getByText('Static').closest('.set-row')).toHaveTextContent('v1');
  });

  it('toggle row: the whole row is the switch, named by its label and described by its hint', async () => {
    function Harness() { const [on, setOn] = useState(false); return <ToggleRow label="Subtitles" description="Shown when available" checked={on} onChange={setOn} />; }
    render(<Harness />);
    const sw = screen.getByRole('switch', { name: 'Subtitles' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('Shown when available');
    await userEvent.setup().click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('choice row: shows the current choice; OK opens a sheet of options (current one checked); choosing closes it', async () => {
    const onChange = vi.fn();
    function Harness() {
      const [v, setV] = useState<'a' | 'b'>('a');
      return <ChoiceRow label="Language" value={v} options={[{ value: 'a', label: 'English' }, { value: 'b', label: 'Español' }]} onChange={(x) => { setV(x); onChange(x); }} />;
    }
    render(<Harness />);
    const user = userEvent.setup();
    const row = screen.getByRole('button', { name: 'Language: English' });
    expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(row);
    const sheet = screen.getByRole('dialog', { name: 'Language' });
    expect(within(sheet).getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(sheet).getByRole('radio', { name: 'Español' }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('dialog', { name: 'Language' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Language: Español' })).toBeInTheDocument();
  });

  it('destructive row: nothing runs before the confirmation sheet; Cancel is the safe default', async () => {
    const onConfirm = vi.fn();
    render(<DestructiveRow label="Remove source" description="Its channels leave this device" confirmMessage="Remove “Mine”?" confirmLabel="Remove" onConfirm={onConfirm} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Remove source' }));
    const sheet = screen.getByRole('dialog', { name: 'Remove source' });
    expect(within(sheet).getByText('Remove “Mine”?')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-autofocus');
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Remove source' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Remove source' })).getByRole('button', { name: 'Remove' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('confirmation sheet and inline confirmation report the choice', async () => {
    const onConfirm = vi.fn(); const onCancel = vi.fn();
    const { unmount } = render(<ConfirmSheet open title="Restore" message="Replace current data?" confirmLabel="Replace" tone="danger" onConfirm={onConfirm} onCancel={onCancel} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    unmount();
    render(<InlineConfirm message="Delete group?" confirmLabel="Delete" onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole('alertdialog', { name: 'Delete group?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('form field: inline message only once the field was edited and left, or after a submit attempt; password reveal', async () => {
    const validate = (v: string) => (v.startsWith('http') ? undefined : 'Use http:// or https://.');
    function Harness({ force }: { force?: boolean }) {
      const [v, setV] = useState('');
      const [pw, setPw] = useState('');
      return (<>
        <FormField label="Server" value={v} onChange={setV} validate={validate} showErrors={force} />
        <FormField label="Password" type="password" value={pw} onChange={setPw} reveal={{ show: 'Show password', hide: 'Hide password' }} />
      </>);
    }
    const { rerender } = render(<Harness />);
    const user = userEvent.setup();
    expect(screen.queryByText('Use http:// or https://.')).toBeNull(); // untouched: no message yet
    await user.type(screen.getByLabelText('Server'), 'ftp');
    expect(screen.queryByText('Use http:// or https://.')).toBeNull(); // still typing
    await user.tab();
    expect(screen.getByText('Use http:// or https://.')).toBeInTheDocument();
    expect(screen.getByLabelText('Server')).toHaveAttribute('aria-invalid', 'true');
    rerender(<Harness force />);
    expect(screen.getByText('Use http:// or https://.')).toBeInTheDocument();

    const pw = screen.getByLabelText('Password');
    expect(pw).toHaveAttribute('type', 'password');
    // An eye button beside the input, on its line (Right from the end of the text reaches it with the remote).
    const eye = screen.getByRole('button', { name: 'Show password' });
    expect(eye.closest('.nx-field__row')).toBe(pw.parentElement);
    expect(eye).toHaveAttribute('aria-pressed', 'false');
    expect(eye.querySelector('svg')).not.toBeNull();
    // A tap keeps the focus (and a phone's keyboard) in the field.
    pw.focus();
    expect(fireEvent.mouseDown(eye)).toBe(false);
    await user.click(eye);
    expect(pw).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(pw).toHaveAttribute('type', 'password');
  });

  it('notices, facts, action bar and states', () => {
    render(<>
      <Notice tone="error" role="alert" title="Could not update">The provider did not answer.</Notice>
      <Notice tone="ok" role="status">Saved.</Notice>
      <FactList label="Details" items={[{ label: 'Type', value: 'Xtream Codes' }]} />
      <ActionBar><button type="button">Save</button></ActionBar>
      <SettingsState kind="empty" title="No sources" />
    </>);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update');
    expect(screen.getByRole('alert')).toHaveClass('set-notice--error');
    expect(screen.getByText('Saved.').closest('[role="status"]')).toHaveClass('set-notice--ok');
    expect(screen.getByText('Type').tagName).toBe('DT');
    expect(screen.getByText('No sources')).toBeInTheDocument();
  });
});
