import { useNavigate } from 'react-router-dom';
import { useT, type MessageKey } from '../i18n';
import { LicenseAboutSection } from '../layout/License';
import { SPORT_PHOTO_CREDITS } from '../assets/sports/photos';
import { FD_ATTRIBUTION, LISTING_SOURCES, LISTING_SOURCE_IDS } from '@nexus/core';
import { SettingsPage, SettingsRow, SettingsSection } from './settings/SettingsKit';
import './Settings.css';

const SECTIONS: [MessageKey, MessageKey][] = [
  ['about.what', 'about.whatBody'],
  ['about.privacy', 'about.privacyBody'],
  ['about.payments', 'about.paymentsBody'],
  ['about.problems', 'about.problemsBody'],
  ['about.limits', 'about.limitsBody'],
];

/**
 * Transparency: what PIPO is, where data lives, ads and payments (licence status), how to tell provider from player problems,
 * the credits of the bundled sports photographs (Module 6; CC BY ones must be credited), of the official football data
 * (football-data.org: its terms require the attribution), of the TV listings that say which channels show a football game
 * (Trivela, Onde Dá?: their pages are requested, and they see the request's IP address) and of the online subtitles
 * (OpenSubtitles.com, searched from the player).
 */
export function About() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <SettingsPage title={t('about.title')} onBack={() => navigate(-1)} className="about-page">
      {SECTIONS.map(([title, body]) => (
        <SettingsSection key={title} title={t(title)}>
          <p className="about-text">{t(body)}</p>
          {title === 'about.problems' && <SettingsRow icon="server" label={t('about.openSources')} onClick={() => navigate('/sources')} />}
        </SettingsSection>
      ))}
      <SettingsSection title={t('about.sportsPhotos')}>
        <p className="about-text">{t('about.sportsPhotosBody')}</p>
        <ul className="about-credits">
          {SPORT_PHOTO_CREDITS.map((c) => (
            <li key={c.discipline}>{t('about.photoLine', { subject: t(`about.photo.${c.discipline}` as MessageKey), author: c.author, licence: c.licence, source: c.source })}</li>
          ))}
        </ul>
      </SettingsSection>
      <SettingsSection title={t('about.crests')}>
        <p className="about-text">{t('about.crestsBody')}</p>
      </SettingsSection>
      <SettingsSection title={t('about.footballData')}>
        <p className="about-text">{t('about.footballDataBody')}</p>
        <ul className="about-credits">
          <li lang="en">{FD_ATTRIBUTION}</li>
        </ul>
      </SettingsSection>
      <SettingsSection title={t('about.listings')}>
        <p className="about-text">{t('about.listingsBody')}</p>
        <ul className="about-credits">
          {LISTING_SOURCE_IDS.map((id) => <li key={id}>{LISTING_SOURCES[id].name} · {LISTING_SOURCES[id].url}</li>)}
        </ul>
      </SettingsSection>
      <SettingsSection title={t('about.subtitles')}>
        <ul className="about-credits">
          <li>{t('about.subtitlesBody')}</li>
        </ul>
      </SettingsSection>
      <LicenseAboutSection />
    </SettingsPage>
  );
}
