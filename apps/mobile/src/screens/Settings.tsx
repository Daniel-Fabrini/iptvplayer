import { useNavigate } from 'react-router-dom';
import { LOCALES, LOCALE_NAMES, detectLocale, localeStore, useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { nativeBridge } from '../native/bridge';
import { useSources } from '../sources/useSources';
import { useParental } from '../state/parentalPin';
import { usePlayerPrefs } from '../state/playerPrefs';
import { useRefreshSettings } from '../state/refresh';
import { useReminders } from '../state/reminders';
import { useOrganize } from '../state/organize';
import { useNow } from '../layout/common';
import { profileName } from '../layout/ProfilePanel';
import { ChoiceRow, SettingsPage, SettingsRow, SettingsSection, useWideLayout } from './settings/SettingsKit';
import { HUB_ENTRIES, HUB_GROUPS, organizeSummary, parentalSummary, remindersSummary, sourcesSummary, type HubEntry, type HubGroup } from './settings/settingsModel';
import { maskCredentials } from './settings/maskCredentials';
import './Settings.css';

/**
 * Settings hub (Module 9). Every area in four groups — Sources and channels, Playback, Profiles and privacy, System —
 * each row with its current value where it is cheap and real (own sources, update frequency, active profile and PIN,
 * active reminders, language, player defaults, version). TV: two columns of Carbon cards; phones: one grouped list.
 * The language is chosen in a sheet from its row; every other row opens its own page (routes in App.tsx). Add an
 * entry to HUB_ENTRIES (settingsModel.ts) when a settings page is added.
 */
export function Settings() {
  const t = useT();
  const locale = useLocale();
  const auto = localeStore.followsDevice(); // re-read on every render; a locale change re-renders
  const navigate = useNavigate();
  const wide = useWideLayout();
  const version = nativeBridge()?.version?.() ?? __APP_VERSION__;
  const { sources } = useSources();
  const par = useParental();
  const prefs = usePlayerPrefs();
  const cfg = useRefreshSettings();
  const now = useNow(60_000);
  const reminders = useReminders().filter((r) => r.stop > now).length;
  const org = useOrganize();

  const languages: { value: 'auto' | Locale; label: string }[] = [
    { value: 'auto', label: t('settings.languageDevice', { language: LOCALE_NAMES[detectLocale()] }) },
    ...LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] })),
  ];
  const player = [
    t(prefs.channelPreview ? 'settingsHub.previewOn' : 'settingsHub.previewOff'),
    t(prefs.autoNext ? 'settingsHub.autoNextOn' : 'settingsHub.autoNextOff'),
    ...(prefs.subtitles ? [t('settingsHub.subtitlesOn')] : []),
  ].join(' · ');

  const row = (e: HubEntry) => {
    if (e.id === 'language') {
      return (
        <ChoiceRow key={e.id} icon={e.icon} label={t(e.title)} description={t(e.hint)} value={auto ? 'auto' : locale} options={languages}
          sheetNote={t('settings.languageHint')}
          onChange={(v) => (v === 'auto' ? localeStore.useDevice() : localeStore.set(v))} />
      );
    }
    let value: string | undefined;
    let description: string = t(e.hint);
    switch (e.id) {
      case 'sources': value = sourcesSummary(sources, t); break;
      case 'updates': value = t(`updates.${cfg.interval}` as MessageKey); break;
      case 'organize': description = organizeSummary(org.groups.length, org.rules.length, t) ?? description; break;
      case 'player': description = player; break;
      case 'reminders': value = remindersSummary(reminders, t); break;
      case 'parental': value = profileName(par.profile, t); description = parentalSummary(par.pin, par.profiles.length, t); break;
      case 'about': value = t('settings.version', { version }); break;
      default: break;
    }
    return <SettingsRow key={e.id} icon={e.icon} label={t(e.title)} description={maskCredentials(description)} value={value && maskCredentials(value)} onClick={() => navigate(e.to!)} />;
  };
  const section = (g: HubGroup) => {
    const title = HUB_GROUPS.find((x) => x.id === g)!.title;
    return (
      <SettingsSection key={g} title={t(title)} className={`set-hub__section--${g}`}>
        {HUB_ENTRIES.filter((e) => e.group === g).map(row)}
      </SettingsSection>
    );
  };

  return (
    <SettingsPage title={t('settings.title')} subtitle={wide ? t('settingsHub.subtitle') : undefined} width="wide" className="set-hub">
      <div className="set-hub__grid">
        <div className="set-hub__col">{section('content')}{section('system')}</div>
        <div className="set-hub__col">{section('playback')}{section('profiles')}</div>
      </div>
    </SettingsPage>
  );
}
