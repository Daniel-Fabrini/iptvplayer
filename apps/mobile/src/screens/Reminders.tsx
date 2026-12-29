import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { reminderFireAt } from '@nexus/core';
import { Button } from '@nexus/ui';
import { formatTime, formatWeekday, useLocale, useT } from '../i18n';
import { useNow } from '../layout/common';
import { reminders, useReminders } from '../state/reminders';
import { CancelReminder, LeadPicker, ReminderDeliveryNote, leadLabel } from './live/ProgrammeDetails';
import { SettingsPage, SettingsSection, SettingsState } from './settings/SettingsKit';
import './Organize.css';

/** Settings → Reminders (also reachable from Live TV): active reminders, change lead time, cancel, open channel. */
export function Reminders() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const now = useNow();
  const list = useReminders().filter((r) => r.stop > now);
  const [editing, setEditing] = useState<string | null>(null);
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/settings'));
  return (
    <SettingsPage title={t('reminders.title')} onBack={back} className="reminders-page">
      <div className="reminders-page__note"><ReminderDeliveryNote /></div>
      {list.length === 0 ? (
        <SettingsState kind="empty" icon="bell" title={t('reminders.empty')} message={t('reminders.emptyHint')}
          action={<Button variant="secondary" icon="live" onClick={() => navigate('/live')}>{t('nav.live')}</Button>} />
      ) : (
        <SettingsSection title={t('remindersUi.active', { count: list.length })}>
          <ul className="reminders-list" aria-label={t('reminders.title')}>
            {list.map((r) => {
              const onAir = r.start <= now;
              return (
                <li key={r.id} className={`reminder-row set-list-row${r.status === 'removed' ? ' is-removed' : ''}`}>
                  <button type="button" className="set-list-row__main reminder-row__main" aria-label={t('reminders.open', { name: r.channelName })}
                    onClick={() => navigate(`/player/live/${encodeURIComponent(r.channelKey)}`)}>
                    <strong className="set-list-row__name">{r.title}</strong>
                    <span className="set-list-row__meta">{onAir ? `${t('reminders.onNow')} · ${r.channelName}` : t('reminders.when', { day: formatWeekday(r.start, locale), time: formatTime(r.start, locale), channel: r.channelName })}</span>
                    {!onAir && r.status !== 'removed' && <span className="set-list-row__meta reminder-row__lead">{leadLabel(t, r.leadMinutes)} · {formatTime(reminderFireAt(r), locale)}</span>}
                    {r.status !== 'scheduled' && <span className="set-list-row__meta reminder-row__status">{t(r.status === 'moved' ? 'reminders.status.moved' : 'reminders.status.removed')}</span>}
                  </button>
                  {editing === r.id ? (
                    <div className="reminder-control">
                      <LeadPicker value={r.leadMinutes} onChange={(l) => { reminders.setLead(r.id, l); setEditing(null); }} />
                      <Button variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                    </div>
                  ) : (
                    <div className="set-list-row__actions reminder-control__actions">
                      {!onAir && r.status !== 'removed' && <Button variant="secondary" aria-label={t('reminders.editLead', { title: r.title })} onClick={() => setEditing(r.id)}>{t('reminders.change')}</Button>}
                      <CancelReminder reminder={r} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
