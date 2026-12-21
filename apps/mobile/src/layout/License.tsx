import { useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Button, IconButton, Monogram, Wordmark } from '@nexus/ui';
import { useT } from '../i18n';
import {
  allowedWhileLocked, billingBridge, buyLifetime, cardDismissed, dismissCard, isLocked, licenseStore, licenseView,
  restorePurchase, useLicenseView, type BillingStatus,
} from '../state/license';
import './license.css';

type T = ReturnType<typeof useT>;

/** Play Billing status line (nothing while ready and nothing pending). */
function billingNote(t: T, billing: BillingStatus, pending: boolean): string | undefined {
  if (pending) return t('license.pending');
  if (billing === 'unavailable') return t('license.unavailable');
  if (billing === 'error') return t('license.error');
  if (billing === 'connecting' || billing === 'idle') return t('license.connecting');
  return undefined;
}

/** Comprar (only when Play has the product loaded) and Restaurar compra (asks Play again). */
function PurchaseActions({ price, billing, primary }: { price: string; billing: BillingStatus; primary?: boolean }) {
  const t = useT();
  // A press that cannot reach Play's purchase sheet always gets a visible answer (never a silent no-op).
  const [hint, setHint] = useState(false);
  if (!billingBridge()) return null;
  return (
    <>
    <div className="license-actions">
      {/* Always offered: when Play has not loaded the product yet, the press reconnects to Play instead. */}
      <Button variant="primary" icon="sparkle" data-nav-primary={primary || undefined}
        onClick={() => { if (billing === 'ready') { buyLifetime(); setHint(false); } else { restorePurchase(); setHint(true); } }}>{t('license.buy', { price })}</Button>
      <Button variant="secondary" icon="refresh" onClick={() => restorePurchase()}>{t('license.restore')}</Button>
    </div>
    {hint && billing !== 'ready' && <p className="nx-caption license-hint" role="alert">{t('license.installFromPlay')}</p>}
    </>
  );
}

/** Home notice: closed test days, or the free trial with the price. Dismissible for this session. Never shown once purchased. */
export function LicenseCard() {
  const t = useT();
  const view = useLicenseView();
  const [hidden, setHidden] = useState(cardDismissed);
  if (hidden || view.kind === 'none' || view.kind === 'checking' || isLocked(view)) return null;
  let title: string;
  let body: string | undefined;
  let actions = null;
  if (view.kind === 'closed' && !view.ended) {
    // Closed test: one discreet line, the full wording stays in Settings → Sobre.
    return (
      <section className="license-card license-card--compact" role="status" aria-label={t('license.section')} data-nav-section>
        <p className="license-card__title">
          {t('license.closedShort')}<span className="license-card__sep" aria-hidden="true"> · </span>
          <span className="nx-muted">{t('license.closedLeft', { count: view.daysLeft })}</span>
        </p>
        <IconButton icon="close" size="sm" label={t('license.dismiss')} onClick={() => { dismissCard(); setHidden(true); }} />
      </section>
    );
  }
  if (view.kind === 'closed') {
    title = t('license.closedTitle', { days: view.periodDays });
    body = view.ended ? t('license.closedEnded') : t('license.closedLeft', { count: view.daysLeft });
  } else if (view.kind === 'trial') {
    title = t('license.trialLeft', { count: view.daysLeft, price: view.price });
    body = billingNote(t, view.billing, view.pending);
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else {
    title = t('license.expiredTitle');
    body = [t('license.expiredBody', { price: view.price }), t('license.debugNoLock')].join(' ');
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  }
  return (
    <section className="license-card" role="status" aria-label={t('license.section')} data-nav-section>
      <div className="license-card__text">
        <p className="license-card__title">{title}</p>
        {body && <p className="nx-caption nx-muted">{body}</p>}
        {actions}
      </div>
      <IconButton icon="close" size="sm" label={t('license.dismiss')} onClick={() => { dismissCard(); setHidden(true); }} />
    </section>
  );
}

/** Full-screen paywall once the production trial is over (never in debug builds or the closed channel). */
export function Paywall() {
  const t = useT();
  const navigate = useNavigate();
  const view = useLicenseView();
  if (view.kind !== 'expired') return null;
  const note = billingNote(t, view.billing, view.pending);
  return (
    <div className="screen paywall" role="region" aria-labelledby="paywall-title">
      <div className="paywall__panel">
        <span className="paywall__brand"><Monogram size={44} /><Wordmark size={18} /></span>
        <h1 id="paywall-title" className="nx-title2">{t('license.expiredTitle')}</h1>
        <p className="nx-body">{t('license.expiredBody', { price: view.price })}</p>
        {note && <p className="nx-caption nx-muted" role="status">{note}</p>}
        <PurchaseActions price={view.price} billing={view.billing} primary />
        <div className="license-actions">
          <Button variant="ghost" icon="settings" onClick={() => navigate('/settings')}>{t('nav.settings')}</Button>
          <Button variant="ghost" icon="alert" onClick={() => navigate('/settings/about')}>{t('about.title')}</Button>
        </div>
      </div>
    </div>
  );
}

/** Route outlet that shows the paywall instead of the screen while locked (Settings and About stay open). */
export function LicenseGate() {
  const { pathname } = useLocation();
  const view = useLicenseView();
  if (!isLocked(view) || allowedWhileLocked(pathname)) return <Outlet />;
  return view.kind === 'checking' ? <LicenseChecking /> : <Paywall />;
}

/** Fresh install: a short wait while the shell confirms the trial start with the server. */
export function LicenseChecking() {
  const t = useT();
  return (
    <div className="screen paywall" role="region" aria-labelledby="license-checking-title" aria-busy="true">
      <div className="paywall__panel">
        <span className="paywall__brand"><Monogram size={44} /><Wordmark size={18} /></span>
        <h1 id="license-checking-title" className="nx-title2">{t('license.checking')}</h1>
        <p className="nx-body" role="status">{t('license.checkingBody')}</p>
      </div>
    </div>
  );
}

/** Settings → Sobre: permanent licence line (and purchase actions in the production channel). */
export function LicenseAboutSection() {
  const t = useT();
  useLicenseView(); // re-render on changes
  const info = licenseStore.get();
  const view = licenseView(info);
  let lines: string[];
  let actions = null;
  if (!info) lines = [t('license.none')];
  else if (info.status === 'purchased') lines = [t('license.purchased')];
  else if (view.kind === 'closed') lines = [t('license.closedTitle', { days: view.periodDays }), view.ended ? t('license.closedEnded') : t('license.closedLeft', { count: view.daysLeft })];
  else if (view.kind === 'trial') {
    lines = [t('license.trialLeft', { count: view.daysLeft, price: view.price }), billingNote(t, view.billing, view.pending) ?? ''];
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else if (view.kind === 'expired') {
    lines = [t('license.expiredTitle'), t('license.expiredBody', { price: view.price }), view.locked ? '' : t('license.debugNoLock'), billingNote(t, view.billing, view.pending) ?? ''];
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else if (view.kind === 'checking') lines = [t('license.checking')];
  else lines = [t('license.none')];
  return (
    <section className="settings-section" aria-labelledby="about-license">
      <h2 id="about-license" className="nx-overline">{t('license.section')}</h2>
      {lines.filter(Boolean).map((l) => <p key={l} className="nx-body">{l}</p>)}
      {actions}
    </section>
  );
}
