import { useLayoutEffect, useRef, useState } from 'react';
import { catchupAvailability, findReminder, REMINDER_LEADS, type Channel, type Programme, type Reminder, type ReminderLead } from '@nexus/core';
import { Button, OptionList, ProgressBar } from '@nexus/ui';
import { formatTime, formatWeekday, useLocale, useT, type Locale } from '../../i18n';
import { reminderCapability, reminders, requestNotificationPermission, useReminders, type NotificationStatus } from '../../state/reminders';
import { nativeBridge } from '../../native/bridge';

type T = ReturnType<typeof useT>;
export const leadLabel = (t: T, lead: number) => (lead === 0 ? t('reminders.lead.0') : t('reminders.lead.n', { count: lead }));

/** How reminders are delivered here (system notifications via the Android shell, or only while open). */
export function ReminderDeliveryNote({ status }: { status?: NotificationStatus }) {
  const t = useT();
  const cap = reminderCapability();
  const s = status ?? cap.status;
  if (!cap.background) return <p className="nx-caption nx-muted reminder-note">{t('reminders.browserOnly')}</p>;
  return (
    <>
      <p className="nx-caption nx-muted reminder-note">{s === 'denied' ? t('reminders.permissionDenied') : t('reminders.background')}</p>
      {s !== 'denied' && !cap.exact && nativeBridge()?.openExactAlarmSettings && (
        <p className="nx-caption nx-muted reminder-note">{t('reminders.inexact')}{' '}
          <Button size="md" variant="ghost" onClick={() => { try { nativeBridge()?.openExactAlarmSettings?.(); } catch { /* older shell */ } }}>{t('reminders.allowExact')}</Button>
        </p>
      )}
    </>
  );
}

/** Lead-time picker shared by the programme sheet and the Reminders screen. */
export function LeadPicker({ value, onChange }: { value: ReminderLead; onChange: (v: ReminderLead) => void }) {
  const t = useT();
  return <OptionList label={t('reminders.leadTitle')} value={value} onChange={onChange} options={REMINDER_LEADS.map((l) => ({ value: l, label: leadLabel(t, l) }))} />;
}

/** Inline "cancel?" confirmation. */
export function CancelReminder({ reminder, onDone }: { reminder: Reminder; onDone?: () => void }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  // "Keep" puts focus back on the Cancel button it replaced (the remote is never left with nothing focused).
  const [kept, setKept] = useState(false);
  if (!asking) return <Button variant="ghost" size="md" className="danger" autoFocus={kept} onClick={() => { setKept(false); setAsking(true); }}>{t('reminders.cancel')}</Button>;
  return (
    <div className="source-alert organize-confirm" role="alertdialog" aria-label={t('reminders.cancelConfirm', { title: reminder.title })}>
      <p>{t('reminders.cancelConfirm', { title: reminder.title })}</p>
      <div className="row">
        <Button variant="secondary" onClick={() => { setKept(true); setAsking(false); }} autoFocus>{t('reminders.keep')}</Button>
        <Button variant="ghost" className="danger" onClick={() => { reminders.cancel(reminder.id); setAsking(false); onDone?.(); }}>{t('reminders.cancel')}</Button>
      </div>
    </div>
  );
}

/**
 * "Remind me" for a future programme: create with a lead time, change it, or cancel it. `autoFocus`: its first
 * action takes focus when a sheet opens (the TV guide's details sheet).
 */
