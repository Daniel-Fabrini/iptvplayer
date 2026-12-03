import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppBar, Button, IconButton, OptionList, Switch, TextField } from '@nexus/ui';
import { supportedTimeZones, zoneOffsetMs, deviceTimeZone } from '@nexus/core';
import { formatTime, useT } from '../../i18n';
import { nativeBridge } from '../../native/bridge';
import { matchdaySettings, sanitizeRelayUrl, useMatchdaySettings, type MatchdaySource } from '../settings';
import { timeZoneStore, useTimeZone } from '../timezone';
import { exactAlarmsAllowed, notificationPermission, useNotificationPermission } from '../permissions';
import { Attribution } from './parts';
import '../../screens/Settings.css';
import './matchday.css';

/** football-data.org tokens: letters and digits, at most 128 (the shell checks again). */
export const SPORTS_KEY = /^[A-Za-z0-9]{1,128}$/;

const offsetLabel = (tz: string, at: number) => {
  const m = Math.round(zoneOffsetMs(at, tz) / 60_000);
  const sign = m < 0 ? '−' : '+';
  const a = Math.abs(m);
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
};

/** Settings → Matchday: data source (device key or relay), time zone, crests, delayed-score label, notifications. */
export function MatchdaySettingsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const settings = useMatchdaySettings();
  const bridge = nativeBridge();
  const keySupported = !!bridge?.sportsKeySet;

  const sources: { value: MatchdaySource; label: string; detail?: string }[] = [
    { value: 'none', label: t('md.settings.sourceNone') },
    ...(keySupported ? [{ value: 'device' as const, label: t('md.settings.sourceDevice'), detail: t('md.settings.sourceDeviceDetail') }] : []),
    { value: 'relay', label: t('md.settings.sourceRelay'), detail: t('md.settings.sourceRelayDetail') },
  ];

  return (
    <div className="screen screen--settings screen--md-settings">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/settings'))} />}
          title={<h1 className="nx-title2">{t('md.settings.title')}</h1>} />
      </div>

      <section className="settings-section" aria-labelledby="mds-source">
        <h2 id="mds-source" className="nx-overline">{t('md.settings.source')}</h2>
        <p className="nx-caption nx-muted">{t('md.settings.sourceHint')}</p>
        <OptionList label={t('md.settings.source')} value={settings.source === 'device' && !keySupported ? 'none' : settings.source} options={sources}
          onChange={(source) => matchdaySettings.update({ source })} />
        {!keySupported && <p className="md-note nx-caption">{t('md.settings.deviceAndroidOnly')}</p>}
        {settings.source === 'relay' && !settings.relayUrl && <p className="md-note nx-caption">{t('md.settings.relayMissing')}</p>}
      </section>

      {keySupported && <DeviceKey />}
      <RelayField />
      <TimeZonePicker />

      <section className="settings-section" aria-labelledby="mds-display">
        <h2 id="mds-display" className="nx-overline">{t('md.settings.display')}</h2>
        <SwitchRow label={t('md.settings.crests')} hint={t('md.settings.crestsHint')} checked={settings.crests} onChange={(crests) => matchdaySettings.update({ crests })} />
        <SwitchRow label={t('md.settings.livePlan')} hint={t('md.settings.livePlanHint')} checked={settings.livePlan} onChange={(livePlan) => matchdaySettings.update({ livePlan })} />
      </section>

      <Notifications />

      <section className="settings-section"><Attribution /></section>
    </div>
  );
}

function SwitchRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="md-switch-row md-switch-row--block">
      <span className="settings-link__text"><strong>{label}</strong><span className="nx-caption nx-muted">{hint}</span></span>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

/** The token goes straight to the Keystore through the shell; JavaScript never stores it. */
function DeviceKey() {
  const t = useT();
  const bridge = nativeBridge()!;
  const read = () => { try { return bridge.sportsKeyPresent?.() === true; } catch { return false; } };
  const [present, setPresent] = useState(read);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();

  const save = () => {
    const key = value.trim();
    if (!SPORTS_KEY.test(key)) { setError(t('md.settings.keyInvalid')); return; }
    let ok = false;
    try { ok = bridge.sportsKeySet?.(key) === true; } catch { ok = false; }
    setValue('');
    setError(ok ? undefined : t('md.settings.keyFailed'));
    setPresent(read());
    if (ok) {
      setStatus(t('md.settings.keySaved'));
      matchdaySettings.update({ source: 'device' });
    }
  };
  const remove = () => {
    try { bridge.sportsKeyClear?.(); } catch { /* older shell */ }
    setPresent(read());
    setStatus(t('md.settings.keyRemoved'));
    if (matchdaySettings.get().source === 'device') matchdaySettings.update({ source: 'none' });
  };

  return (
    <section className="settings-section" aria-labelledby="mds-key">
      <h2 id="mds-key" className="nx-overline">{t('md.settings.key')}</h2>
      <p className="nx-caption">{present ? t('md.settings.keyPresent') : t('md.settings.keyAbsent')}</p>
      <form className="md-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <TextField label={t('md.settings.keyLabel')} type="password" value={value} error={error} hint={t('md.settings.keyHint')}
          autoComplete="off" maxLength={128} onChange={(e) => { setValue(e.target.value); setError(undefined); }} />
        <div className="row wrap">
          <Button type="submit" disabled={!value.trim()}>{t('md.settings.keySave')}</Button>
          {present && <Button type="button" variant="secondary" icon="trash" onClick={remove}>{t('md.settings.keyRemove')}</Button>}
        </div>
      </form>
      {status && <p className="nx-caption" role="status">{status}</p>}
    </section>
  );
}

