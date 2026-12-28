import { useNavigate } from 'react-router-dom';
import { Badge, Button, Icon } from '@nexus/ui';
import { useT } from '../i18n';

/**
 * Sports (header tab): an honest "coming soon" until the sports module lands. Its data will come from the
 * list's own TV guide (EPG); nothing here is invented or simulated.
 */
export function Sports() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <div className="screen screen--sports">
      <section className="soon" aria-labelledby="sports-soon-title">
        <span className="soon__icon" aria-hidden="true"><Icon name="sports" size={40} /></span>
        <Badge tone="neutral">{t('sports.soonBadge')}</Badge>
        <h1 id="sports-soon-title" className="nx-title1">{t('sports.soonTitle')}</h1>
        <p className="soon__text">{t('sports.soonText')}</p>
        <Button variant="secondary" icon="live" data-nav-primary onClick={() => navigate('/live')}>{t('sports.openLive')}</Button>
      </section>
    </div>
  );
}
