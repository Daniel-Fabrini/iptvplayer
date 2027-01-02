import { useEffect, useId, useRef, useState, type ReactNode, type InputHTMLAttributes, type RefObject } from 'react';
import { AppBar, Button, Icon, IconButton, OptionList, Sheet, StateView, TextField, type IconName, type StateViewProps } from '@nexus/ui';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { remoteLikely } from '../../layout/remoteNavigation';
import { useT } from '../../i18n';
import './settings.css';

/**
 * Settings primitives (Module 9): one page scaffold, section header + card group, rows (navigation, value, toggle,
 * choice, destructive), a form field with inline validation, an action bar, a confirmation sheet, notices and the
 * empty / error / loading states. Every settings, parental and sources screen is built from these, so they all look
 * and move the same with the remote. They wrap the @nexus/ui components (Button, Switch look, Sheet, OptionList,
 * TextField, StateView): no second design system. TV: drawn at 960×540 CSS px and scaled by `--u` (settings.css).
 */

const WIDE_QUERY = '(min-width: 760px) and (orientation: landscape)';

/** TV / landscape layout (the same query as the app header and the other TV screens). */
export function useWideLayout(): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(WIDE_QUERY);
    const update = () => setOn(mq.matches);
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);
  return on;
}

// ---------- page ----------

export interface SettingsPageProps {
  title: ReactNode;
  /** One quiet line under the title (the source a tool works on, a status). */
  subtitle?: ReactNode;
  /** Back button (omit on the hub). Each screen passes its own (history back, or a fallback route). */
  onBack?: () => void;
  trailing?: ReactNode;
  /** Controls pinned under the title (search, tabs). */
  toolbar?: ReactNode;
  /** Wider content column on TV (lists, two-column pages). */
  width?: 'narrow' | 'normal' | 'wide';
  className?: string;
  children: ReactNode;
}

const FOCUSABLE = 'a[href], details > summary, button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
/** The control focused last on each settings screen (memory only): Back from a page it opened lands on it again. */
const focusMemory = new Map<string, number>();

/**
 * Remote: remembers the control focused last on this screen, and on Back (history POP) puts focus on it again once the
 * shell has placed its own first focus (it never takes focus from the app header or an open sheet). Keyed by the route's
 * pathname, so it also works where the shell's own restore misses (the route-key mismatch noted in docs/tv-navigation.md);
 * used by every settings page and by the welcome and paywall screens (Module 10).
 */
export function useFocusMemory(root: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    // Only the element is kept while the viewer moves (nothing is measured per key press); its position is worked
    // out when the screen goes away (the subtree is still intact then, even detached).
    let last: Element | null = null;
    const onFocus = (e: FocusEvent) => { last = e.target as Element; };
    el.addEventListener('focusin', onFocus);
    let id: number | undefined;
    const saved = focusMemory.get(pathname);
    if (navType === 'POP' && saved !== undefined && remoteLikely()) {
      id = window.setTimeout(() => {
        // Only over the shell's own first focus (nothing, the back button or the first control): never away from a
        // control the viewer is already using, the app header or an open sheet.
        const a = document.activeElement as HTMLElement | null;
        const all = el.querySelectorAll<HTMLElement>(FOCUSABLE);
        const untouched = !a || a === document.body || a === all[0] || a.matches('.set-page__back');
        if (!untouched || a?.closest('[data-nav-zone="topbar"], dialog[open]')) return;
        const target = all[saved];
        if (!target) return;
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: 'nearest' });
      }, 120);
    }
    return () => {
      el.removeEventListener('focusin', onFocus);
      if (id) window.clearTimeout(id);
      const i = last ? [...el.querySelectorAll(FOCUSABLE)].indexOf(last) : -1;
      if (i >= 0) focusMemory.set(pathname, i);
    };
  }, [root, pathname, navType]);
}

/** A settings screen: sticky title bar (back, title, subtitle, actions), then a centred content column. */
export function SettingsPage({ title, subtitle, onBack, trailing, toolbar, width = 'normal', className = '', children }: SettingsPageProps) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  useFocusMemory(root);
  return (
    <div ref={root} className={`screen set-page set-page--${width} ${className}`}>
      <div className="sticky-top set-page__top">
        <AppBar leading={onBack ? <IconButton icon="back" label={t('common.back')} onClick={onBack} className="set-page__back" /> : undefined}
          title={(
            <div className="set-page__heading">
              <h1 className="set-page__title">{title}</h1>
              {subtitle && <p className="set-page__subtitle">{subtitle}</p>}
            </div>
          )}
          trailing={trailing} />
        {toolbar && <div className="set-page__toolbar">{toolbar}</div>}
      </div>
      <div className="set-body">{children}</div>
    </div>
  );
}