function RelayField() {
  const t = useT();
  const settings = useMatchdaySettings();
  const [value, setValue] = useState(settings.relayUrl);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const save = () => {
    const url = sanitizeRelayUrl(value);
    if (!url) { setError(t('md.settings.relayInvalid')); return; }
    matchdaySettings.update({ relayUrl: url, source: 'relay' });
    setValue(url);
    setStatus(t('md.settings.relaySaved'));
  };
  const clear = () => {
    matchdaySettings.update({ relayUrl: '', ...(settings.source === 'relay' ? { source: 'none' as const } : {}) });
    setValue('');
    setStatus(t('md.settings.relayRemoved'));
  };
  return (
    <section className="settings-section" aria-labelledby="mds-relay">
      <h2 id="mds-relay" className="nx-overline">{t('md.settings.relay')}</h2>
      <form className="md-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <TextField label={t('md.settings.relayLabel')} type="url" inputMode="url" placeholder="https://" value={value} error={error} hint={t('md.settings.relayHint')}
          onChange={(e) => { setValue(e.target.value); setError(undefined); }} />
        <div className="row wrap">
          <Button type="submit" disabled={!value.trim()}>{t('md.settings.relaySave')}</Button>
          {settings.relayUrl && <Button type="button" variant="secondary" icon="trash" onClick={clear}>{t('md.settings.relayRemove')}</Button>}
        </div>
      </form>
      {status && <p className="nx-caption" role="status">{status}</p>}
    </section>
  );
}

function TimeZonePicker() {
  const t = useT();
  const zone = useTimeZone();
  const follows = timeZoneStore.followsDevice();
  const now = Date.now();
  const zones = useMemo(() => supportedTimeZones(), []);
  return (
    <section className="settings-section" aria-labelledby="mds-tz">
      <h2 id="mds-tz" className="nx-overline">{t('md.settings.timeZone')}</h2>
      <p className="nx-caption nx-muted">{t('md.settings.timeZoneHint')}</p>
      <label className="md-select">
        <span className="nx-caption nx-muted">{t('md.settings.timeZone')}</span>
        <select className="nx-field__input" aria-label={t('md.settings.timeZone')} value={follows ? '' : zone}
          onChange={(e) => timeZoneStore.set(e.target.value || null)}>
          <option value="">{t('md.settings.timeZoneDevice', { zone: deviceTimeZone() })}</option>
          {zones.map((z) => <option key={z} value={z}>{`${z.replace(/_/g, ' ')} (${offsetLabel(z, now)})`}</option>)}
        </select>
      </label>
      <p className="nx-caption" role="status">{t('md.settings.timeZoneNow', { zone, time: formatTime(now) })}</p>
    </section>
  );
}

function Notifications() {
  const t = useT();
  const permission = useNotificationPermission();
  const bridge = nativeBridge();
  const [exact, setExact] = useState(() => exactAlarmsAllowed());
  // The viewer may have changed it in system settings since the app started.
  useEffect(() => { notificationPermission.refresh(); }, []);
  const label = permission === 'granted' ? t('md.settings.notifGranted') : permission === 'denied' ? t('md.settings.notifDenied')
    : permission === 'default' ? t('md.settings.notifDefault') : t('md.settings.notifUnsupported');
  return (
    <section className="settings-section" aria-labelledby="mds-notif">
      <h2 id="mds-notif" className="nx-overline">{t('md.settings.notifications')}</h2>
      <p className="nx-caption">{label}</p>
      <div className="row wrap">
        {permission === 'default' && <Button variant="secondary" icon="bell" onClick={() => void notificationPermission.request()}>{t('md.settings.notifAllow')}</Button>}
        {bridge && permission === 'denied' && bridge.requestNotifications && <Button variant="secondary" icon="settings" onClick={() => void notificationPermission.request()}>{t('md.settings.notifOpen')}</Button>}
        <Button variant="ghost" icon="refresh" onClick={() => { notificationPermission.refresh(); setExact(exactAlarmsAllowed()); }}>{t('md.settings.recheck')}</Button>
      </div>
      {!bridge && <p className="md-note nx-caption">{t('md.browserReminders')}</p>}
      {bridge && exact !== undefined && (
        <>
          <p className="nx-caption">{exact ? t('md.settings.exactOn') : t('md.settings.exactOff')}</p>
          {!exact && bridge.openExactAlarmSettings && <Button variant="secondary" onClick={() => { try { bridge.openExactAlarmSettings?.(); } catch { /* older shell */ } }}>{t('md.settings.exactOpen')}</Button>}
        </>
      )}
    </section>
  );
}
