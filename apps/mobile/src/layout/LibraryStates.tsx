import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate, useRouteError } from 'react-router-dom';
import { SourceError, type SourceRecord } from '@nexus/core';
import { Badge, Button, Icon, Monogram, Wordmark, type IconName } from '@nexus/ui';
import { nativeBridge } from '../native/bridge';
import { MANUAL_ADD_PATH, pairingSupported } from '../pairing/tvPairing';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { useT, type MessageKey } from '../i18n';
import { remoteLikely } from './remoteNavigation';
import { SettingsRow, useFocusMemory } from '../screens/settings/SettingsKit';
import { maskCredentials } from '../screens/settings/maskCredentials';
import './libraryStates.css';

/**
 * Library and app-wide states (Module 10): the first-run welcome, the load error, the crash fallback and the offline
 * notice. One look for all of them (StatePanel: icon, title, cause, the "nothing was lost" line and the actions), on TV
 * and phones, built on the @nexus/ui components and the settings primitives (Module 9).
 */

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

/** The device's connection as the system reports it (`online` / `offline` events). Read only: nothing is sent. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/**
 * Outside the app shell (splash, crash fallback over the whole screen) the shell's remote controller is not running:
 * arrows move along the panel's actions in order (Left / Up: previous, Right / Down: next) and never scroll the page.
 */
function moveAlong(e: KeyboardEvent, root: HTMLElement | null): void {
  if (!root || !ARROW_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
  const items = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')];
  if (!items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = i < 0 ? items[0] : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? items[i - 1] : items[i + 1];
  next?.focus({ preventScroll: true });
}

export interface StatePanelProps {
  tone?: 'error' | 'info';
  icon: IconName;
  title: string;
  titleId: string;
  /** What happened and the likely cause. */
  children?: ReactNode;
  /** Reassurance that nothing was lost (check mark, accent colour). */
  safe?: string;
  actions: ReactNode;
  /**
   * Outside the app shell: with a remote, focus lands on the primary action (`data-nav-primary`) and arrows move
   * along the actions (inside the shell its own controller does both).
   */
  standalone?: boolean;
  className?: string;
}

/** One panel for every blocking state (load error, crash fallback): icon, title, explanation, safe line, actions. */
export function StatePanel({ tone = 'error', icon, title, titleId, children, safe, actions, standalone, className = '' }: StatePanelProps) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!standalone || !remoteLikely()) return;
    const id = window.setTimeout(() => {
      const a = document.activeElement;
      if (a && a !== document.body && ref.current?.contains(a)) return;
      ref.current?.querySelector<HTMLElement>('[data-nav-primary]')?.focus({ preventScroll: true });
    }, 40);
    return () => window.clearTimeout(id);
  }, [standalone]);
  return (
    <section ref={ref} className={`state-panel state-panel--${tone} ${className}`} role={tone === 'error' ? 'alert' : undefined} aria-labelledby={titleId}
      onKeyDown={standalone ? (e) => moveAlong(e, ref.current) : undefined}>
      <span className="state-panel__icon" aria-hidden="true"><Icon name={icon} size={24} /></span>
      <div className="state-panel__body">
        <h1 id={titleId} className="state-panel__title">{title}</h1>
        {children}
        {safe && <p className="state-panel__safe"><Icon name="check" size={16} />{safe}</p>}
      </div>
      <div className="state-panel__actions">{actions}</div>
    </section>
  );
}

type AddChoice = { key: string; icon: IconName; label: MessageKey; hint: MessageKey; type: 'xtream' | 'm3u-url' | 'm3u-file' };
const ADD_CHOICES: readonly AddChoice[] = [
  { key: 'xtream', icon: 'server', label: 'addUi.accountTitle', hint: 'onboard.xtreamHint', type: 'xtream' },
  { key: 'link', icon: 'globe', label: 'addUi.linkTitle', hint: 'onboard.linkHint', type: 'm3u-url' },
  { key: 'file', icon: 'folder', label: 'addUi.fileTitle', hint: 'onboard.fileHint', type: 'm3u-file' },
];

/**
 * First run / no source of their own: a welcome, never an error. Every way to add a list is one press away: on a TV
 * with the shell, the phone (QR code) first and typing with the remote (Xtream, M3U link, M3U file) below; on phones
 * and in a browser the three kinds open the form on the kind chosen; the demo while it is on.
 */
