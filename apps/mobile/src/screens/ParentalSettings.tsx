import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CATEGORY_ORDER, type CanonicalCategory } from '@nexus/core';
import { Avatar, Badge, Button, CheckField, IconButton, SearchField, Sheet } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { useT } from '../i18n';
import { ParentalPinForm } from '../layout/ParentalPin';
import { remoteLikely } from '../layout/remoteNavigation';
import {
  MAIN_PROFILE_ID, resetLockedChannels, saveProfile, setChannelLocked, useParental, type ViewerProfile,
} from '../state/parentalPin';
import { removeProfile, switchToProfile } from '../state/profileSession';
import { FormField, InlineConfirm, Notice, SettingsPage, SettingsRow, SettingsSection } from './settings/SettingsKit';
import { PinEntry } from './settings/PinPad';

/** Parental settings unlock lasts while this module is loaded (until the app restarts or a child profile becomes active). */
let settingsUnlocked = false;

type SheetState =
  | { kind: 'pin'; step: 'verify' | 'new' }
  | { kind: 'switch'; profile: ViewerProfile }
  | { kind: 'edit'; profile: ViewerProfile }
  | null;

/**
 * Settings → Parental controls & profiles (Module 9 look; the rules are those of state/parentalPin.ts, unchanged):
 * with a PIN the page asks for it first (TV: numeric pad); from a child profile the PIN switches back to an adult
 * profile first, so a child never edits its own rules. Changing the PIN asks for the current one. Profiles, the
 * child-profile editor (blocked categories / provider groups) and the channels locked from Live TV.
 */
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
  // A message from before a child profile became active (e.g. "Using profile Kids") must not greet the adult who
  // unlocks the page again with the PIN.
  useEffect(() => { if (par.profile.kind !== 'adult') { setNotice(''); setError(''); } }, [par.profile.kind]);
  // Remote: when the page opens (right PIN) or re-renders behind a closed sheet and focus was left nowhere, the first
  // row takes it (the PIN form that had focus is gone). Focus only: what the page allows is unchanged.
  useEffect(() => {
    if (!open || sheet || !remoteLikely()) return;
    const id = window.setTimeout(() => {
      const a = document.activeElement;
      if (!a || a === document.body) document.querySelector<HTMLElement>('.parental-page .set-body .set-row')?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, sheet, notice]);
  const page = (body: ReactNode) => (
    <SettingsPage title={t('parental.title')} onBack={() => navigate(-1)} className="parental-page">{body}</SettingsPage>
  );

  // Protected: with a PIN, the page needs it. From a child profile, the PIN switches back to an adult
  // profile first (through the attempt limiter), so a child can never edit its own rules.
  const adultProfile = par.profiles.find((p) => p.kind === 'adult');
  if (par.profile.kind !== 'adult' && adultProfile && par.pin === 'set') {
    return page(
      <div className="set-group set-pin-page">
        <Notice tone="info">{t('parental.childActiveNote')}</Notice>
        <SwitchWithPin profile={adultProfile} onDone={() => { settingsUnlocked = true; setUnlocked(true); }} />
      </div>,
    );
  }
  if ((par.pin === 'set' && !unlocked) || par.pin === 'unreadable') {
    return page(
      <div className="set-group set-pin-page">
        <ParentalPinForm pad prompt={t('parental.enterToOpen')} submitLabel={t('parental.open')} onVerified={() => { settingsUnlocked = true; setUnlocked(true); }} />
      </div>,
    );
  }

  const lockedChannels = (channels.data ?? []).filter((c) => par.locked.has(c.key));
  const newChild = (): ViewerProfile => ({ id: '', name: '', kind: 'child', blockedGroups: [], blockedCategories: [], blockedChannels: [] });

  return page(<>
    {par.profilesUnreadable && <Notice tone="error" role="alert">{t('parental.unreadableProfiles')}</Notice>}
    {notice && <Notice tone="ok" role="status">{notice}</Notice>}
    {error && <Notice tone="error" role="alert">{error}</Notice>}

    <SettingsSection title={t('parental.pin')} id="pp-pin">
      <SettingsRow icon="lock" label={par.pin === 'set' ? t('parental.changePin') : t('parental.createPin')} ariaLabel={par.pin === 'set' ? t('parental.changePin') : t('parental.createPin')}
        description={par.pin === 'set' ? t('parental.pinSetLine') : t('parental.pinNoneLine')} value={par.pin === 'set' ? t('settingsHub.pinOn') : t('settingsHub.pinOff')}
        tone={par.pin === 'set' ? 'accent' : 'default'}
        onClick={() => setSheet({ kind: 'pin', step: par.pin === 'set' ? 'verify' : 'new' })} />
    </SettingsSection>

    <SettingsSection title={t('parental.profiles')} id="pp-profiles" description={t('parentalUi.profilesHint')}>
      {par.profiles.map((p) => {
        const active = p.id === par.profile.id;
        const count = p.blockedGroups.length + p.blockedCategories.length + p.blockedChannels.length;
        return (
          <div key={p.id} className={`set-item profile-row${active ? ' is-selected' : ''}`}>
            {/* The whole row is the "use this profile" control: full width, so the remote reaches it going
                Down from "Alterar PIN" (a small button at the far right was skipped for "Adicionar perfil infantil"). */}
            <button type="button" className="set-row profile-row__main" aria-current={active || undefined} data-profile-id={p.id}
              onClick={active ? undefined : async () => {
                setError('');
                const r = await switchToProfile(p.id);
                // A child profile cannot see this page (it would turn into the PIN gate at once, and the PIN there
                // switches back to the adult profile — device test: "the switch does not work"): go to Home in it.
                if (r.ok && p.kind === 'child') { navigate('/home'); return; }
                if (r.ok) setNotice(t('parental.switched', { name: profileName(p) }));
                else if (r.reason === 'pin-required') setSheet({ kind: 'switch', profile: p });
              }}>
              <Avatar name={profileName(p)} size={40} ring={active} />
              <span className="set-row__text">
                <span className="set-row__label">{profileName(p)}</span>
                <span className="set-row__desc">{p.kind === 'adult' ? t('parental.kindAdult') : `${t('parental.kindChild')} · ${t('parental.blockedSummary', { count })}`}</span>
              </span>
              {active ? <Badge tone="gold">{t('parental.active')}</Badge> : <span className="profile-row__use">{t('parental.useProfile')}</span>}
            </button>
            {p.kind === 'child' && (
              <span className="set-item__actions">
                <IconButton icon="edit" data-profile-edit="" label={t('parental.editProfile', { name: profileName(p) })} onClick={() => setSheet({ kind: 'edit', profile: p })} />
              </span>
            )}
          </div>
        );
      })}
      {par.pin === 'set'
        ? <SettingsRow icon="plus" label={t('parental.addChild')} ariaLabel={t('parental.addChild')} description={t('parentalUi.addChildHint')} onClick={() => setSheet({ kind: 'edit', profile: newChild() })} />
        : <SettingsRow icon="plus" label={t('parental.addChild')} description={t('parental.needPinFirst')} className="is-disabled" />}
    </SettingsSection>

    <SettingsSection title={t('parental.lockedChannels')} id="pp-locked" description={t('parentalUi.lockedHint')}>
      {par.locksUnreadable && (
        <div className="set-pad">
          <Notice tone="error" role="alert" action={<Button variant="secondary" onClick={() => resetLockedChannels()}>{t('parental.locksReset')}</Button>}>
            <p>{t('parental.locksUnreadable')}</p>
          </Notice>
        </div>
      )}
      {lockedChannels.length === 0 ? <p className="set-pad set-section__desc">{t('parental.noLockedChannels')}</p> : lockedChannels.map((c) => (
        <div key={c.key} className="set-item">
          <SettingsRow icon="lock" label={c.name} />
          <span className="set-item__actions">
            <IconButton icon="close" label={t('parental.unlockChannel', { name: c.name })} onClick={() => setChannelLocked(c.key, false)} />
          </span>
        </div>
      ))}
    </SettingsSection>

    <Sheet open={sheet?.kind === 'pin'} title={t('parental.changePin')} closeLabel={t('common.close')} onClose={() => setSheet(null)} className="set-sheet">
      {sheet?.kind === 'pin' && (
        <ParentalPinForm pad key={sheet.step} replace={sheet.step === 'new' && par.pin === 'set'} prompt={t('pin.enterCurrent')} submitLabel={t('pin.continue')}
          onVerified={(created) => {
            if (sheet.step === 'verify') { setSheet({ kind: 'pin', step: 'new' }); return; }
            // Whoever just created / changed the PIN knows it: don't lock them out of this page with it.
            settingsUnlocked = true; setUnlocked(true);
            setSheet(null); setNotice(created && par.pin !== 'set' ? t('parental.pinCreated') : t('parental.pinChanged'));
          }} />
      )}
    </Sheet>

    <Sheet open={sheet?.kind === 'switch'} title={t('parental.useProfile')} closeLabel={t('common.close')} onClose={() => setSheet(null)} className="set-sheet">
      {sheet?.kind === 'switch' && <SwitchWithPin profile={sheet.profile} onDone={() => { setSheet(null); setNotice(t('parental.switched', { name: profileName(sheet.profile) })); }} />}
    </Sheet>

    <Sheet open={sheet?.kind === 'edit'} title={sheet?.kind === 'edit' ? (sheet.profile.id ? t('parental.editProfile', { name: profileName(sheet.profile) }) : t('parental.addChild')) : ''} closeLabel={t('common.close')} onClose={() => setSheet(null)}
      className="set-sheet profile-editor-sheet">
      {sheet?.kind === 'edit' && (
        <ProfileEditor profile={sheet.profile} groups={[...new Set((channels.data ?? []).map((c) => c.group))].sort((a, b) => a.localeCompare(b))}
          onSave={(p) => { try { saveProfile(p.id ? p : { ...p, id: undefined }); setSheet(null); setError(''); setNotice(t('parentalUi.saved', { name: profileName(p) })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }}
          onCancel={() => setSheet(null)}
          onDelete={sheet.profile.id ? () => { try { removeProfile(sheet.profile.id); setSheet(null); setNotice(t('parentalUi.deleted', { name: profileName(sheet.profile) })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } } : undefined} />
      )}
    </Sheet>
  </>);
}

function SwitchWithPin({ profile, onDone }: { profile: ViewerProfile; onDone: () => void }) {
  const t = useT();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const submitRef = useRef<HTMLButtonElement>(null);
  return (
    <form className="settings stack-sm set-form" onSubmit={async (e) => {
      e.preventDefault();
      const r = await switchToProfile(profile.id, pin);
      if (r.ok) { onDone(); return; }
      setPin('');
      setError(r.reason === 'throttled' ? t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }) : r.reason === 'unreadable' ? t('pin.cannotRead') : t('pin.wrong'));
    }}>
      <p className="set-pin-page__prompt">{t('parental.switchNeedsPin')}</p>
      <PinEntry autoFocus onComplete={() => submitRef.current?.focus()} targets={[{ label: t('pin.label'), value: pin, onChange: (v) => setPin(v.replace(/\D/g, '').slice(0, 6)) }]} />
      {error && <Notice tone="error" role="alert">{error}</Notice>}
      <Button ref={submitRef} type="submit" block disabled={pin.length !== 6}>{t('pin.continue')}</Button>
    </form>
  );
}

function ProfileEditor({ profile, groups, onSave, onDelete, onCancel }: { profile: ViewerProfile; groups: string[]; onSave: (p: ViewerProfile) => void; onDelete?: () => void; onCancel: () => void }) {
  const t = useT();
  const [name, setName] = useState(profile.name || t('parental.childNameDefault'));
  const [cats, setCats] = useState<Set<CanonicalCategory>>(new Set(profile.blockedCategories));
  const [blockedGroups, setBlockedGroups] = useState<Set<string>>(new Set(profile.blockedGroups));
  const [q, setQ] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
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
      <FormField label={t('parental.childName')} value={name} maxLength={40} onChange={setName} />
      <Notice tone="info">{t('parental.childRules')}</Notice>
      <fieldset className="settings-fieldset set-section profile-editor__fieldset">
        <legend className="set-section__title">{t('parental.blockedCategories')}</legend>
        <div className="set-group profile-editor__checks">
          {CATEGORY_ORDER.map((c) => (
            <CheckField key={c} checked={cats.has(c)} onChange={(on) => setCats(toggle(cats, c, on))}>{t(`category.${c}`)}</CheckField>
          ))}
        </div>
      </fieldset>
      <fieldset className="settings-fieldset set-section profile-editor__fieldset">
        <legend className="set-section__title">{t('parental.blockedGroups')}</legend>
        {groups.length === 0 ? <p className="set-section__desc">{t('parental.noGroups')}</p> : (<>
          <SearchField placeholder={t('parental.groupsSearch')} aria-label={t('parental.groupsSearch')} value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} />
          <div className="set-group profile-editor__checks">
            {shown.map((g) => <CheckField key={g} checked={blockedGroups.has(g)} onChange={(on) => setBlockedGroups(toggle(blockedGroups, g, on))}>{g}</CheckField>)}
          </div>
        </>)}
      </fieldset>
      {onDelete && (confirmDelete
        ? <InlineConfirm message={t('parentalUi.deleteConfirm', { name: profile.name || t('parental.childNameDefault') })} confirmLabel={t('parental.deleteProfile')} onCancel={() => setConfirmDelete(false)} onConfirm={onDelete} />
        : <div className="set-group"><SettingsRow icon="trash" tone="danger" chevron={false} label={t('parental.deleteProfile')} onClick={() => setConfirmDelete(true)} /></div>)}
      {/* Always visible at the bottom of the sheet, however long the lists above are. */}
      <div className="profile-editor__actions">
        <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button ref={saveRef} type="submit" icon="check">{t('common.save')}</Button>
      </div>
    </form>
  );
}
