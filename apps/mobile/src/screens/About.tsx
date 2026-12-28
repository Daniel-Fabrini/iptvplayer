import { useNavigate } from 'react-router-dom';
import { AppBar, Button, IconButton } from '@nexus/ui';
import { useT, type MessageKey } from '../i18n';
import { LicenseAboutSection } from '../layout/License';
import { SPORT_PHOTO_CREDITS } from '../assets/sports/photos';

const SECTIONS: [MessageKey, MessageKey][] = [
  ['about.what', 'about.whatBody'],
  ['about.privacy', 'about.privacyBody'],
  ['about.payments', 'about.paymentsBody'],
  ['about.problems', 'about.problemsBody'],
  ['about.limits', 'about.limitsBody'],
];

/**
 * Transparency: what PIPO is, where data lives, ads and payments (licence status), how to tell provider from player problems,
 * and the credits of the bundled sports photographs (Module 6; CC BY ones must be credited).
 */
export function About() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="screen screen--settings">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title2">{t('about.title')}</h1>} />
      </div>
      {SECTIONS.map(([title, body]) => (
        <section key={title} className="settings-section">
          <h2 className="nx-overline">{t(title)}</h2>
          <p className="nx-body">{t(body)}</p>
          {title === 'about.problems' && <div><Button variant="secondary" onClick={() => navigate('/sources')}>{t('about.openSources')}</Button></div>}
        </section>
      ))}
      <section className="settings-section">
        <h2 className="nx-overline">{t('about.sportsPhotos')}</h2>
        <p className="nx-body">{t('about.sportsPhotosBody')}</p>
        <ul className="about-credits">
          {SPORT_PHOTO_CREDITS.map((c) => (
            <li key={c.discipline} className="nx-caption nx-muted">{t('about.photoLine', { subject: t(`about.photo.${c.discipline}` as MessageKey), author: c.author, licence: c.licence, source: c.source })}</li>
          ))}
        </ul>
      </section>
      <LicenseAboutSection />
    </div>
  );
}
