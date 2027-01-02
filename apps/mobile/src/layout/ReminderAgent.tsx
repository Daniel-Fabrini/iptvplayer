import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Reminder } from '@nexus/core';
import { Button } from '@nexus/ui';
import { useEpg } from '../data/DataContext';
import { formatTime, useT } from '../i18n';
import { reminders, syncNativeReminders, takeDueReminders } from '../state/reminders';
import { useParental } from '../state/parentalPin';
import { useNow } from './common';

/**
 * Keeps reminders current and, without the Android shell's alarms, delivers them while the app is
 * open: an in-app banner, plus a system notification only if the browser already allows it.
 * Reminders are per profile: only the active profile's are scheduled and shown (see state/reminders.ts).
 */
export function ReminderAgent() {
  const t = useT();
  const navigate = useNavigate();
  const epg = useEpg();
  const now = useNow(20_000);
  const [due, setDue] = useState<Reminder[]>([]);
  const profileId = useParental().profile.id;

  // Alarms survive in the shell, but re-send once per start (e.g. after an app update or a restore) and whenever
  // the active profile changes (the shell then schedules that profile's reminders only).
  useEffect(() => { syncNativeReminders(); }, [profileId]);
  // Banners of the previous profile are not shown to the next one.
  useEffect(() => { setDue([]); }, [profileId]);
  // A freshly loaded guide may move or drop programmes (checked again for a profile switched to).
  useEffect(() => { reminders.refresh(epg.data, Date.now()); }, [epg.data, profileId]);

  useEffect(() => {
    const fresh = takeDueReminders(now);
    if (!fresh.length) return;
    setDue((d) => [...d, ...fresh]);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      for (const r of fresh) {
        try { new Notification(t('reminders.dueTitle', { title: r.title }), { body: t('reminders.dueBody', { channel: r.channelName, time: formatTime(r.start) }), tag: r.id }); } catch { /* not allowed here */ }
      }
    }
  }, [now, t]);

  const r = due[0];
  if (!r) return null;
  const dismiss = () => setDue((d) => d.slice(1));
  return (
    <div className="reminder-banner" role="alert">
      <p className="reminder-banner__title">{t('reminders.dueTitle', { title: r.title })}</p>
      <p className="nx-caption nx-muted">{t('reminders.dueBody', { channel: r.channelName, time: formatTime(r.start) })}</p>
      <div className="row">
        <Button onClick={() => { dismiss(); navigate(`/player/live/${encodeURIComponent(r.channelKey)}`); }}>{t('reminders.watch')}</Button>
        <Button variant="ghost" onClick={dismiss}>{t('reminders.dismiss')}</Button>
      </div>
    </div>
  );
}
