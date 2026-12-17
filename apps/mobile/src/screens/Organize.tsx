import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppBar, Button, Icon, IconButton, type IconName } from '@nexus/ui';
import { useT, type MessageKey } from '../i18n';
import './Settings.css';
import './Organize.css';

/** Header with a back button, shared by the organisation screens. */
export function OrganizeHeader({ title, fallback = '/settings/organize' }: { title: string; fallback?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(fallback));
  return <div className="sticky-top"><AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={back} />} title={<h1 className="nx-title2">{title}</h1>} /></div>;
}

/** Inline confirmation: nothing destructive runs before the user confirms. */
export function ConfirmBox({ message, onCancel, onConfirm, confirmLabel, children }: { message: string; onCancel: () => void; onConfirm: () => void; confirmLabel?: string; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="source-alert organize-confirm" role="alertdialog" aria-label={message}>
      <p>{message}</p>
      {children}
      <div className="row">
        <Button variant="secondary" onClick={onCancel} autoFocus>{t('common.cancel')}</Button>
        <Button variant="ghost" className="danger" onClick={onConfirm}>{confirmLabel ?? t('common.confirm')}</Button>
      </div>
    </div>
  );
}

/** Status line with an undo action (reversible changes). */
export function UndoBar({ message, onUndo }: { message: string; onUndo?: () => void }) {
  const t = useT();
  return (
    <p className="inline-note organize-undo" role="status">
      {message}{onUndo && <> <button type="button" onClick={onUndo}>{t('organize.undo')}</button></>}
    </p>
  );
}

const LINKS: { to: string; icon: IconName; title: MessageKey; hint: MessageKey }[] = [
  { to: '/settings/organize/groups', icon: 'star', title: 'organize.groups', hint: 'organize.groupsHint' },
  { to: '/settings/organize/rules', icon: 'sparkle', title: 'organize.rules', hint: 'organize.rulesHint' },
  { to: '/settings/organize/cleanup', icon: 'filter', title: 'organize.cleanup', hint: 'organize.cleanupHint' },
  { to: '/settings/channels', icon: 'grid', title: 'organize.perSource', hint: 'organize.perSourceHint' },
];

/** Settings → Organization: entry point to groups, rules, cleanup and per-source management. */
export function Organize() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="screen screen--settings">
      <OrganizeHeader title={t('organize.title')} fallback="/settings" />
      <section className="settings-section">
        {LINKS.map((l) => (
          <button key={l.to} type="button" className="settings-link" onClick={() => navigate(l.to)}>
            <Icon name={l.icon} size={22} />
            <span className="settings-link__text"><strong>{t(l.title)}</strong><span className="nx-caption nx-muted">{t(l.hint)}</span></span>
            <Icon name="chevronRight" size={18} />
          </button>
        ))}
      </section>
    </div>
  );
}
