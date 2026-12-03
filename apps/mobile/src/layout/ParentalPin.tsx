import { useState } from 'react';
import { checkParentalPin, setParentalPin, useParental } from '../state/parentalPin';

interface Props {
  /** What the PIN is for, e.g. "Enter your PIN to watch Aurora News." (shown when a PIN exists). */
  prompt: string;
  submitLabel: string;
  /** Called after the PIN was verified, or after a new PIN was created and saved. */
  onVerified: (created: boolean) => void;
}

const digitsOnly = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 6);

/** Create-or-verify form for the parental PIN, shared by Live TV and the player gate. */
export function ParentalPinForm({ prompt, submitLabel, onVerified }: Props) {
  const { pin: state } = useParental();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = state === 'none';

  if (state === 'unreadable') {
    return (
      <p className="source-alert" role="alert">
        The parental PIN saved on this device is damaged or cannot be read, so protected channels stay locked.
        To reset parental controls, clear NEXUS’s storage in your device settings (Settings → Apps → NEXUS → Storage).
      </p>
    );
  }

  const submit = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (creating) {
        if (!/^\d{6}$/.test(pin)) { setError('Choose a six-digit PIN.'); return; }
        if (pin !== confirm) { setError('The PINs do not match.'); return; }
        await setParentalPin(pin);
        onVerified(true);
        return;
      }
      const r = await checkParentalPin(pin);
      if (r.ok) { onVerified(false); return; }
      setPin('');
      if (r.reason === 'throttled') setError(`Too many incorrect PINs. Try again in ${Math.ceil((r.retryInMs ?? 0) / 1000)} seconds.`);
      else if (r.reason === 'unreadable') setError('The saved PIN cannot be read on this device.');
      else setError('Incorrect PIN. Try again.');
    } catch {
      setError('Could not save the PIN on this device. Nothing was changed.');
    } finally { setBusy(false); }
  };

  return (
    <form className="settings stack-sm" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="inline-note">{creating ? 'Create a six-digit PIN. It is stored only as a salted one-way hash on this device and is needed to watch protected channels.' : prompt}</p>
      <label className="stack-xs"><span className="nx-overline">{creating ? 'New six-digit PIN' : 'Six-digit PIN'}</span>
        <input className="field" type="password" inputMode="numeric" autoComplete={creating ? 'new-password' : 'current-password'} pattern="[0-9]{6}" maxLength={6}
          value={pin} onChange={(e) => setPin(digitsOnly(e.target.value))} autoFocus /></label>
      {creating && <label className="stack-xs"><span className="nx-overline">Confirm PIN</span>
        <input className="field" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" maxLength={6}
          value={confirm} onChange={(e) => setConfirm(digitsOnly(e.target.value))} /></label>}
      {error && <p className="source-alert" role="alert">{error}</p>}
      <button className="nx-btn nx-btn--primary nx-btn--block" type="submit" disabled={busy || pin.length !== 6 || (creating && confirm.length !== 6)}>
        {busy ? 'Please wait…' : creating ? 'Create PIN' : submitLabel}
      </button>
    </form>
  );
}
