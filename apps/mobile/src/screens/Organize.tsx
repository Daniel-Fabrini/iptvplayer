import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, type IconName } from '@nexus/ui';
import { useT, type MessageKey } from '../i18n';
import { useOrganize } from '../state/organize';
import { InlineConfirm, Notice, SettingsPage, SettingsRow, SettingsSection, useBack } from './settings/SettingsKit';
import { organizeSummary } from './settings/settingsModel';
import './Organize.css';

/** Inline confirmation: nothing destructive runs before the user confirms (the shared settings confirmation). */
export function ConfirmBox({ message, onCancel, onConfirm, confirmLabel, children }: { message: string; onCancel: () => void; onConfirm: () => void; confirmLabel?: string; children?: ReactNode }) {
  return <div className="organize-confirm"><InlineConfirm message={message} confirmLabel={confirmLabel} onCancel={onCancel} onConfirm={onConfirm}>{children}</InlineConfirm></div>;
}

/** Status line with an undo action (reversible changes). */
export function UndoBar({ message, onUndo }: { message: string; onUndo?: () => void }) {
  const t = useT();
  return (
    <Notice tone="ok" role="status" className="organize-undo" action={onUndo ? <Button variant="secondary" icon="refresh" onClick={onUndo}>{t('organize.undo')}</Button> : undefined}>
      <p>{message}</p>
    </Notice>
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
  const back = useBack('/settings');
  const s = useOrganize();
  return (
    <SettingsPage title={t('organize.title')} subtitle={organizeSummary(s.groups.length, s.rules.length, t)} onBack={back} width="narrow">
      <SettingsSection title={t('organize.title')} description={t('organize.settingsHint')}>
        {LINKS.map((l) => (
          <SettingsRow key={l.to} icon={l.icon} label={t(l.title)} description={t(l.hint)}
            value={l.to.endsWith('/groups') && s.groups.length ? String(s.groups.length) : l.to.endsWith('/rules') && s.rules.length ? String(s.rules.length) : undefined}
            onClick={() => navigate(l.to)} />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