/** Back: history back when there is history, else the screen's parent route. */
export function useBack(fallback: string): () => void {
  const navigate = useNavigate();
  return () => (window.history.length > 1 ? navigate(-1) : navigate(fallback));
}

// ---------- sections ----------

export interface SettingsSectionProps {
  title?: string;
  description?: ReactNode;
  /** A small action at the right of the header (e.g. "Clear"). */
  action?: ReactNode;
  /** Rows go in a card ('group', default); 'plain' keeps free content (forms, notes) on the page. */
  variant?: 'group' | 'plain';
  id?: string;
  className?: string;
  children: ReactNode;
}

export function SettingsSection({ title, description, action, variant = 'group', id, className = '', children }: SettingsSectionProps) {
  const auto = useId();
  const headingId = title ? (id ?? `set-${auto.replace(/:/g, '')}`) : undefined;
  return (
    <section className={`set-section ${className}`} aria-labelledby={headingId}>
      {action ? (
        <div className="set-section__head">
          {title && <h2 id={headingId} className="set-section__title">{title}</h2>}
          <div className="set-section__action">{action}</div>
        </div>
      ) : title && <h2 id={headingId} className="set-section__title set-section__head">{title}</h2>}
      {description && <p className="set-section__desc">{description}</p>}
      <div className={variant === 'group' ? 'set-group' : 'set-plain'}>{children}</div>
    </section>
  );
}

// ---------- rows ----------

type RowTone = 'default' | 'danger' | 'accent';

export interface SettingsRowProps {
  label: ReactNode;
  description?: ReactNode;
  /** Current value, right-aligned (Google TV style). */
  value?: ReactNode;
  icon?: IconName;
  onClick?: () => void;
  /** Chevron for rows that open a page or a sheet (default: shown when the row is clickable). */
  chevron?: boolean;
  tone?: RowTone;
  disabled?: boolean;
  /** Extra control(s) at the end of a static row. */
  trailing?: ReactNode;
  ariaLabel?: string;
  ariaCurrent?: boolean;
  className?: string;
  /** data-* attributes for the remote (data-nav-primary) and tests. */
  data?: Record<`data-${string}`, string | undefined>;
}

function RowBody({ label, description, value, icon, chevron, trailing }: Pick<SettingsRowProps, 'label' | 'description' | 'value' | 'icon' | 'chevron' | 'trailing'>) {
  return (<>
    {icon && <span className="set-row__icon" aria-hidden="true"><Icon name={icon} size={20} /></span>}
    <span className="set-row__text">
      <span className="set-row__label">{label}</span>
      {description && <span className="set-row__desc">{description}</span>}
    </span>
    {value !== undefined && value !== null && value !== '' && <span className="set-row__value">{value}</span>}
    {trailing}
    {chevron && <Icon name="chevronRight" size={18} className="set-row__chevron" />}
  </>);
}

/** A row: label, description, value and chevron. A button when it does something, plain text otherwise. */
export function SettingsRow({ label, description, value, icon, onClick, chevron, tone = 'default', disabled, trailing, ariaLabel, ariaCurrent, className = '', data }: SettingsRowProps) {
  const cls = `set-row set-row--${tone}${disabled ? ' is-disabled' : ''} ${className}`;
  if (!onClick) {
    return <div className={cls} {...data}><RowBody label={label} description={description} value={value} icon={icon} chevron={chevron} trailing={trailing} /></div>;
  }
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-label={ariaLabel} aria-current={ariaCurrent || undefined} {...data}>
      <RowBody label={label} description={description} value={value} icon={icon} chevron={chevron ?? true} trailing={trailing} />
    </button>
  );
}

