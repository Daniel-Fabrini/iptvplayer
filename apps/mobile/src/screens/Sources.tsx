import { useNavigate } from 'react-router-dom';
import { Badge, Button, Spinner, Switch } from '@nexus/ui';
import { useRefreshScheduler, useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import { STATUS_TONE, accountLine, accountView, authorizationLine, faultMessage, guideLine, relativeTime, statusLabel, typeLabel } from '../sources/text';
import { useT } from '../i18n';
import { nativeBridge } from '../native/bridge';
import { MANUAL_ADD_PATH, addSourcePath, pairingSupported } from '../pairing/tvPairing';
import { RefreshBanner } from './UpdateSettings';
import { SettingsPage, SettingsRow, SettingsSection, SettingsState } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
import './Sources.css';

export { relativeTime, authorizationLine } from '../sources/text';

/**
 * Source list (Module 9 look): each source is a Carbon card that opens its own page (/sources/:id), with its status,
 * type and host, counts, guide, account (from the provider's own answer, when it sends one), authorisation and the
 * last error, plus its on/off switch. Names, hosts and messages go through the credential mask. TV: two columns.
 */
export function Sources() {
  const t = useT();
  const navigate = useNavigate();
  const manager = useSourceManager();
  const scheduler = useRefreshScheduler();
  const { sources, error, reload } = useSources();
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/live'));
  const tvPairing = pairingSupported(nativeBridge());

  if (!manager) return <SettingsPage title={t('sources.title')} onBack={back}><SettingsState kind="empty" title={t('sources.notAvailable')} /></SettingsPage>;

  const own = (sources ?? []).filter((x) => x.type !== 'demo');
  return (
    <SettingsPage title={t('sources.title')} onBack={back} width="wide" className="sources-page"
      trailing={<Button variant="secondary" icon="plus" onClick={() => navigate(addSourcePath(nativeBridge()))}>{t('sources.add')}</Button>}>
      <p className="set-section__desc sources-intro">{t('sources.intro')}</p>

      {tvPairing && sources && sources.length > 0 && (
        <SettingsSection title={t('sourcesUi.addTitle')}>
          <SettingsRow icon="link" label={t('pair.entryPrimary')} ariaLabel={t('pair.entryPrimary')} description={t('pair.entryHint')} onClick={() => navigate('/sources/pair')} />
          <SettingsRow icon="plus" label={t('pair.manualEntry')} ariaLabel={t('pair.manualEntry')} onClick={() => navigate(MANUAL_ADD_PATH)} />
        </SettingsSection>
      )}

      {scheduler && own.length > 0 && (
        <SettingsSection title={t('sourcesUi.refreshTitle')}>
          <RefreshBanner scheduler={scheduler}
            lastUpdate={Math.max(0, ...own.map((x) => Math.max(x.lastSyncAt ?? 0, x.epgSyncAt ?? 0))) || undefined}
            keptOld={own.some((x) => x.enabled && x.status === 'error' && !!x.lastSyncAt)} />
        </SettingsSection>
      )}

      {error && !sources ? <SettingsState kind="error" title={t('sources.storageError')} message={maskCredentials(error.message)} onRetry={reload} />
        : !sources ? <SettingsState kind="loading" />
        : sources.length === 0 ? (
          <SettingsState kind="empty" icon="server" title={t('sources.empty')} message={t('sources.emptyHint')}
            action={<div className="set-actions">
              {tvPairing ? (<>
                <Button icon="link" data-nav-primary onClick={() => navigate('/sources/pair')}>{t('pair.entryPrimary')}</Button>
                <Button variant="secondary" icon="plus" onClick={() => navigate(MANUAL_ADD_PATH)}>{t('pair.manualEntry')}</Button>
              </>) : <Button icon="plus" onClick={() => navigate('/sources/new')}>{t('sources.add')}</Button>}
            </div>} />
        ) : (
          <SettingsSection variant="plain" title={t('sourcesUi.yourSources', { count: sources.length })}>
            <ul className="src-list" aria-label={t('sources.listLabel')}>
              {sources.map((s) => {
                const name = maskCredentials(s.name);
                const guide = guideLine(s, t);
                const err = s.status === 'error' ? maskCredentials(s.errorInfo ? faultMessage(s.errorInfo, t) : s.error) : undefined;
                const account = accountLine(s, t);
                const acc = accountView(s);
                return (
                  <li key={s.id} className="src-card">
                    <button type="button" className="source-card__main" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}
                      aria-label={t('sources.open', { name, status: statusLabel(s, t) })}>
                      <span className="src-card__title">
                        <span className="src-card__name">{name}</span>
                        {manager.isSyncing(s.id) || s.status === 'syncing' ? <Spinner size={16} /> : <Badge tone={STATUS_TONE[s.status]}>{statusLabel(s, t)}</Badge>}
                      </span>
                      <span className="src-card__meta">{typeLabel(s, t)}{s.displayHost ? ` · ${maskCredentials(s.displayHost)}` : ''}</span>
                      <span className="src-card__meta">
                        {s.type === 'demo' ? t('sources.demoContent') : t('sources.channels', { count: s.channelCount })}
                        {guide && ` · ${guide}`}
                        {s.lastSyncAt ? ` · ${t('sources.updatedAgo', { when: relativeTime(s.lastSyncAt, t) })}` : ''}
                      </span>
                      {account && <span className={`src-card__meta src-card__account${acc?.state === 'expired' ? ' is-expired' : ''}`}>{maskCredentials(account)}</span>}
                      <span className="src-card__meta">{authorizationLine(s, t)}</span>
                      {err && <span className="src-card__meta src-card__error">{err}</span>}
                    </button>
                    <span className="src-card__switch">
                      <Switch checked={s.enabled} label={t('sources.showInLive', { name })} onChange={(v) => void manager.update(s.id, { enabled: v })} />
                      <span className="src-card__switch-label" aria-hidden="true">{s.enabled ? t('sourcesUi.on') : t('sourcesUi.off')}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </SettingsSection>
        )}
    </SettingsPage>
  );
}
