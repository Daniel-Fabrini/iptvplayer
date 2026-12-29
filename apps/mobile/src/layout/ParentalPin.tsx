import { useRef, useState } from 'react';
import { Button, TextField } from '@nexus/ui';
import { checkParentalPin, setParentalPin, useParental } from '../state/parentalPin';
import { useT } from '../i18n';
import { PinEntry } from '../screens/settings/PinPad';

interface Props {
  /** What the PIN is for, e.g. "Enter your PIN to watch Aurora News." (shown when a PIN exists). */
  prompt: string;
  submitLabel: string;
  /** Called after the PIN was verified, or after a new PIN was created and saved. */
  onVerified: (created: boolean) => void;
  /** Ask for a new PIN even though one exists (the caller verified the current PIN first). */
  replace?: boolean;
  /** TV: type the PIN on the on-screen numeric pad (Module 9, Parental settings). Entry only: the checks are unchanged. */
  pad?: boolean;
}

const digitsOnly = (v: string) => v.replace(/[^0-9]/g, '').slice(0, 6);

/** Create-or-verify form for the parental PIN, shared by Live TV and the player gate. */
export function ParentalPinForm({ prompt, submitLabel, onVerified, replace = false, pad = false }: Props) {
  const t = useT();
  const { pin: state } = useParental();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitRef = useRef<HTMLButtonElement>(null);
  const creating = state === 'none' || (replace && state === 'set');

  if (state === 'unreadable') {
    return (
      <p className="source-alert" role="alert">{t('pin.unreadable')}</p>
    );
  }

  const submit = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (creating) {
        if (!/^\d{6}$/.test(pin)) { setError(t('pin.choose')); return; }
        if (pin !== confirm) { setError(t('pin.mismatch')); return; }
        await setParentalPin(pin);
        onVerified(true);
        return;
      }
      const r = await checkParentalPin(pin);
      if (r.ok) { onVerified(false); return; }
      setPin('');
      if (r.reason === 'throttled') setError(t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }));
      else if (r.reason === 'unreadable') setError(t('pin.cannotRead'));
      else setError(t('pin.wrong'));
    } catch {
      setError(t('pin.saveFailed'));
    } finally { setBusy(false); }
  };

  return (
    <form className="settings stack-sm" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="inline-note">{replace ? t('pin.chooseNew') : creating ? t('pin.createExplain') : prompt}</p>
      {pad ? (
        <PinEntry autoFocus onComplete={() => submitRef.current?.focus()} targets={[
          { label: creating ? t('pin.newLabel') : t('pin.label'), value: pin, onChange: (v) => setPin(digitsOnly(v)), autoComplete: creating ? 'new-password' : 'current-password' },
          ...(creating ? [{ label: t('pin.confirmLabel'), value: confirm, onChange: (v: string) => setConfirm(digitsOnly(v)), autoComplete: 'new-password' }] : []),
        ]} />
      ) : (<>
        <TextField label={creating ? t('pin.newLabel') : t('pin.label')} type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
          autoComplete={creating ? 'new-password' : 'current-password'} value={pin} onChange={(e) => setPin(digitsOnly(e.target.value))} autoFocus />
        {creating && <TextField label={t('pin.confirmLabel')} type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
          autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(digitsOnly(e.target.value))} />}
      </>)}
      {error && <p className="source-alert" role="alert">{error}</p>}
      <Button ref={submitRef} type="submit" block disabled={busy || pin.length !== 6 || (creating && confirm.length !== 6)}>
        {busy ? t('pin.wait') : replace ? t('pin.saveNew') : creating ? t('pin.create') : submitLabel}
      </Button>
    </form>
  );
}
