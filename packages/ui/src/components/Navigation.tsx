import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { IconButton } from './Button';
import { useUiStrings } from './Strings';

export interface TabItem {
  key: string;
  label: string;
  icon: IconName;
  href: string;
  /** PillNav: show only the icon (the label stays the accessible name and tooltip). */
  iconOnly?: boolean;
}

/** Bottom tab bar (phones). Uses plain links so it works with any router (hash URLs in the prototype). */
export function TabBar({ items, activeKey, onNavigate, label }: { items: readonly TabItem[]; activeKey?: string; onNavigate?: (item: TabItem) => void; label?: string }) {
  const strings = useUiStrings();
  return (
    <nav className="nx-tabbar" aria-label={label ?? strings.mainNavigation}>
      {items.map((it) => {
        const active = it.key === activeKey;
        return (
          <a key={it.key} href={it.href} className={`nx-tabbar__item${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}
            onClick={onNavigate ? (e) => { e.preventDefault(); onNavigate(it); } : undefined}>
            <span className="nx-tabbar__icon" aria-hidden="true"><Icon name={it.icon} size={22} /></span>
            <span>{it.label}</span>
          </a>
        );
      })}
    </nav>
  );
}

/**
 * Pill-shaped segmented navigation (the app header on TV / wide screens): one row of links, the current one
 * filled (Ivory, dark text) and marked `aria-current="page"` (remote navigation lands there on Up).
 * Icon-only items keep their label as accessible name and tooltip.
 */
export function PillNav({ items, activeKey, onNavigate, label, className = '' }: { items: readonly TabItem[]; activeKey?: string; onNavigate?: (item: TabItem) => void; label: string; className?: string }) {
  return (
    <nav className={`nx-pillnav ${className}`} aria-label={label}>
      {items.map((it) => {
        const active = it.key === activeKey;
        return (
          <a key={it.key} href={it.href} className={`nx-pillnav__item${it.iconOnly ? ' nx-pillnav__item--icon' : ''}${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined} aria-label={it.iconOnly ? it.label : undefined} title={it.iconOnly ? it.label : undefined}
            onClick={onNavigate ? (e) => { e.preventDefault(); onNavigate(it); } : undefined}>
            {it.iconOnly ? <Icon name={it.icon} size={20} /> : <span>{it.label}</span>}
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
  /** Extra class on the dialog (e.g. a search sheet anchored to the top, above the on-screen keyboard). */
  className?: string;
}

/** Modal bottom sheet (native <dialog>: focus trapping, Esc to close, inert background). */
export function Sheet({ open, title, onClose, children, size = 'auto', closeLabel, className = '' }: SheetProps) {
  const strings = useUiStrings();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      d.showModal?.() ?? d.setAttribute('open', '');
      // The content's own first action (e.g. Play) takes focus instead of the close button.
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    }
    if (!open && d.open) {
      d.close?.() ?? d.removeAttribute('open');
      // Focus goes back to the control that opened the sheet (remote users keep their place).
      const back = opener.current;
      opener.current = null;
      const a = document.activeElement;
      if (back?.isConnected && (!a || a === document.body || d.contains(a))) back.focus({ preventScroll: true });
    }
  }, [open]);
  return (
    <dialog ref={ref} className={`nx-sheet${size === 'full' ? ' nx-sheet--full' : size === 'wide' ? ' nx-sheet--wide' : ''}${className ? ` ${className}` : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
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
