import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { IconButton } from './Button';
import { useUiStrings } from './Strings';

export interface TabItem {
  key: string;
  label: string;
  icon: IconName;
  href: string;
}

/** Bottom tab bar. Uses plain links so it works with any router (hash URLs in the prototype). */
export function TabBar({ items, activeKey, onNavigate, label }: { items: readonly TabItem[]; activeKey?: string; onNavigate?: (item: TabItem) => void; label?: string }) {
  const strings = useUiStrings();
  return (
    <nav className="nx-tabbar" aria-label={label ?? strings.mainNavigation}>
      {items.map((it) => {
        const active = it.key === activeKey;
        return (
          <a key={it.key} href={it.href} className={`nx-tabbar__item${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}
            onClick={onNavigate ? (e) => { e.preventDefault(); onNavigate(it); } : undefined}>
            <Icon name={it.icon} size={24} />
            <span>{it.label}</span>
          </a>
        );
      })}
    </nav>
  );
}

export function AppBar({ title, leading, trailing }: { title?: ReactNode; leading?: ReactNode; trailing?: ReactNode }) {
  return (
    <header className="nx-appbar">
      <div className="nx-appbar__leading">{leading}</div>
      <div className="nx-appbar__title">{title}</div>
      <div className="nx-appbar__trailing">{trailing}</div>
    </header>
  );
}

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 'full': fills the screen (wide content such as the TV guide); 'wide': a large centred panel on TVs (details). */
  size?: 'auto' | 'full' | 'wide';
  /** Accessible name of the close button (localised by the app). */
  closeLabel?: string;
}

/** Modal bottom sheet (native <dialog>: focus trapping, Esc to close, inert background). */
export function Sheet({ open, title, onClose, children, size = 'auto', closeLabel }: SheetProps) {
  const strings = useUiStrings();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal?.() ?? d.setAttribute('open', '');
      // The content's own first action (e.g. Play) takes focus instead of the close button.
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    }
    if (!open && d.open) d.close?.() ?? d.removeAttribute('open');
  }, [open]);
  return (
    <dialog ref={ref} className={`nx-sheet${size === 'full' ? ' nx-sheet--full' : size === 'wide' ? ' nx-sheet--wide' : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className="nx-sheet__panel">
          <span className="nx-sheet__grip" aria-hidden="true" />
          <div className="nx-sheet__header">
            <h2 className="nx-title3">{title}</h2>
            <IconButton icon="close" label={closeLabel ?? strings.close} size="sm" onClick={onClose} />
          </div>
          <div className="nx-sheet__body">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export interface OptionListProps<T> {
  label: string;
  options: readonly { value: T; label: string; detail?: string }[];
  value: T;
  onChange: (v: T) => void;
}

/** Single-choice list used by player settings (tracks, quality, aspect). */
export function OptionList<T extends string | number>({ label, options, value, onChange }: OptionListProps<T>) {
  return (
    <div className="nx-options" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value}
          className={`nx-option${o.value === value ? ' is-selected' : ''}`} onClick={() => onChange(o.value)}>
          <span className="nx-option__label">{o.label}{o.detail && <em>{o.detail}</em>}</span>
          {o.value === value && <Icon name="check" size={20} />}
        </button>
      ))}
    </div>
  );
}