export function ReminderControl({ programme: p, channel, now, autoFocus = false }: { programme: Programme; channel: Channel; now: number; autoFocus?: boolean }) {
  const t = useT();
  const list = useReminders();
  const existing = findReminder(list, channel.key, p.start);
  const [picking, setPicking] = useState(false);
  const [status, setStatus] = useState<NotificationStatus | undefined>();
  // Each step (Remind me → the lead times → the reminder set, Cancel, a cancelled reminder) replaces the button that had
  // focus: when focus was here, it moves to the new step's choice (the lead time in use, else its first button), so the
  // remote is never left with nothing focused.
  const rootRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const keepFocus = () => { refocus.current = !!rootRef.current?.contains(document.activeElement); };
  useLayoutEffect(() => {
    if (!refocus.current) return;
    const root = rootRef.current;
    if (!root) return;
    refocus.current = false;
    if (root.contains(document.activeElement)) return;
    (root.querySelector<HTMLElement>('[aria-checked="true"]') ?? root.querySelector<HTMLElement>('button'))?.focus();
  });
  const pick = (on: boolean) => { keepFocus(); setPicking(on); };
  if (p.start <= now) return null;

  const create = (lead: ReminderLead) => {
    const res = reminders.add({ channelKey: channel.key, channelName: channel.name, epgId: channel.epgId, programme: p, leadMinutes: lead }, now);
    setPicking(false);
    // The notification permission is asked for only when the first reminder is created.
    if (res?.first) void requestNotificationPermission().then(setStatus);
  };

  if (picking) {
    return (
      <div className="reminder-control" ref={rootRef}>
        <p className="nx-overline">{t('reminders.leadTitle')}</p>
        <LeadPicker value={existing?.leadMinutes ?? 5} onChange={(l) => { keepFocus(); if (existing) { reminders.setLead(existing.id, l); setPicking(false); } else create(l); }} />
        <Button variant="ghost" size="md" onClick={() => pick(false)}>{t('common.cancel')}</Button>
      </div>
    );
  }
  if (!existing) {
    return (
      <div className="reminder-control" ref={rootRef}>
        <Button block variant="secondary" icon="bell" data-autofocus={autoFocus ? '' : undefined} onClick={() => pick(true)}>{t('reminders.remindMe')}</Button>
        <ReminderDeliveryNote status={status} />
      </div>
    );
  }
  return (
    <div className="reminder-control" ref={rootRef}>
      <p className="reminder-control__set" role="status">{t('reminders.setFor', { lead: leadLabel(t, existing.leadMinutes) })}</p>
      <div className="row reminder-control__actions">
        <Button variant="ghost" size="md" data-autofocus={autoFocus ? '' : undefined} onClick={() => pick(true)}>{t('reminders.change')}</Button>
        <CancelReminder reminder={existing} onDone={keepFocus} />
      </div>
      <ReminderDeliveryNote status={status} />
    </div>
  );
}

/** State of a programme relative to now: on air, ended, next, or a later start time. */
export function programmeState(t: T, p: Pick<Programme, 'start' | 'stop'>, now: number, isNext: boolean, locale: Locale): string {
  if (p.start <= now && p.stop > now) return t('live.onNow');
  if (p.stop <= now) return t('live.ended');
  return isNext ? t('live.upNext') : t('guide.later', { time: formatTime(p.start, locale) });
}

export interface ProgrammeDetailsProps {
  programme: Programme;
  channel: Channel;
  now: number;
  /** True when this is the programme right after the one on air. */
  isNext?: boolean;
  onWatch: () => void;
  onReplay: () => void;
}

/**
 * Programme details: state (on now / ended / next / at a time), catch-up with the exact reason when
 * it is not possible, and "Remind me" for future programmes. Never navigates by itself.
 */
export function ProgrammeDetails({ programme: p, channel, now, isNext = false, onWatch, onReplay }: ProgrammeDetailsProps) {
  const t = useT();
  const locale = useLocale();
  const live = p.start <= now && p.stop > now;
  const avail = catchupAvailability(channel, p, now);
  const replay = avail.status === 'available';
  return (
    <div className="live-guide">
      <p className="live-guide__time">
        {programmeState(t, p, now, isNext, locale)}
        {' · '}{t('live.timeRange', { day: formatWeekday(p.start, locale), start: formatTime(p.start, locale), end: formatTime(p.stop, locale) })}
        {' · '}{t('live.durationMin', { count: Math.round((p.stop - p.start) / 60_000) })}
      </p>
      <p className="nx-caption nx-muted">{channel.name}</p>
      {live && <ProgressBar value={((now - p.start) / (p.stop - p.start)) * 100} label={t('common.progress')} />}
      {p.description && <p className="live-guide__description">{p.description}</p>}
      {p.category && <span className="live-guide__category">{p.category}</span>}
      {replay && <Button block icon="rewind" onClick={onReplay}>{t(live ? 'live.watchArchive' : 'live.watchArchivePast')}</Button>}
      {p.stop <= now && !replay && (
        <div className="guide-unavailable" role="note">
          <strong>{t('guide.notReplayable')}</strong>
          <p className="nx-caption nx-muted">{avail.status === 'outside-window' ? t('live.archiveExpired', { days: avail.days }) : t('live.noArchive')}</p>
        </div>
      )}
      <ReminderControl programme={p} channel={channel} now={now} />
      <Button block variant={replay ? 'secondary' : 'primary'} icon="play" onClick={onWatch}>{t('live.watchNow', { name: channel.name })}</Button>
    </div>
  );
}