export function WelcomePanel({ demo }: { demo?: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const root = useRef<HTMLElement>(null);
  useFocusMemory(root);
  const tv = pairingSupported(nativeBridge());
  const formPath = (type: AddChoice['type']) => (tv ? `${MANUAL_ADD_PATH}&type=${type}` : `/sources/new?type=${type}`);
  return (
    <section ref={root} className={`welcome${tv ? ' welcome--pairing' : ''}`} aria-labelledby="welcome-title">
      <div className="welcome__intro">
        <div className="welcome__brand" aria-hidden="true"><Monogram size={56} /><Wordmark size={18} /></div>
        <h1 id="welcome-title" className="welcome__title">{t('welcome.title')}</h1>
        <p className="welcome__text">{t('welcome.text')}</p>
        <p className="welcome__private"><Icon name="lock" size={16} />{t('welcome.private')}</p>
      </div>
      <div className="welcome__choices">
        <h2 className="welcome__heading">{t('welcome.add')}</h2>
        {tv && (
          <div className="set-group welcome__group welcome__group--phone">
            <SettingsRow icon="link" label={t('pair.entryPrimary')} description={t('pair.entryHint')} className="welcome__choice"
              trailing={<Badge tone="gold">{t('onboard.recommended')}</Badge>} onClick={() => navigate('/sources/pair')} data={{ 'data-nav-primary': '' }} />
          </div>
        )}
        {tv && <p className="welcome__subhead">{t('pair.manualEntry')}</p>}
        <div className="set-group welcome__group">
          {ADD_CHOICES.map((c, i) => (
            <SettingsRow key={c.key} icon={c.icon} label={t(c.label)} description={t(c.hint)} className="welcome__choice"
              onClick={() => navigate(formPath(c.type))} data={!tv && i === 0 ? { 'data-nav-primary': '' } : undefined} />
          ))}
        </div>
        {demo && <Button variant="ghost" icon="play" className="welcome__demo" onClick={demo}>{t('welcome.demo')}</Button>}
      </div>
    </section>
  );
}

/** A source exists but loading it failed: what happened, the likely cause, and that nothing was deleted. */
export function LoadErrorPanel({ cause, onRetry, onContinue, retrying, standalone }: {
  cause: FailureCause; onRetry: () => void; onContinue?: () => void; retrying?: boolean; standalone?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const online = useOnline();
  return (
    <StatePanel icon="alert" titleId="load-error-title" title={t('loadError.title')} safe={t('loadError.safe')} standalone={standalone} className="load-error"
      actions={(<>
        <Button size="lg" icon="refresh" data-nav-primary loading={retrying} onClick={onRetry}>{t('common.retry')}</Button>
        <Button size="lg" variant="secondary" icon="server" onClick={() => navigate('/sources')}>{t('loadError.manage')}</Button>
        {onContinue && <Button size="lg" variant="ghost" onClick={onContinue}>{t('loadError.continue')}</Button>}
      </>)}>
      <p className="state-panel__text">{t(`loadError.cause.${cause}` as MessageKey)}</p>
      {!online && <p className="state-panel__text state-panel__text--offline"><Icon name="signalOff" size={16} />{t('loadError.offline')}</p>}
    </StatePanel>
  );
}

/**
 * Crash fallback (the routes' errorElement): a screen that failed to render or to load its code (e.g. the player's chunk
 * after an update) shows this instead of the router's developer page. Nothing technical is shown; the message is logged
 * masked. Try again reloads the app on the same screen; Go to Home leaves it. Inside the shell the header stays usable.
 */
export function RouteError({ standalone }: { standalone?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const error = useRouteError();
  useEffect(() => {
    console.warn('[nexus/route] screen failed:', maskCredentials(error instanceof Error ? `${error.name}: ${error.message}` : String(error)));
  }, [error]);
  return (
    <div className={`screen state-screen${standalone ? ' state-screen--full' : ''}`}>
      <StatePanel icon="alert" titleId="route-error-title" title={t('crash.title')} safe={t('crash.safe')} standalone={standalone} className="route-error"
        actions={(<>
          <Button size="lg" icon="refresh" data-nav-primary onClick={() => { try { window.location.reload(); } catch { /* not in a browser */ } }}>{t('common.retry')}</Button>
          <Button size="lg" variant="secondary" icon="home" onClick={() => navigate('/home', { replace: true })}>{t('crash.home')}</Button>
        </>)}>
        <p className="state-panel__text">{t('crash.text')}</p>
      </StatePanel>
    </div>
  );
}

/**
 * The device lost its connection: a quiet notice above the content (never focusable, never blocking), and a short
 * "back online" when it returns. The live region stays in the page so screen readers announce both.
 */
export function OfflineBanner() {
  const t = useT();
  const online = useOnline();
  const [back, setBack] = useState(false);
  const [compact, setCompact] = useState(false);
  const was = useRef(online);
  useEffect(() => {
    const wasOnline = was.current;
    was.current = online;
    if (!online) {
      // The full notice first, then only its title (a small pill) so it does not stay over the content.
      setBack(false); setCompact(false);
      const id = window.setTimeout(() => setCompact(true), 8000);
      return () => window.clearTimeout(id);
    }
    if (wasOnline) return;
    setBack(true);
    const id = window.setTimeout(() => setBack(false), 3200);
    return () => window.clearTimeout(id);
  }, [online]);
  return (
    // aria-live without role="status": announced the same, and not an always-present "status" role on every screen.
    <div className="offline-live" aria-live="polite" aria-atomic="true">
      {(!online || back) && (
        <div className={`offline-banner${online ? ' is-back' : compact ? ' is-compact' : ''}`}>
          <Icon name={online ? 'check' : 'signalOff'} size={18} className="offline-banner__icon" />
          <p className="offline-banner__text">
            <strong>{t(online ? 'offline.back' : 'offline.title')}</strong>
            {!online && <span>{t('offline.text')}</span>}
          </p>
        </div>
      )}
    </div>
  );
}
