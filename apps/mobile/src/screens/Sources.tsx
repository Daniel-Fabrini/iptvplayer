import { useNavigate } from 'react-router-dom';
import { AppBar, Badge, Button, IconButton, Spinner, StateView, Switch } from '@nexus/ui';
import { useRefreshScheduler, useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import { STATUS_TONE, accountLine, accountView, authorizationLine, faultMessage, guideLine, relativeTime, statusLabel, typeLabel } from '../sources/text';
import { useT } from '../i18n';
import { nativeBridge } from '../native/bridge';
import { MANUAL_ADD_PATH, addSourcePath, pairingSupported } from '../pairing/tvPairing';
import { RefreshBanner } from './UpdateSettings';
import './Sources.css';

export { relativeTime, authorizationLine } from '../sources/text';

/** Source list: each source opens its own page (/sources/:id). */
export function Sources() {
  const t = useT();
  const navigate = useNavigate();
  const manager = useSourceManager();
  const scheduler = useRefreshScheduler();
  const { sources, error, reload } = useSources();

  if (!manager) return <div className="screen"><StateView kind="empty" title={t('sources.notAvailable')} /></div>;

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar
          leading={<IconButton icon="back" label={t('common.back')} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/live'))} />}
          title={<h1 className="nx-title1">{t('sources.title')}</h1>}
          trailing={<IconButton icon="plus" label={t('sources.add')} onClick={() => navigate(addSourcePath(nativeBridge()))} />}
        />
      </div>
      <p className="inline-note sources-intro">{t('sources.intro')}</p>
      {pairingSupported(nativeBridge()) && sources && sources.length > 0 && (
        <div className="pad sources-add-tv">
          <Button icon="link" onClick={() => navigate('/sources/pair')}>{t('pair.entryPrimary')}</Button>
          <Button variant="ghost" icon="plus" onClick={() => navigate(MANUAL_ADD_PATH)}>{t('pair.manualEntry')}</Button>
        </div>
      )}
      {scheduler && sources && sources.some((x) => x.type !== 'demo') && (
        <RefreshBanner scheduler={scheduler}
          lastUpdate={Math.max(0, ...sources.filter((x) => x.type !== 'demo').map((x) => Math.max(x.lastSyncAt ?? 0, x.epgSyncAt ?? 0))) || undefined}
          keptOld={sources.some((x) => x.enabled && x.status === 'error' && !!x.lastSyncAt)} />
      )}

      {error && !sources ? <StateView kind="error" title={t('sources.storageError')} message={error.message} onRetry={reload} />
        : !sources ? <StateView kind="loading" />
        : sources.length === 0 ? (
          <StateView kind="empty" title={t('sources.empty')} message={t('sources.emptyHint')}
            action={<>
              {pairingSupported(nativeBridge()) ? (<>
                <Button icon="link" data-nav-primary onClick={() => navigate('/sources/pair')}>{t('pair.entryPrimary')}</Button>
                <Button variant="secondary" icon="plus" onClick={() => navigate(MANUAL_ADD_PATH)}>{t('pair.manualEntry')}</Button>
              </>) : <Button icon="plus" onClick={() => navigate('/sources/new')}>{t('sources.add')}</Button>}
            </>} />
        ) : (
          <ul className="source-list" aria-label={t('sources.listLabel')}>
            {sources.map((s) => {
              const guide = guideLine(s, t);
              const err = s.status === 'error' ? (s.errorInfo ? faultMessage(s.errorInfo, t) : s.error) : undefined;
              const account = accountLine(s, t);
              const acc = accountView(s);
              return (
                <li key={s.id} className="source-card sources-card">
                  <button type="button" className="source-card__main" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}
                    aria-label={t('sources.open', { name: s.name, status: statusLabel(s, t) })}>
                    <span className="source-card__title">
                      <span className="nx-title3">{s.name}</span>
                      {manager.isSyncing(s.id) || s.status === 'syncing' ? <Spinner size={16} /> : <Badge tone={STATUS_TONE[s.status]}>{statusLabel(s, t)}</Badge>}
                    </span>
                    <span className="source-card__meta">{typeLabel(s, t)}{s.displayHost ? ` · ${s.displayHost}` : ''}</span>
                    <span className="source-card__meta">
                      {s.type === 'demo' ? t('sources.demoContent') : t('sources.channels', { count: s.channelCount })}
                      {guide && ` · ${guide}`}
                      {s.lastSyncAt ? ` · ${t('sources.updatedAgo', { when: relativeTime(s.lastSyncAt, t) })}` : ''}
                    </span>
                    {account && <span className={`source-card__meta source-card__account${acc?.state === 'expired' ? ' is-expired' : ''}`}>{account}</span>}
                    <span className="source-card__meta">{authorizationLine(s, t)}</span>
                    {err && <span className="source-card__error">{err}</span>}
                  </button>
                  <Switch checked={s.enabled} label={t('sources.showInLive', { name: s.name })} onChange={(v) => void manager.update(s.id, { enabled: v })} />
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}
