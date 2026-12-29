import { useEffect, useId, useRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Icon } from './Icon';
import { useUiStrings } from './Strings';

export function SearchField({ onClear, ...rest }: InputHTMLAttributes<HTMLInputElement> & { onClear?: () => void }) {
  const strings = useUiStrings();
  return (
    <label className="nx-search">
      <Icon name="search" size={20} />
      <input type="search" autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search" {...rest} />
      {rest.value && onClear && (
        <button type="button" className="nx-search__clear" aria-label={strings.clearSearch} onClick={onClear}><Icon name="close" size={16} /></button>
      )}
    </label>
  );
}

export interface ChipProps {
  selected?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

export function Chip({ selected, onClick, children }: ChipProps) {
  return (
    <button type="button" className={`nx-chip${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={onClick}>{children}</button>
  );
}

/** Horizontally scrolling chip row that keeps the selected chip in view. */
export function ChipRow({ children, label }: { children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('.is-selected')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  });
  return <div ref={ref} className="nx-chip-row" role="group" aria-label={label}>{children}</div>;
}

export interface SegmentedProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}

export function SegmentedControl<T extends string>({ options, value, onChange, label }: SegmentedProps<T>) {
  return (
    <div className="nx-segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value}
          className={o.value === value ? 'is-selected' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string;
  /** A control beside the input, on its line (a password's show / hide button). */
  end?: ReactNode;
}

/** Labelled text input with hint and inline error (form fields: sources, accounts). */
export function TextField({ label, hint, error, end, className = '', ...rest }: TextFieldProps) {
  const id = useId();
  const input = (
    <input id={id} className="nx-field__input" aria-invalid={!!error || undefined}
      aria-describedby={hint || error ? `${id}-d` : undefined} autoComplete="off" spellCheck={false} {...rest} />
  );
  return (
    <div className={`nx-field${error ? ' is-invalid' : ''} ${className}`}>
      <label htmlFor={id} className="nx-field__label">{label}</label>
      {end ? <div className="nx-field__row">{input}{end}</div> : input}
      {(error || hint) && <p id={`${id}-d`} className={error ? 'nx-field__error' : 'nx-field__hint'}>{error ?? hint}</p>}
    </div>
  );
}

export function TextArea({ label, hint, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="nx-field">
      <label htmlFor={id} className="nx-field__label">{label}</label>
      <textarea id={id} className="nx-field__input nx-field__input--area" spellCheck={false} {...rest} />
      {hint && <p className="nx-field__hint">{hint}</p>}
    </div>
  );
}

/** On/off switch (role="switch"). */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className={`nx-switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="nx-switch__thumb" />
    </button>
  );
}

/** Checkbox with a multi-line label (consents, attestations). */
export function CheckField({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className={`nx-check${checked ? ' is-checked' : ''}`}>
      {/* OK on a TV remote sends Enter, which browsers don't treat as a checkbox toggle. */}
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onChange(!checked); } }} />
      <span className="nx-check__box" aria-hidden="true"><Icon name="check" size={16} /></span>
      <span className="nx-check__label">{children}</span>
    </label>
  );
}
