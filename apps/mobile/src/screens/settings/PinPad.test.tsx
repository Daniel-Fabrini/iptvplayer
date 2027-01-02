import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { localeStore } from '../../i18n';
import { PinEntry } from './PinPad';

const wide = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && /min-width: 760px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
};
const original = window.matchMedia;
beforeEach(() => localeStore.set('en'));
afterEach(() => { window.matchMedia = original; });

function Harness({ confirm = false, onComplete }: { confirm?: boolean; onComplete?: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  return (<>
    <PinEntry onComplete={onComplete} targets={[{ label: 'New PIN', value: a, onChange: setA }, ...(confirm ? [{ label: 'Confirm PIN', value: b, onChange: setB }] : [])]} />
    <output data-testid="values">{`${a}|${b}`}</output>
  </>);
}
const values = () => screen.getByTestId('values').textContent;
const filled = () => document.querySelectorAll('.pin-pad__dot.is-filled').length;

describe('PIN entry (Module 9)', () => {
  it('TV: an on-screen numeric pad; keys, the remote’s number keys, Delete and Clear; never a text field', async () => {
    wide(true);
    const onComplete = vi.fn();
    render(<Harness confirm onComplete={onComplete} />);
    expect(document.querySelector('input')).toBeNull(); // no system keyboard on the TV
    expect(screen.getByRole('group', { name: 'New PIN · Confirm PIN' })).toBeInTheDocument();
    const keys = [...document.querySelectorAll('.pin-pad__key')].map((k) => k.getAttribute('aria-label'));
    expect(keys).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Delete']);

    const user = userEvent.setup();
    for (const k of ['4', '8', '2']) await user.click(screen.getByRole('button', { name: k }));
    expect(values()).toBe('482|');
    expect(filled()).toBe(3);
    // The remote's digits (and a keyboard) type wherever focus is on the pad.
    const pad = screen.getByRole('group');
    for (const k of ['9', '1', '6', '4']) fireEvent.keyDown(pad, { key: k });
    expect(values()).toBe('482916|4');
    fireEvent.keyDown(pad, { key: 'Backspace' });
    expect(values()).toBe('482916|');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(values()).toBe('48291|');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(values()).toBe('|');

    for (const k of '482916482916'.split('')) fireEvent.keyDown(pad, { key: k });
    expect(values()).toBe('482916|482916');
    await new Promise((r) => setTimeout(r, 5));
    expect(onComplete).toHaveBeenCalledTimes(1); // the form then moves focus to its submit button
    expect(screen.getAllByText('6 of 6 digits entered', { selector: '.set-sr' })).toHaveLength(2);
  });

  it('phones: the usual masked numeric fields (system keyboard), digits only', async () => {
    wide(false);
    render(<Harness confirm />);
    const field = screen.getByLabelText('New PIN');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    await userEvent.setup().type(field, '12ab34567');
    expect(values()).toBe('123456|');
    expect(screen.getByLabelText('Confirm PIN')).toHaveAttribute('type', 'password');
    expect(document.querySelector('.pin-pad')).toBeNull();
  });
});
