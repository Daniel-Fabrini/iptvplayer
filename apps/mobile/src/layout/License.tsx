import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Button, Icon, IconButton, Monogram, Wordmark, type IconName } from '@nexus/ui';
import { useT } from '../i18n';
import {
  allowedWhileLocked, billingBridge, buyLifetime, cardDismissed, dismissCard, isLocked, licenseStore, licenseView,
  restorePurchase, useLicenseView, type BillingStatus,
} from '../state/license';
import { Notice, SettingsRow, SettingsSection, useFocusMemory } from '../screens/settings/SettingsKit';
import { remoteLikely, remoteRouteChanged, reveal } from './remoteNavigation';
import './license.css';

/**
 * Licence presentation (Module 10): the Home card (trial / closed test), the paywall, the start-up licence check and the
 * Settings → Sobre section. What is locked, when, the trial length and the purchase / restore calls all come from
 * state/license.ts and the Android shell, unchanged; this file only decides how they look. Honest by construction: the
 * price is the one Play reports (or FALLBACK_PRICE), shown as a one-time payment with no subscription; no discounts,
 * timers or urgency; Restore purchase and the ways out (Settings, About, dismiss) are always there.
 */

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
function PurchaseActions({ price, billing, primary, size = 'md' }: { price: string; billing: BillingStatus; primary?: boolean; size?: 'md' | 'lg' }) {
  const t = useT();
  // A press that cannot reach Play's purchase sheet always gets a visible answer (never a silent no-op).
  const [hint, setHint] = useState(false);
  if (!billingBridge()) return null;
  return (
    <div className="license-purchase">
      <div className="license-actions">
        {/* Always offered: when Play has not loaded the product yet, the press reconnects to Play instead. */}
        <Button variant="primary" size={size} icon="sparkle" data-nav-primary={primary || undefined}
          onClick={() => { if (billing === 'ready') { buyLifetime(); setHint(false); } else { restorePurchase(); setHint(true); } }}>{t('license.buy', { price })}</Button>
        <Button variant="secondary" size={size} icon="refresh" onClick={() => restorePurchase()}>{t('license.restore')}</Button>
      </div>
      {hint && billing !== 'ready' && <p className="license-hint" role="alert">{t('license.installFromPlay')}</p>}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Where the remote should land once `card` is gone: the controls after it on the screen first, then those before (nearest first). */
function focusCandidates(card: Element | null): HTMLElement[] {
  if (!card) return [];
  const all = [...(card.closest('#main') ?? document).querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !card.contains(el) && !el.closest('[hidden], [inert], [aria-hidden="true"]'));
  const after = all.filter((el) => card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const before = all.filter((el) => card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING).reverse();
  return [...after, ...before];
}

/** Home notice: closed test days, or the free trial with the price. Dismissible for this session. Never shown once purchased. */
export function LicenseCard() {
  const t = useT();
  const view = useLicenseView();
  const [hidden, setHidden] = useState(cardDismissed);
  if (hidden || view.kind === 'none' || view.kind === 'checking' || isLocked(view)) return null;
  const dismiss = (button: HTMLElement) => {
    // With the remote, focus moves on to the next control (the card and its close button disappear).
    const candidates = remoteLikely() ? focusCandidates(button.closest('.license-card')) : [];
    dismissCard();
    setHidden(true);
    if (!candidates.length) return;
    window.requestAnimationFrame(() => {
      // The first one that can take focus (one not laid out cannot).
      const next = candidates.find((el) => { if (!el.isConnected) return false; el.focus({ preventScroll: true }); return document.activeElement === el; });
      const main = document.getElementById('main');
      if (next && main) reveal(main, next);
    });
  };
  const close = <IconButton icon="close" size="sm" label={t('license.dismiss')} className="license-card__close" onClick={(e) => dismiss(e.currentTarget)} />;
  if (view.kind === 'closed' && !view.ended) {
    // Closed test: one discreet line, the full wording stays in Settings → Sobre.
    return (
      <section className="license-card license-card--compact" role="status" aria-label={t('license.section')} data-nav-section>
        <p className="license-card__title">
          {t('license.closedShort')}<span className="license-card__sep" aria-hidden="true"> · </span>
          <span className="nx-muted">{t('license.closedLeft', { count: view.daysLeft })}</span>
        </p>
        {close}
      </section>
    );
  }
  let icon: IconName = 'sparkle';
  let title: string;
  let body: string | undefined;
  let note: string | undefined;
  let actions = null;
  if (view.kind === 'closed') {
    icon = 'info';
    title = t('license.closedTitle', { days: view.periodDays });
    body = view.ended ? t('license.closedEnded') : t('license.closedLeft', { count: view.daysLeft });
  } else if (view.kind === 'trial') {
    title = t('license.trialTitle', { count: view.daysLeft });
    body = t('license.trialBody', { price: view.price });
    note = billingNote(t, view.billing, view.pending);
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else {
    icon = 'lockOpen';
    title = t('license.expiredTitle');
    body = [t('license.expiredBody', { price: view.price }), t('license.debugNoLock')].join(' ');
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  }
  return (
    <section className={`license-card license-card--${view.kind}`} role="status" aria-label={t('license.section')} data-nav-section>
      <span className="license-card__icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
      <div className="license-card__text">
        <p className="license-card__title">{title}</p>
        {body && <p className="license-card__body">{body}</p>}
        {note && <p className="license-card__note">{note}</p>}
      </div>
      {actions && <div className="license-card__actions">{actions}</div>}
      {close}
    </section>
  );
}

/**
 * Full-screen paywall once the production trial is over (never in debug builds or the closed channel): the price as a
 * one-time payment, Comprar and Restaurar compra, what stays available, and the ways to Settings and About.
 */
export function Paywall() {
  const t = useT();
  const navigate = useNavigate();
  const view = useLicenseView();
  const root = useRef<HTMLDivElement>(null);
  useFocusMemory(root);
  if (view.kind !== 'expired') return null;
  const note = billingNote(t, view.billing, view.pending);
  const canRestore = billingBridge();
  return (
    <div ref={root} className="screen paywall" role="region" aria-labelledby="paywall-title">
      <div className="paywall__panel">
        <div className="paywall__main">
          <span className="paywall__brand" aria-hidden="true"><Monogram size={40} /><Wordmark size={16} /></span>
          <h1 id="paywall-title" className="paywall__title">{t('license.expiredTitle')}</h1>
          <p className="paywall__body">{t('license.expiredBody', { price: view.price })}</p>
          <p className="paywall__price"><span className="paywall__amount">{view.price}</span><span className="paywall__caption">{t('license.priceCaption')}</span></p>
          {note && <p className="paywall__note" role="status">{note}</p>}
          <PurchaseActions price={view.price} billing={view.billing} primary size="lg" />
          <p className="paywall__fine">{t('license.viaPlay')}</p>
        </div>
        <div className="paywall__side">
          <h2 id="paywall-keeps" className="paywall__heading">{t('license.keepsTitle')}</h2>
          <ul className="paywall__keeps" aria-labelledby="paywall-keeps">
            <li><Icon name="check" size={16} />{t('license.keepsData')}</li>
            <li><Icon name="check" size={16} />{t('license.keepsSettings')}</li>
            {canRestore && <li><Icon name="check" size={16} />{t('license.keepsRestore')}</li>}
          </ul>
          <div className="set-group paywall__links">
            <SettingsRow icon="settings" label={t('nav.settings')} onClick={() => navigate('/settings')} />
            <SettingsRow icon="info" label={t('about.title')} onClick={() => navigate('/settings/about')} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Route outlet that shows the paywall instead of the screen while locked (Settings and About stay open). */
export function LicenseGate() {
  const { pathname } = useLocation();
  const view = useLicenseView();
  const blocked = isLocked(view) && !allowedWhileLocked(pathname);
  // When the check or the paywall gives way to the screen (trial confirmed, purchase), the remote lands on the screen's
  // primary control, as after a route change (nothing else moves: the shell decides what is locked).
  const last = useRef({ blocked, pathname });
  useEffect(() => {
    // Only a change of the licence on the same screen (a new route is handled by the shell itself).
    const unblocked = last.current.blocked && !blocked && last.current.pathname === pathname;
    last.current = { blocked, pathname };
    if (!unblocked) return;
    const ids = [60, 600, 1500].map((ms) => window.setTimeout(() => remoteRouteChanged(window.location.hash || pathname, false), ms));
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [blocked, pathname]);
  if (!blocked) return <Outlet />;
  return view.kind === 'checking' ? <LicenseChecking /> : <Paywall />;
}

/** Fresh install: a short wait while the shell confirms the trial start with the server. */
export function LicenseChecking() {
  const t = useT();
  return (
    <div className="screen paywall paywall--checking" role="region" aria-labelledby="license-checking-title" aria-busy="true">
      <div className="paywall__panel paywall__panel--compact">
        <span className="paywall__brand" aria-hidden="true"><Monogram size={40} /><Wordmark size={16} /></span>
        <h1 id="license-checking-title" className="paywall__title">{t('license.checking')}</h1>
        <p className="paywall__body" role="status">{t('license.checkingBody')}</p>
        <span className="progress-line paywall__progress" aria-hidden="true"><span /></span>
      </div>
    </div>
  );
}

/** Settings → Sobre: the licence state as a row (what it is, days left), its details, and the purchase actions in production. */
export function LicenseAboutSection() {
  const t = useT();
  useLicenseView(); // re-render on changes
  const info = licenseStore.get();
  const view = licenseView(info);
  let icon: IconName = 'info';
  let label: string;
  let value: string | undefined;
  let description: string | undefined;
  let extra: string | undefined;
  let note: string | undefined;
  let actions = null;
  if (!info) { label = t('license.stateNone'); description = t('license.none'); }
  else if (info.status === 'purchased') { icon = 'check'; label = t('license.statePurchased'); description = t('license.purchased'); }
  else if (view.kind === 'closed') {
    label = t('license.closedShort');
    value = view.ended ? undefined : t('license.closedLeft', { count: view.daysLeft });
    description = view.ended ? t('license.closedEnded') : t('license.closedTitle', { days: view.periodDays });
  } else if (view.kind === 'trial') {
    icon = 'sparkle';
    label = t('license.stateTrial');
    value = t('license.closedLeft', { count: view.daysLeft });
    description = t('license.trialBody', { price: view.price });
    note = billingNote(t, view.billing, view.pending);
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else if (view.kind === 'expired') {
    icon = 'lock';
    label = t('license.stateExpired');
    description = t('license.expiredBody', { price: view.price });
    extra = view.locked ? undefined : t('license.debugNoLock');
    note = billingNote(t, view.billing, view.pending);
    actions = <PurchaseActions price={view.price} billing={view.billing} />;
  } else if (view.kind === 'checking') { label = t('license.checking'); description = t('license.checkingBody'); }
  else { label = t('license.stateNone'); description = t('license.none'); }
  return (
    <SettingsSection title={t('license.section')} id="about-license" className="license-about">
      <SettingsRow icon={icon} label={label} value={value} description={description} tone={info?.status === 'purchased' || view.kind === 'trial' ? 'accent' : 'default'} className="license-about__status" />
      {(extra || note || actions) && (
        <div className="set-pad license-about__more">
          {extra && <p className="license-about__line">{extra}</p>}
          {note && <Notice tone="info" role="status">{note}</Notice>}
          {actions}
        </div>
      )}
    </SettingsSection>
  );
}
