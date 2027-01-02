import { useNavigate } from 'react-router-dom';
import { LISTING_SOURCE_IDS } from '@nexus/core';
import { useT } from '../i18n';
import { setListingsEnabled, useListings } from '../data/listings';
import { ListingsCredit } from './sports/SportsListingsCredit';
import { SettingsPage, SettingsSection, ToggleRow } from './settings/SettingsKit';
import './sports/sports.css';

/**
 * Settings → Sports: "Canais das transmissões (Trivela, Onde Dá?)" — which channels show a football game, from the two
 * public TV listings (data/listings.ts). On by default; off, the app asks these sites nothing and forgets what it kept.
 * Says plainly what is requested and that the sites see the request's IP address, with a link to each site.
 */
export function SportsSettings() {
  const t = useT();
  const navigate = useNavigate();
  const listings = useListings();
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/settings'));
  return (
    <SettingsPage title={t('sportsSettings.title')} onBack={back} className="sports-settings">
      <SettingsSection title={t('sportsSettings.channels')} description={t('sportsSettings.channelsHint')}>
        <ToggleRow icon="sports" label={t('sportsSettings.listings')} description={t('sportsSettings.listingsHint')} checked={listings.enabled}
          onChange={setListingsEnabled} />
        {!listings.available && <p className="sports-settings__note">{t('sportsSettings.listingsUnavailable')}</p>}
        <ListingsCredit sources={LISTING_SOURCE_IDS} className="sports-settings__credit" />
      </SettingsSection>
    </SettingsPage>
  );
}