/** On/off row: the whole row is the switch (one wide remote target), the Switch look on its right. */
export function ToggleRow({ label, description, checked, onChange, disabled, icon, className = '' }: {
  label: string; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; icon?: IconName; className?: string;
}) {
  const descId = useId();
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={description ? descId : undefined} disabled={disabled}
      className={`set-row set-row--toggle${checked ? ' is-on' : ''} ${className}`} onClick={() => onChange(!checked)}>
      {icon && <span className="set-row__icon" aria-hidden="true"><Icon name={icon} size={20} /></span>}
      <span className="set-row__text">
        <span className="set-row__label">{label}</span>
        {description && <span className="set-row__desc" id={descId}>{description}</span>}
      </span>
      <span className={`nx-switch set-row__switch${checked ? ' is-on' : ''}`} aria-hidden="true"><span className="nx-switch__thumb" /></span>
    </button>
  );
}

export interface ChoiceOption<V> { value: V; label: string; detail?: string }

/**
 * A row showing the current choice; OK opens a sheet with the options (radio list, the current one focused), and
 * choosing one closes it (focus returns to the row).
 */
export function ChoiceRow<V extends string | number>({ label, description, icon, value, options, onChange, sheetTitle, sheetNote, disabled, data }: {
  label: string; description?: ReactNode; icon?: IconName; value: V; options: readonly ChoiceOption<V>[]; onChange: (v: V) => void;
  sheetTitle?: string; sheetNote?: ReactNode; disabled?: boolean; data?: Record<`data-${string}`, string | undefined>;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (<>
    <button type="button" className="set-row set-row--choice" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}
      aria-label={`${label}: ${current?.label ?? ''}`} {...data}>
      <RowBody label={label} description={description} value={current?.label} icon={icon} chevron />
    </button>
    <ChoiceSheet open={open} title={sheetTitle ?? label} note={sheetNote} value={value} options={options}
      onClose={() => setOpen(false)} onChange={(v) => { onChange(v); setOpen(false); }} />
  </>);
}

/** The options sheet of a ChoiceRow (also usable on its own). */
export function ChoiceSheet<V extends string | number>({ open, title, note, value, options, onChange, onClose }: {
  open: boolean; title: string; note?: ReactNode; value: V; options: readonly ChoiceOption<V>[]; onChange: (v: V) => void; onClose: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // After the sheet has opened (its own effect runs after this one): focus the current choice.
    const id = window.setTimeout(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true }), 30);
    return () => window.clearTimeout(id);
  }, [open]);
  return (
    <Sheet open={open} title={title} closeLabel={t('common.close')} onClose={onClose} className="set-sheet">
      <div ref={ref} className="set-choice">
        {note && <p className="set-sheet__note">{note}</p>}
        <OptionList label={title} value={value} options={options} onChange={onChange} />
      </div>
    </Sheet>
  );
}

/** A destructive action: a row in the danger tone that asks for confirmation in a sheet first. */
export function DestructiveRow({ label, description, icon = 'trash', confirmTitle, confirmMessage, confirmLabel, onConfirm, disabled }: {
  label: string; description?: ReactNode; icon?: IconName; confirmTitle?: string; confirmMessage: ReactNode; confirmLabel: string; onConfirm: () => void | Promise<void>; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (<>
    <SettingsRow label={label} ariaLabel={label} description={description} icon={icon} tone="danger" chevron={false} disabled={disabled} onClick={() => setOpen(true)} />
    <ConfirmSheet open={open} title={confirmTitle ?? label} message={confirmMessage} confirmLabel={confirmLabel} tone="danger"
      onCancel={() => setOpen(false)} onConfirm={async () => { setOpen(false); await onConfirm(); }} />
  </>);
}

/** Confirmation in a sheet. Focus starts on Cancel (the safe choice); Back / Escape cancel. */
export function ConfirmSheet({ open, title, message, confirmLabel, cancelLabel, tone = 'default', onConfirm, onCancel, children }: {
  open: boolean; title: string; message: ReactNode; confirmLabel: string; cancelLabel?: string; tone?: 'default' | 'danger';
  onConfirm: () => void; onCancel: () => void; children?: ReactNode;
}) {
  const t = useT();
  return (
    <Sheet open={open} title={title} closeLabel={t('common.close')} onClose={onCancel} className="set-sheet set-confirm-sheet">
      <div className="set-confirm">
        <p className="set-confirm__message">{message}</p>
        {children}
        <ActionBar align="end">
          <Button variant="secondary" data-autofocus onClick={onCancel}>{cancelLabel ?? t('common.cancel')}</Button>
          <Button variant={tone === 'danger' ? 'secondary' : 'primary'} className={tone === 'danger' ? 'set-btn--danger' : ''} onClick={onConfirm}>{confirmLabel}</Button>
        </ActionBar>
      </div>
    </Sheet>
  );
}

/** Inline confirmation inside a sheet or under the row it belongs to (nothing destructive runs before it). */
export function InlineConfirm({ message, confirmLabel, onConfirm, onCancel, children }: { message: ReactNode; confirmLabel?: string; onConfirm: () => void; onCancel: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="set-inline-confirm" role="alertdialog" aria-label={typeof message === 'string' ? message : undefined}>
      <p className="set-inline-confirm__message"><Icon name="alert" size={18} />{message}</p>
      {children}
      <ActionBar>
        <Button variant="secondary" onClick={onCancel} autoFocus>{t('common.cancel')}</Button>
        <Button variant="secondary" className="set-btn--danger" onClick={onConfirm}>{confirmLabel ?? t('common.confirm')}</Button>
      </ActionBar>
    </div>
  );
}

// ---------- forms ----------

export interface FormFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Inline check; its message shows once the field was edited and left, or when `showErrors` (a submit attempt). */
  validate?: (value: string) => string | undefined;
  showErrors?: boolean;
  /** An error from outside (server answer) shown at once. */
  error?: string;
  hint?: ReactNode;
  /** Password fields: an eye button beside the field shows / hides what was typed (its name is the label given). */
  reveal?: { show: string; hide: string };
}

