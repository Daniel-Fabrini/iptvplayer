import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Badge, Button, Icon, TextField } from '@nexus/ui';
import { useT } from '../i18n';
import { MAIN_PROFILE_ID, useParental, type ViewerProfile } from '../state/parentalPin';
import { canUseIncognito, setIncognito, useIncognito } from '../state/incognito';
import { switchToProfile } from '../state/profileSession';
import './profilePanel.css';

export const profileName = (p: ViewerProfile, t: ReturnType<typeof useT>) =>
  (p.id === MAIN_PROFILE_ID && !p.name ? t('parental.mainProfile') : p.name || t('parental.childNameDefault'));

/**
 * The profile menu (Module 7): a floating panel anchored next to the header avatar (TV and phone). It shows the
 * active profile (avatar, name, "Active"), the other profiles (switching follows the parental rules exactly:
 * into a child profile freely, out of a child profile only with the PIN, through `switchProfile`), "Add profile"
 * and "Manage profiles" (the Parental settings flow, PIN-protected as before), Settings, and Incognito mode
 * (session only; never available in a child profile). A modal <dialog>: focus stays inside (Up / Down move
 * through the items), Back / Escape close it and focus returns to the avatar.
 */
export function ProfilePanel({ open, onClose, anchor }: { open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null> }) {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const incognito = useIncognito();
  const ref = useRef<HTMLDialogElement>(null);
  const [pinFor, setPinFor] = useState<ViewerProfile | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});

  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const r = anchor.current?.getBoundingClientRect();
      if (r) setPlace({ top: Math.round(r.bottom + 8), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
      setPinFor(null); setPin(''); setError('');
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close(); else d.removeAttribute('open');
      const a = document.activeElement;
      if (anchor.current?.isConnected && (!a || a === document.body || d.contains(a))) anchor.current.focus({ preventScroll: true });
    }
  }, [open, anchor]);

  // Focus: the first other profile (else the first action) on opening; the PIN field on the PIN step.
  useEffect(() => {
    if (!open) return;
    const d = ref.current;
    const target = pinFor ? d?.querySelector<HTMLElement>('input') : d?.querySelector<HTMLElement>('[data-pp-first]');
    target?.focus({ preventScroll: true });
  }, [open, pinFor]);

  const others = par.profiles.filter((p) => p.id !== par.profile.id);
  const leavingChild = par.profile.kind !== 'adult';
  const canIncognito = canUseIncognito();
  const go = (to: string) => { onClose(); navigate(to); };

  const choose = async (p: ViewerProfile) => {
    setError('');
    const r = await switchToProfile(p.id);
    if (r.ok) { onClose(); return; }
    if (r.reason === 'pin-required') { setPinFor(p); setPin(''); return; }
    setError(r.reason === 'unreadable' ? t('pin.cannotRead') : t('parental.unreadableProfiles'));
  };
  const submitPin = async () => {
    if (!pinFor || busy) return;
    setBusy(true);
    try {
      const r = await switchToProfile(pinFor.id, pin);
      if (r.ok) { onClose(); return; }
      setPin('');
      setError(r.reason === 'throttled' ? t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }) : r.reason === 'unreadable' ? t('pin.cannotRead') : t('pin.wrong'));
    } finally { setBusy(false); }
  };
  const backToList = () => {
    const id = pinFor?.id;
    setPinFor(null); setPin(''); setError('');
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-pp-profile="${id}"]`)?.focus({ preventScroll: true }));
  };

  const name = profileName(par.profile, t);
  let first = true;
  const firstMark = () => { const f = first; first = false; return f ? { 'data-pp-first': '' } : {}; };

  return (
    <dialog ref={ref} className="profile-panel" aria-label={t('profilePanel.title')} style={place}
      onCancel={(e) => { e.preventDefault(); if (pinFor) backToList(); else onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className="profile-panel__inner">
          <div className="profile-panel__current">
            <span className="profile-panel__avatar">
              <Avatar name={name} size={52} ring />
              {incognito && <span className="profile-panel__mark" aria-hidden="true"><Icon name="incognito" size={14} /></span>}
            </span>
            <span className="profile-panel__who">
              <strong className="profile-panel__name">{name}</strong>
              <span className="profile-panel__kind">{par.profile.kind === 'adult' ? t('parental.kindAdult') : t('parental.kindChild')}</span>
            </span>
            <Badge tone="gold">{t('parental.active')}</Badge>
          </div>
          {incognito && <p className="profile-panel__status" role="status"><Icon name="incognito" size={16} />{t('incognito.on')}</p>}
          {error && <p className="source-alert profile-panel__error" role="alert">{error}</p>}

          {pinFor ? (
            <form className="profile-panel__pin" onSubmit={(e) => { e.preventDefault(); void submitPin(); }}>
              <p className="profile-panel__prompt"><Icon name="lock" size={16} />{t('profilePanel.pinPrompt', { name: profileName(pinFor, t) })}</p>
              <TextField label={t('pin.label')} type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="current-password"
                value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
              <div className="profile-panel__actions">
                <Button type="button" variant="secondary" onClick={backToList}>{t('common.cancel')}</Button>
                <Button type="submit" disabled={busy || pin.length !== 6}>{busy ? t('pin.wait') : t('pin.continue')}</Button>
              </div>
            </form>
          ) : (
            <>
              {others.length > 0 && (
                <div className="profile-panel__group" role="group" aria-label={t('profilePanel.others')}>
                  <p className="profile-panel__label">{t('profilePanel.others')}</p>
                  {others.map((p) => {
                    const needsPin = leavingChild && p.kind === 'adult';
                    return (
                      <button key={p.id} type="button" className="profile-panel__item profile-panel__profile" data-pp-profile={p.id} {...firstMark()}
                        aria-label={`${t('profilePanel.switchTo', { name: profileName(p, t) })}${needsPin ? `, ${t('profilePanel.pinNeeded')}` : ''}`}
                        onClick={() => void choose(p)}>
                        <Avatar name={profileName(p, t)} size={34} />
                        <span className="profile-panel__text">
                          <span className="profile-panel__item-title">{profileName(p, t)}</span>
                          <span className="profile-panel__item-sub">{p.kind === 'adult' ? t('parental.kindAdult') : t('parental.kindChild')}</span>
                        </span>
                        {needsPin && <span className="profile-panel__pin-tag"><Icon name="lock" size={14} />{t('profilePanel.pinNeeded')}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="profile-panel__group">
                <button type="button" className="profile-panel__item" {...firstMark()} onClick={() => go('/settings/parental?add=1')}>
                  <span className="profile-panel__icon"><Icon name="plus" size={20} /></span>
                  <span className="profile-panel__item-title">{t('profilePanel.add')}</span>
                </button>
                <button type="button" className="profile-panel__item" onClick={() => go('/settings/parental')}>
                  <span className="profile-panel__icon"><Icon name="users" size={20} /></span>
                  <span className="profile-panel__item-title">{t('profilePanel.manage')}</span>
                </button>
                <button type="button" className="profile-panel__item" onClick={() => go('/settings')}>
                  <span className="profile-panel__icon"><Icon name="settings" size={20} /></span>
                  <span className="profile-panel__item-title">{t('nav.settings')}</span>
                </button>
              </div>
              <div className="profile-panel__group">
                <button type="button" role="switch" aria-checked={incognito} disabled={!canIncognito}
                  className={`profile-panel__item profile-panel__incognito${incognito ? ' is-on' : ''}`} onClick={() => setIncognito(!incognito)}>
                  <span className="profile-panel__icon"><Icon name="incognito" size={20} /></span>
                  <span className="profile-panel__text">
                    <span className="profile-panel__item-title">{t('incognito.title')}</span>
                    <span className="profile-panel__item-sub">{canIncognito ? t('incognito.hint') : t('incognito.childOff')}</span>
                  </span>
                  <span className={`nx-switch profile-panel__switch${incognito ? ' is-on' : ''}`} aria-hidden="true"><span className="nx-switch__thumb" /></span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
