import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Icon, Spinner } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { nativeBridge } from '../native/bridge';
import { MANUAL_ADD_PATH, PairingController, type PairingBridge, type PairingState } from '../pairing/tvPairing';
import { QrCode } from '../pairing/QrCode';
import { describeSourceError } from '../sources/text';
import { useT, type MessageKey } from '../i18n';
import { SettingsPage } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
import './PairPhone.css';

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * "Configurar através do telemóvel": shows a QR code; the phone opens a page served by the TV on the
 * LAN, sends the list details encrypted, and the TV validates and adds them as a NEW source after the
 * viewer confirms here. See docs/qr-onboarding.md.
 */
export function PairPhone({ bridge = nativeBridge() as PairingBridge | undefined, now = Date.now }: { bridge?: PairingBridge; now?: () => number } = {}) {
  const t = useT();
  const navigate = useNavigate();
  const manager = useSourceManager();
  const controller = useMemo(() => (manager ? new PairingController({ bridge, manager, now }) : undefined), [manager, bridge, now]);
  const state = useSyncExternalStore(controller?.subscribe ?? noop, controller?.get ?? idle);
  const [clock, setClock] = useState(now());

  useEffect(() => {
    if (!controller) return;
    const uninstall = controller.install();
    controller.start();
    const tick = setInterval(() => setClock(now()), 1000);
    return () => { clearInterval(tick); uninstall(); controller.stop(); };
  }, [controller, now]);


  // Added: straight to Home, no completion step (the other sources were kept, see PairingController).
  useEffect(() => { if (state.step === 'done') navigate('/home', { replace: true }); }, [state.step, navigate]);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/sources'));
  const restart = () => controller?.start();

  return (
    <SettingsPage title={t('pair.title')} onBack={back} width="wide" className="pair">
      <div className="pair__body">{controller ? body(state) : <p role="alert">{t('pair.unavailable.other')}</p>}</div>
    </SettingsPage>
  );

  function body(s: PairingState) {
    switch (s.step) {
      case 'idle':
        return <Spinner size={40} />;
      case 'unavailable':
        return (
          <div className="pair__panel" role="alert">
            <p className="nx-title3">{t(`pair.unavailable.${s.reason}` as MessageKey)}</p>
            <div className="pair__actions">
              {s.reason !== 'unsupported' && <Button onClick={restart}>{t('pair.retry')}</Button>}
              <Button variant="secondary" onClick={() => navigate(MANUAL_ADD_PATH, { replace: true })}>{t('pair.manualEntry')}</Button>
            </div>
          </div>
        );
      case 'waiting':
      case 'connected':
        return (
          <div className="pair__grid">
            <div className="pair__qr">
              <QrCode text={s.info.url} label={t('pair.instructions')} />
            </div>
            <div className="pair__side">
              <p className="pair__lead"><Icon name="link" size={22} />{t('pair.instructions')}</p>
              <ol className="pair__steps">
                <li>{t('pair.step1')}</li>
                <li>{t('pair.step2')}</li>
                <li>{t('pair.step3')}</li>
              </ol>
              {s.step === 'waiting'
                ? <p className="pair__status" role="status"><Spinner size={18} /> {t('pair.waiting')}</p>
                : (
                  <div className="pair__code" role="status">
                    <span className="pair__label">{t('pair.connected')} · {t('pair.codeLabel')}</span>
                    <strong>{s.code}</strong>
                    <span className="nx-muted">{t('pair.codeHint')}</span>
                  </div>
                )}
              <p className="nx-muted">{t('pair.expiresIn', { time: mmss(s.info.expiresAt - clock) })}</p>
              <p className="pair__manual">{t('pair.tvAddress', { address: `${s.info.ip}:${s.info.port}` })}</p>
              <p className="nx-muted pair__small">{t('pair.isolation')}</p>
              <div className="pair__actions">
                <Button variant="secondary" onClick={restart}>{t('pair.newCode')}</Button>
                <Button variant="ghost" icon="plus" onClick={() => navigate(MANUAL_ADD_PATH, { replace: true })}>{t('pair.manualEntry')}</Button>
              </div>
            </div>
          </div>
        );
      case 'received':
        return (
          <div className="pair__panel">
            <p className="nx-title2">{t('pair.received')}</p>
            <p className="nx-muted">{t('pair.receivedHint')}</p>
            <dl className="pair__summary">
              <dt>{t('pair.summaryType')}</dt><dd>{t(s.summary.type === 'xtream' ? 'pair.typeXtream' : 'pair.typeM3u')}</dd>
              <dt>{t('pair.summaryName')}</dt><dd>{maskCredentials(s.summary.name)}</dd>
              <dt>{t('pair.summaryHost')}</dt><dd>{s.summary.host}</dd>
              {s.code && (<><dt>{t('pair.codeLabel')}</dt><dd className="pair__code-inline">{s.code}</dd></>)}
            </dl>
            {/* No checkbox on the TV (hard to reach with a remote): pressing Confirm is the declaration. */}
            <p className="nx-muted pair__declare">{t('pair.declareOnConfirm')}</p>
            <div className="pair__actions">
              <Button size="lg" autoFocus onClick={() => void controller?.confirm(true)}>{t('pair.confirm')}</Button>
              <Button variant="secondary" onClick={() => controller?.reject()}>{t('pair.reject')}</Button>
            </div>
          </div>
        );
      case 'validating':
      case 'importing':
        return (
          <div className="pair__panel" role="status">
            <Spinner size={40} />
            <p className="nx-title3">{t(s.step === 'validating' ? 'pair.validating' : 'pair.importing')}</p>
            <p className="nx-muted">{maskCredentials(s.summary.name)} · {maskCredentials(s.summary.host)}</p>
          </div>
        );
      case 'done':
        return <div className="pair__panel" role="status"><Spinner size={40} /></div>;
      case 'failed':
        return (
          <div className="pair__panel" role="alert">
            <p className="nx-title3">{t(`pair.failed.${s.result}` as MessageKey)}</p>
            {s.error !== undefined && s.result !== 'rejected' && <p className="nx-muted">{maskCredentials(describeSourceError(s.error, t))}</p>}
            {s.info && <p className="nx-muted" role="status"><Spinner size={16} /> {t('pair.waitingAgain')}</p>}
            <div className="pair__actions">
              <Button onClick={restart}>{t('pair.retry')}</Button>
              <Button variant="ghost" onClick={back}>{t('pair.cancel')}</Button>
            </div>
          </div>
        );
      case 'expired':
      case 'error':
        return (
          <div className="pair__panel" role="alert">
            <p className="nx-title3">{t(s.step === 'expired' ? 'pair.expired' : (`pair.error.${s.reason}` as MessageKey))}</p>
            <div className="pair__actions">
              <Button onClick={restart}>{t('pair.newCode')}</Button>
              <Button variant="ghost" onClick={back}>{t('pair.cancel')}</Button>
            </div>
          </div>
        );
    }
  }
}

const noop = () => () => {};
const IDLE: PairingState = { step: 'idle' };
const idle = () => IDLE;
