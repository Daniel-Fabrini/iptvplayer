import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CATEGORY_ORDER, type CanonicalCategory } from '@nexus/core';
import { AppBar, Badge, Button, CheckField, IconButton, SearchField, Sheet, TextField } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { useT } from '../i18n';
import { ParentalPinForm } from '../layout/ParentalPin';
import {
  MAIN_PROFILE_ID, resetLockedChannels, saveProfile, setChannelLocked, useParental, type ViewerProfile,
} from '../state/parentalPin';
import { removeProfile, switchToProfile } from '../state/profileSession';

/** Parental settings unlock lasts while this module is loaded (until the app restarts or a child profile becomes active). */
let settingsUnlocked = false;

type SheetState =
  | { kind: 'pin'; step: 'verify' | 'new' }
  | { kind: 'switch'; profile: ViewerProfile }
  | { kind: 'edit'; profile: ViewerProfile }
  | null;

export function ParentalSettings() {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const channels = useChannels();
  const [unlocked, setUnlocked] = useState(settingsUnlocked);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  // "Add profile" from the profile panel (`?add=1`): once the page is open for an adult, the new child profile sheet
  // (or, without a PIN yet, creating the PIN first: child profiles need one).
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1';
  const open = par.profile.kind === 'adult' && (par.pin === 'none' || (par.pin === 'set' && unlocked));
  useEffect(() => {
    if (!adding || !open || sheet) return;
    setParams({}, { replace: true });
    setSheet(par.pin === 'set' ? { kind: 'edit', profile: { id: '', name: '', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] } } : { kind: 'pin', step: 'new' });
  }, [adding, open, sheet, par.pin, setParams]);
  const profileName = (p: ViewerProfile) => (p.id === MAIN_PROFILE_ID && !p.name ? t('parental.mainProfile') : p.name || t('parental.childNameDefault'));

  const header = (
    <div className="sticky-top">
      <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title2">{t('parental.title')}</h1>} />
    </div>
  );

  // Protected: with a PIN, the page needs it. From a child profile, the PIN switches back to an adult
  // profile first (through the attempt limiter), so a child can never edit its own rules.
  const adultProfile = par.profiles.find((p) => p.kind === 'adult');
  if (par.profile.kind !== 'adult' && adultProfile && par.pin === 'set') {
    return (
      <div className="screen screen--settings">
        {header}
        <section className="settings-section">
          <p className="inline-note">{t('parental.childActiveNote')}</p>
          <SwitchWithPin profile={adultProfile} onDone={() => { settingsUnlocked = true; setUnlocked(true); }} />
        </section>
      </div>
    );
  }
  if ((par.pin === 'set' && !unlocked) || par.pin === 'unreadable') {
    return (
      <div className="screen screen--settings">
        {header}
        <section className="settings-section">
          <ParentalPinForm prompt={t('parental.enterToOpen')} submitLabel={t('parental.open')} onVerified={() => { settingsUnlocked = true; setUnlocked(true); }} />
        </section>
      </div>
    );
  }

  const lockedChannels = (channels.data ?? []).filter((c) => par.locked.has(c.key));

  return (
    <div className="screen screen--settings">
      {header}
      {par.profilesUnreadable && <p className="source-alert" role="alert">{t('parental.unreadableProfiles')}</p>}
      {notice && <p className="inline-note" role="status">{notice}</p>}
      {error && <p className="source-alert" role="alert">{error}</p>}

      <section className="settings-section" aria-labelledby="pp-pin">
        <h2 id="pp-pin" className="nx-overline">{t('parental.pin')}</h2>
        <p className="nx-body nx-muted">{par.pin === 'set' ? t('parental.pinSetLine') : t('parental.pinNoneLine')}</p>
        <div><Button variant="secondary" onClick={() => setSheet({ kind: 'pin', step: par.pin === 'set' ? 'verify' : 'new' })}>{par.pin === 'set' ? t('parental.changePin') : t('parental.createPin')}</Button></div>
      </section>

      <section className="settings-section" aria-labelledby="pp-profiles">
        <h2 id="pp-profiles" className="nx-overline">{t('parental.profiles')}</h2>
        <div className="settings-options">
          {par.profiles.map((p) => {
            const active = p.id === par.profile.id;
            const count = p.blockedGroups.length + p.blockedCategories.length + p.blockedChannels.length;
            return (
              <div key={p.id} className={`settings-option profile-row${active ? ' is-selected' : ''}`}>
                {/* The whole row is the "use this profile" control: full width, so the remote reaches it going
                    Down from "Alterar PIN" (a small button at the far right was skipped for "Adicionar perfil infantil"). */}
                <button type="button" className="profile-row__main" aria-current={active || undefined} data-profile-id={p.id}
                  onClick={active ? undefined : async () => {
                    setError('');
                    const r = await switchToProfile(p.id);
                    if (r.ok) setNotice(t('parental.switched', { name: profileName(p) }));
                    else if (r.reason === 'pin-required') setSheet({ kind: 'switch', profile: p });
                  }}>
                  <span className="settings-link__text">
                    <strong>{profileName(p)}</strong>
                    <span className="nx-caption nx-muted">{p.kind === 'adult' ? t('parental.kindAdult') : `${t('parental.kindChild')} · ${t('parental.blockedSummary', { count })}`}</span>
                  </span>
                  {active ? <Badge tone="gold">{t('parental.active')}</Badge> : <span className="profile-row__use">{t('parental.useProfile')}</span>}
                </button>
                {p.kind === 'child' && <IconButton icon="settings" label={t('parental.editProfile', { name: profileName(p) })} onClick={() => setSheet({ kind: 'edit', profile: p })} />}
              </div>
            );
          })}
        </div>
        {par.pin === 'set'
          ? <div><Button variant="secondary" icon="plus" onClick={() => setSheet({ kind: 'edit', profile: { id: '', name: '', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] } })}>{t('parental.addChild')}</Button></div>
          : <p className="nx-caption nx-muted">{t('parental.needPinFirst')}</p>}
      </section>

      <section className="settings-section" aria-labelledby="pp-locked">
        <h2 id="pp-locked" className="nx-overline">{t('parental.lockedChannels')}</h2>
        {par.locksUnreadable && (
          <div className="source-alert" role="alert">
            <p>{t('parental.locksUnreadable')}</p>
            <Button variant="secondary" onClick={() => resetLockedChannels()}>{t('parental.locksReset')}</Button>
          </div>
        )}
        {lockedChannels.length === 0 ? <p className="nx-caption nx-muted">{t('parental.noLockedChannels')}</p> : (
          <div className="settings-options">
            {lockedChannels.map((c) => (
              <div key={c.key} className="settings-option">
                <span>{c.name}</span>
                <IconButton icon="close" label={t('parental.unlockChannel', { name: c.name })} onClick={() => setChannelLocked(c.key, false)} />
              </div>
            ))}
          </div>
        )}
      </section>

      <Sheet open={sheet?.kind === 'pin'} title={t('parental.changePin')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        {sheet?.kind === 'pin' && (
          <ParentalPinForm key={sheet.step} replace={sheet.step === 'new' && par.pin === 'set'} prompt={t('pin.enterCurrent')} submitLabel={t('pin.continue')}
            onVerified={(created) => {
              if (sheet.step === 'verify') { setSheet({ kind: 'pin', step: 'new' }); return; }
              // Whoever just created / changed the PIN knows it: don't lock them out of this page with it.
              settingsUnlocked = true; setUnlocked(true);
              setSheet(null); setNotice(created && par.pin !== 'set' ? t('parental.pinCreated') : t('parental.pinChanged'));
            }} />
        )}
      </Sheet>

      <Sheet open={sheet?.kind === 'switch'} title={t('parental.useProfile')} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        {sheet?.kind === 'switch' && <SwitchWithPin profile={sheet.profile} onDone={() => { setSheet(null); setNotice(t('parental.switched', { name: profileName(sheet.profile) })); }} />}
      </Sheet>

      <Sheet open={sheet?.kind === 'edit'} title={sheet?.kind === 'edit' ? (sheet.profile.id ? t('parental.editProfile', { name: profileName(sheet.profile) }) : t('parental.addChild')) : ''} closeLabel={t('common.close')} onClose={() => setSheet(null)}>
        {sheet?.kind === 'edit' && (
          <ProfileEditor profile={sheet.profile} groups={[...new Set((channels.data ?? []).map((c) => c.group))].sort((a, b) => a.localeCompare(b))}
            onSave={(p) => { try { saveProfile(p.id ? p : { ...p, id: undefined }); setSheet(null); setError(''); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }}
            onCancel={() => setSheet(null)}
            onDelete={sheet.profile.id ? () => { try { removeProfile(sheet.profile.id); setSheet(null); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } } : undefined} />
        )}
      </Sheet>
    </div>
  );
}