/** Text / password / URL field with inline validation; works with the remote (OK opens the TV keyboard) and touch. */
export function FormField({ label, value, onChange, validate, showErrors, error, hint, reveal, type = 'text', onBlur, className = '', ...rest }: FormFieldProps) {
  const [dirty, setDirty] = useState(false);
  const [left, setLeft] = useState(false);
  const [shown, setShown] = useState(false);
  const problem = validate?.(value);
  const visible = error ?? ((showErrors || (dirty && left)) ? problem : undefined);
  return (
    <div className={`set-field${reveal ? ' set-field--reveal' : ''} ${className}`}>
      <TextField label={label} type={reveal && shown ? 'text' : type} value={value} hint={hint} error={visible} {...rest}
        onChange={(e) => { setDirty(true); onChange(e.target.value); }}
        onBlur={(e) => { setLeft(true); onBlur?.(e); }}
        end={reveal && (
          // Beside the input (Right from the end of the text reaches it with the remote). A tap keeps the focus, and the
          // phone keyboard, in the field: the viewer checks what they typed and carries on typing.
          <button type="button" className="set-field__reveal" aria-label={shown ? reveal.hide : reveal.show} title={shown ? reveal.hide : reveal.show}
            aria-pressed={shown} disabled={rest.disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => setShown((v) => !v)}>
            <Icon name={shown ? 'eyeOff' : 'eye'} size={22} />
          </button>
        )} />
    </div>
  );
}

/** Primary / secondary buttons in a row (wraps on narrow screens). */
export function ActionBar({ children, align = 'start', className = '' }: { children: ReactNode; align?: 'start' | 'end' | 'stretch'; className?: string }) {
  return <div className={`set-actions set-actions--${align} ${className}`}>{children}</div>;
}

// ---------- feedback ----------

/** A short message on the page: info, success, warning or error. `role` only where it is an announcement. */
export function Notice({ tone = 'info', role, title, children, action, className = '' }: {
  tone?: 'info' | 'ok' | 'warn' | 'error'; role?: 'status' | 'alert' | 'note'; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string;
}) {
  const icon: IconName = tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert';
  return (
    <div className={`set-notice set-notice--${tone} ${className}`} role={role}>
      <Icon name={icon} size={18} className="set-notice__icon" />
      <div className="set-notice__body">
        {title && <p className="set-notice__title">{title}</p>}
        {children}
        {action && <div className="set-notice__action">{action}</div>}
      </div>
    </div>
  );
}

/** Key → value facts (a source's details). */
export function FactList({ items, label }: { items: readonly { label: ReactNode; value: ReactNode; key?: string }[]; label?: string }) {
  return (
    <dl className="set-facts" aria-label={label}>
      {items.map((f, i) => <div key={f.key ?? i} className="set-facts__row"><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
    </dl>
  );
}

/** Empty / error / loading inside a settings page (the shared StateView, framed like the cards). */
export function SettingsState(props: StateViewProps) {
  return <div className="set-state"><StateView {...props} /></div>;
}
