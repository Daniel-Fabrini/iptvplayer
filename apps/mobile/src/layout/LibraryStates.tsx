import { useNavigate } from 'react-router-dom';
import { SourceError, type SourceRecord } from '@nexus/core';
import { Button, Monogram, Wordmark } from '@nexus/ui';
import { nativeBridge } from '../native/bridge';
import { MANUAL_ADD_PATH, pairingSupported } from '../pairing/tvPairing';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { useT, type MessageKey } from '../i18n';

/** The viewer's own sources (the bundled fictional demo does not count). */
export const ownSources = (sources: readonly SourceRecord[] | undefined) => (sources ?? []).filter((s) => s.id !== DEMO_SOURCE_ID && s.type !== 'demo');

export type FailureCause = 'network' | 'auth' | 'source' | 'storage';

/**
 * Most likely cause of a failed library load. Loading reads what was saved on this device, so an
 * error that is not a provider error is a storage problem; a provider error (or the last sync's
 * error of an enabled source) names the connection, the account or the list itself.
 */
export function failureCause(error: unknown, sources?: readonly SourceRecord[]): FailureCause {
  const code = error instanceof SourceError ? error.code
    : ownSources(sources).find((s) => s.enabled && s.status === 'error')?.errorInfo?.code;
  if (code === 'network' || code === 'server') return 'network';
  if (code === 'auth' || code === 'expired') return 'auth';
  if (code === 'not-found' || code === 'invalid-playlist' || code === 'empty' || code === 'invalid-input') return 'source';
  return error instanceof SourceError ? 'source' : 'storage';
}

/** First run / no source of their own: a welcome, never an error. */
export function WelcomePanel({ demo }: { demo?: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const tv = pairingSupported(nativeBridge());
  return (
    <section className="library-state library-state--welcome" aria-labelledby="welcome-title">
      <div className="library-state__brand" aria-hidden="true"><Monogram size={64} /><Wordmark size={18} /></div>
      <h1 id="welcome-title" className="library-state__title">{t('welcome.title')}</h1>
      <p className="library-state__text">{t('welcome.text')}</p>
      <div className="library-state__actions">
        {tv ? (<>
          {/* TV: the phone (QR) is the foolproof way; typing with the remote is the fallback. */}
          <Button size="lg" icon="link" data-nav-primary onClick={() => navigate('/sources/pair')}>{t('pair.entryPrimary')}</Button>
          <Button size="lg" variant="secondary" icon="plus" onClick={() => navigate(MANUAL_ADD_PATH)}>{t('pair.manualEntry')}</Button>
        </>) : (
          <Button size="lg" icon="plus" data-nav-primary onClick={() => navigate('/sources/new')}>{t('welcome.add')}</Button>
        )}
        {demo && <Button size="lg" variant="ghost" onClick={demo}>{t('welcome.demo')}</Button>}
      </div>
      <p className="library-state__note">{t('welcome.private')}</p>
    </section>
  );
}

/** A source exists but loading it failed: what happened, the likely cause, and that nothing was deleted. */
export function LoadErrorPanel({ cause, onRetry, onContinue, retrying }: { cause: FailureCause; onRetry: () => void; onContinue?: () => void; retrying?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <section className="library-state library-state--error" role="alert" aria-labelledby="load-error-title">
      <h1 id="load-error-title" className="library-state__title">{t('loadError.title')}</h1>
      <p className="library-state__text">{t(`loadError.cause.${cause}` as MessageKey)}</p>
      <p className="library-state__safe">{t('loadError.safe')}</p>
      <div className="library-state__actions">
        <Button size="lg" icon="refresh" data-nav-primary loading={retrying} onClick={onRetry}>{t('common.retry')}</Button>
        <Button size="lg" variant="secondary" icon="server" onClick={() => navigate('/sources')}>{t('loadError.manage')}</Button>
        {onContinue && <Button size="lg" variant="ghost" onClick={onContinue}>{t('loadError.continue')}</Button>}
      </div>
    </section>
  );
}
