import { useEffect, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';

export function SearchField({ onClear, ...rest }: InputHTMLAttributes<HTMLInputElement> & { onClear?: () => void }) {
  return (
    <label className="nx-search">
      <Icon name="search" size={20} />
      <input type="search" autoComplete="off" spellCheck={false} {...rest} />
      {rest.value && onClear && (
        <button type="button" className="nx-search__clear" aria-label="Clear search" onClick={onClear}><Icon name="close" size={16} /></button>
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
