import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { reminderFireAt } from '@nexus/core';
import { Button, StateView } from '@nexus/ui';
import { formatTime, formatWeekday, useLocale, useT } from '../i18n';
import { useNow } from '../layout/common';
import { reminders, useReminders } from '../state/reminders';
import { OrganizeHeader } from './Organize';
import { CancelReminder, LeadPicker, ReminderDeliveryNote, leadLabel } from './live/ProgrammeDetails';
import './Organize.css';

/** Settings → Reminders (also reachable from Live TV): active reminders, change lead time, cancel, open channel. */
export function Reminders() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const now = useNow();
  const list = useReminders().filter((r) => r.stop > now);
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="screen screen--settings organize">
      <OrganizeHeader title={t('reminders.title')} fallback="/settings" />
      <div className="pad"><ReminderDeliveryNote /></div>
      {list.length === 0 ? (
        <StateView kind="empty" title={t('reminders.empty')} message={t('reminders.emptyHint')}
          action={<Button variant="secondary" icon="live" onClick={() => navigate('/live')}>{t('nav.live')}</Button>} />
      ) : (
        <ul className="settings-section reminders-list" aria-label={t('reminders.title')}>
          {list.map((r) => {
            const onAir = r.start <= now;
            return (
              <li key={r.id} className={`reminder-row${r.status === 'removed' ? ' is-removed' : ''}`}>
                <button type="button" className="organize__open reminder-row__main" aria-label={t('reminders.open', { name: r.channelName })}
                  onClick={() => navigate(`/player/live/${encodeURIComponent(r.channelKey)}`)}>
                  <strong>{r.title}</strong>
                  <span className="nx-caption nx-muted">{onAir ? `${t('reminders.onNow')} · ${r.channelName}` : t('reminders.when', { day: formatWeekday(r.start, locale), time: formatTime(r.start, locale), channel: r.channelName })}</span>
                  {!onAir && r.status !== 'removed' && <span className="nx-caption reminder-row__lead">{leadLabel(t, r.leadMinutes)} · {formatTime(reminderFireAt(r), locale)}</span>}
                  {r.status !== 'scheduled' && <span className="nx-caption reminder-row__status">{t(r.status === 'moved' ? 'reminders.status.moved' : 'reminders.status.removed')}</span>}
                </button>
                {editing === r.id ? (
                  <div className="reminder-control">
                    <LeadPicker value={r.leadMinutes} onChange={(l) => { reminders.setLead(r.id, l); setEditing(null); }} />
                    <Button variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                  </div>
                ) : (
                  <div className="row reminder-control__actions">
                    {!onAir && r.status !== 'removed' && <Button variant="ghost" aria-label={t('reminders.editLead', { title: r.title })} onClick={() => setEditing(r.id)}>{t('reminders.change')}</Button>}
                    <CancelReminder reminder={r} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