function SwitchWithPin({ profile, onDone }: { profile: ViewerProfile; onDone: () => void }) {
  const t = useT();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  return (
    <form className="settings stack-sm" onSubmit={async (e) => {
      e.preventDefault();
      const r = await switchToProfile(profile.id, pin);
      if (r.ok) { onDone(); return; }
      setPin('');
      setError(r.reason === 'throttled' ? t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }) : r.reason === 'unreadable' ? t('pin.cannotRead') : t('pin.wrong'));
    }}>
      <p className="inline-note">{t('parental.switchNeedsPin')}</p>
      <TextField label={t('pin.label')} type="password" inputMode="numeric" maxLength={6} autoComplete="current-password" value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus />
      {error && <p className="source-alert" role="alert">{error}</p>}
      <Button type="submit" block disabled={pin.length !== 6}>{t('pin.continue')}</Button>
    </form>
  );
}

function ProfileEditor({ profile, groups, onSave, onDelete, onCancel }: { profile: ViewerProfile; groups: string[]; onSave: (p: ViewerProfile) => void; onDelete?: () => void; onCancel: () => void }) {
  const t = useT();
  const [name, setName] = useState(profile.name || t('parental.childNameDefault'));
  const [cats, setCats] = useState<Set<CanonicalCategory>>(new Set(profile.blockedCategories));
  const [blockedGroups, setBlockedGroups] = useState<Set<string>>(new Set(profile.blockedGroups));
  const [q, setQ] = useState('');
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return (n ? groups.filter((g) => g.toLowerCase().includes(n)) : groups).slice(0, 300); }, [groups, q]);
  const toggle = <T,>(set: Set<T>, v: T, on: boolean) => { const next = new Set(set); if (on) next.add(v); else next.delete(v); return next; };
  const saveRef = useRef<HTMLButtonElement>(null);
  const lastItem = useRef<HTMLElement | null>(null);
  // Remote: with dozens of categories / groups, Right from any item jumps straight to the (sticky) Save
  // button, and Left from the footer goes back to the item the viewer left. Claimed with preventDefault
  // so the global D-pad controller stands back.
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    const el = e.target as HTMLElement;
    if (e.key === 'ArrowRight' && el instanceof HTMLInputElement && el.type === 'checkbox') {
      e.preventDefault(); lastItem.current = el; saveRef.current?.focus();
    } else if (e.key === 'ArrowLeft' && el === saveRef.current && lastItem.current?.isConnected) {
      e.preventDefault(); lastItem.current.focus();
    }
  };
  return (
    <form className="settings stack-sm profile-editor" onKeyDown={onKeyDown} onSubmit={(e) => { e.preventDefault(); onSave({ ...profile, name, kind: 'child', blockedCategories: [...cats], blockedGroups: [...blockedGroups] }); }}>
      <TextField label={t('parental.childName')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <p className="inline-note">{t('parental.childRules')}</p>
      <fieldset className="settings-fieldset">
        <legend className="nx-overline">{t('parental.blockedCategories')}</legend>
        {CATEGORY_ORDER.map((c) => (
          <CheckField key={c} checked={cats.has(c)} onChange={(on) => setCats(toggle(cats, c, on))}>{t(`category.${c}`)}</CheckField>
        ))}
      </fieldset>
      <fieldset className="settings-fieldset">
        <legend className="nx-overline">{t('parental.blockedGroups')}</legend>
        {groups.length === 0 ? <p className="nx-caption nx-muted">{t('parental.noGroups')}</p> : (
          <>
            <SearchField placeholder={t('parental.groupsSearch')} aria-label={t('parental.groupsSearch')} value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} />
            {shown.map((g) => <CheckField key={g} checked={blockedGroups.has(g)} onChange={(on) => setBlockedGroups(toggle(blockedGroups, g, on))}>{g}</CheckField>)}
          </>
        )}
      </fieldset>
      {onDelete && <Button type="button" variant="ghost" block onClick={onDelete}>{t('parental.deleteProfile')}</Button>}
      {/* Always visible at the bottom of the sheet, however long the lists above are. */}
      <div className="profile-editor__actions">
        <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button ref={saveRef} type="submit">{t('common.save')}</Button>
      </div>
    </form>
  );
}
