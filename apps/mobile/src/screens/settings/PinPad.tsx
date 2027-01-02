import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Icon, TextField } from '@nexus/ui';
import { useT } from '../../i18n';
import { PAD_ROWS, PIN_LENGTH, activeTarget, pressPadKey, type PadKey } from './settingsModel';
import { useWideLayout } from './SettingsKit';

export interface PinTarget { label: string; value: string; onChange: (value: string) => void; autoComplete?: string }

const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, PIN_LENGTH);

/**
 * PIN entry (Module 9). TV: an on-screen numeric pad (1–9, Clear, 0, Delete) under one row of six dots per entry (a
 * new PIN and its confirmation share one pad: digits fill the first entry, then the next). The remote's number keys
 * and a keyboard type too; arrows move between keys like any grid (the app's remote controller). When the last entry
 * is full, `onComplete` runs (the form moves focus to its submit button). Phones: the usual numeric password fields
 * (system keyboard). Only the entry changes: what is done with the PIN stays with the caller.
 */
export function PinEntry({ targets, onComplete, autoFocus, pad = true }: { targets: readonly PinTarget[]; onComplete?: () => void; autoFocus?: boolean; pad?: boolean }) {
  const wide = useWideLayout();
  if (!pad || !wide) {
    return (<>
      {targets.map((x, i) => (
        <TextField key={x.label} label={x.label} type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={PIN_LENGTH} autoComplete={x.autoComplete ?? 'current-password'}
          value={x.value} onChange={(e) => x.onChange(digitsOnly(e.target.value))} autoFocus={autoFocus && i === 0} />
      ))}
    </>);
  }
  return <PinPad targets={targets} onComplete={onComplete} autoFocus={autoFocus} />;
}

export function PinPad({ targets, onComplete, autoFocus }: { targets: readonly PinTarget[]; onComplete?: () => void; autoFocus?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const values = targets.map((x) => x.value);
  const active = activeTarget(values);
  // The form clears the PIN after a wrong one (its submit button is then disabled and loses focus): focus goes back
  // to the pad's first key, so the remote never ends up nowhere.
  const joined = values.join('|');
  const hadDigits = useRef(false);
  useEffect(() => {
    const empty = values.every((v) => !v);
    if (empty && hadDigits.current) {
      const a = document.activeElement as HTMLButtonElement | null;
      if (!a || a === document.body || a.disabled) ref.current?.querySelector<HTMLElement>('[data-pin-key="1"]')?.focus({ preventScroll: true });
    }
    hadDigits.current = !empty;
  }, [joined]); // eslint-disable-line react-hooks/exhaustive-deps
  const press = (key: PadKey) => {
    const next = pressPadKey(values, key);
    next.forEach((v, i) => { if (v !== values[i]) targets[i]!.onChange(v); });
    // Once every entry is full: the caller moves on (after this render, so its submit button is enabled by then).
    if (onComplete && next.every((v) => v.length === PIN_LENGTH) && values.some((v) => v.length < PIN_LENGTH)) window.setTimeout(onComplete, 0);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key as PadKey); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); press('del'); }
  };
  const keyLabel = (k: PadKey) => (k === 'del' ? t('pinPad.delete') : k === 'clear' ? t('pinPad.clear') : k);
  return (
    <div ref={ref} className="pin-pad" role="group" aria-label={targets.map((x) => x.label).join(' · ')} onKeyDown={onKeyDown}>
      <div className="pin-pad__entries">
        {targets.map((x, i) => (
          <div key={x.label} className={`pin-pad__entry${i === active ? ' is-active' : ''}`}>
            <span className="pin-pad__label" id={`pin-pad-${i}`}>{x.label}</span>
            <span className="pin-pad__dots" aria-hidden="true">
              {Array.from({ length: PIN_LENGTH }, (_, d) => <span key={d} className={`pin-pad__dot${d < x.value.length ? ' is-filled' : ''}${i === active && d === x.value.length ? ' is-next' : ''}`} />)}
            </span>
            <span className="set-sr" aria-live="polite">{t('pinPad.entered', { count: x.value.length, total: PIN_LENGTH })}</span>
          </div>
        ))}
      </div>
      <div className="pin-pad__keys">
        {PAD_ROWS.flat().map((k) => (
          <button key={k} type="button" className={`pin-pad__key${k === 'del' || k === 'clear' ? ' pin-pad__key--action' : ''}`} data-pin-key={k}
            data-autofocus={autoFocus && k === '1' ? '' : undefined} data-nav-primary={k === '1' ? '' : undefined}
            aria-label={keyLabel(k)} onClick={() => press(k)}>
            {k === 'del' ? <Icon name="backspace" size={20} /> : k === 'clear' ? <span>{keyLabel(k)}</span> : k}
          </button>
        ))}
      </div>
    </div>
  );
}
