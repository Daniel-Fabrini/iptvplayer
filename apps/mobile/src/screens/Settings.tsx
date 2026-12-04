import { useNavigate } from 'react-router-dom';
import { AppBar, Icon, type IconName } from '@nexus/ui';
import { LOCALES, LOCALE_NAMES, detectLocale, localeStore, useLocale, useT, type MessageKey } from '../i18n';
import { nativeBridge } from '../native/bridge';
import './Settings.css';

interface SettingsLink { to: string; icon: IconName; title: MessageKey; hint: MessageKey }

/**
 * Settings hub. Each area owns its own page; this screen only links to them.
 * Add an entry to LINKS when a new settings page is added (route in App.tsx).
 */
const LINKS: SettingsLink[] = [
  { to: '/sources', icon: 'server', title: 'settings.sources', hint: 'settings.sourcesHint' },
  { to: '/settings/player', icon: 'play', title: 'settings.player', hint: 'settings.playerHint' },
  { to: '/settings/updates', icon: 'refresh', title: 'updates.title', hint: 'updates.settingsHint' },
  { to: '/settings/channels', icon: 'grid', title: 'manage.title', hint: 'manage.settingsHint' },
  { to: '/settings/reminders', icon: 'bell', title: 'reminders.title', hint: 'reminders.settingsHint' },
  { to: '/settings/organize', icon: 'filter', title: 'organize.title', hint: 'organize.settingsHint' },
  { to: '/settings/diagnostics', icon: 'sparkle', title: 'diag.title', hint: 'diag.settingsHint' },
  { to: '/settings/parental', icon: 'lock', title: 'parental.title', hint: 'parental.hint' },
  { to: '/settings/backup', icon: 'upload', title: 'backup.title', hint: 'backup.hint' },
  { to: '/settings/about', icon: 'alert', title: 'about.title', hint: 'about.hint' },
];

export function Settings() {
  const t = useT();
  const locale = useLocale();
  const auto = localeStore.followsDevice(); // re-read on every render; a locale change re-renders
  const navigate = useNavigate();
  const version = nativeBridge()?.version?.() ?? __APP_VERSION__;
  return (
    <div className="screen screen--settings">
      <div className="sticky-top"><AppBar title={<h1 className="nx-title2">{t('settings.title')}</h1>} /></div>
      <section className="settings-section" aria-labelledby="settings-language">
        <h2 id="settings-language" className="nx-overline">{t('settings.language')}</h2>
        <div className="settings-options" role="radiogroup" aria-labelledby="settings-language">
          <button type="button" role="radio" aria-checked={auto}
            className={`settings-option${auto ? ' is-selected' : ''}`} onClick={() => localeStore.useDevice()}>
            <span>{t('settings.languageDevice', { language: LOCALE_NAMES[detectLocale()] })}</span>
            {auto && <Icon name="check" size={20} />}
          </button>
          {LOCALES.map((l) => (
            <button key={l} type="button" role="radio" aria-checked={!auto && locale === l} lang={l}
              className={`settings-option${!auto && locale === l ? ' is-selected' : ''}`} onClick={() => localeStore.set(l)}>
              <span>{LOCALE_NAMES[l]}</span>
              {!auto && locale === l && <Icon name="check" size={20} />}
            </button>
          ))}
        </div>
        <p className="nx-caption nx-muted">{t('settings.languageHint')}</p>
      </section>
      <section className="settings-section">
        {LINKS.map((l) => (
          <button key={l.to} type="button" className="settings-link" onClick={() => navigate(l.to)}>
            <Icon name={l.icon} size={22} />
            <span className="settings-link__text"><strong>{t(l.title)}</strong><span className="nx-caption nx-muted">{t(l.hint)}</span></span>
            <Icon name="chevronRight" size={18} />
          </button>
        ))}
      </section>
      <p className="nx-caption nx-muted settings-version">NEXUS · {t('settings.version', { version })}</p>
    </div>
  );
}
