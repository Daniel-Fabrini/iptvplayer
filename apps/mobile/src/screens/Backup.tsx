import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, CheckField, SegmentedControl } from '@nexus/ui';
import { formatDateTime, useT, type MessageKey } from '../i18n';
import {
  BackupError, backupFileName, createBackup, openBackup, parseBackup, previewBackup, restoreBackup, type BackupFile, type RestorePreview,
} from '../state/backup';
import { checkParentalPin, useParental } from '../state/parentalPin';
import { saveTextFile } from '../layout/saveFile';
import { ActionBar, ConfirmSheet, FormField, Notice, SettingsPage, SettingsRow, SettingsSection } from './settings/SettingsKit';
import { PinEntry } from './settings/PinPad';

const partKey = (id: string) => `backup.part.${id}` as MessageKey;
const errorKey = (e: unknown): MessageKey => (e instanceof BackupError && e.code !== 'password-required' && e.code !== 'not-authorised' ? `backup.error.${e.code}` as MessageKey : 'backup.error.invalid');

export function Backup() {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const back = () => navigate(-1);
  if (par.profile.kind !== 'adult') {
    return <SettingsPage title={t('backup.title')} onBack={back}><Notice tone="info">{t('backup.childBlocked')}</Notice></SettingsPage>;
  }
  return (
    <SettingsPage title={t('backup.title')} subtitle={t('backup.hint')} onBack={back} width="wide" className="backup-page">
      <div className="set-columns">
        <ExportSection />
        <RestoreSection />
      </div>
    </SettingsPage>
  );
}

function ExportSection() {
  const t = useT();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pwError = pw && pw.length < 8 ? t('backup.passwordShort') : pw && pw2 && pw !== pw2 ? t('backup.passwordMismatch') : '';
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const file = await createBackup({ password: pw || undefined, app: `PIPO ${__APP_VERSION__}` });
      const name = backupFileName();
      await saveTextFile(name, JSON.stringify(file, null, 1));
      setMsg({ ok: true, text: t('backup.saved', { name }) });
      setPw(''); setPw2('');
    } catch (e) {
      setMsg({ ok: false, text: t('backup.saveFailed', { error: e instanceof Error ? e.message : String(e) }) });
    } finally { setBusy(false); }
  };
  return (
    <SettingsSection id="bk-export" title={t('backup.exportTitle')} description={t('backup.exportBody')}>
      <div className="set-form set-pad">
        <FormField label={t('backup.password')} hint={t('backup.passwordHint')} type="password" autoComplete="new-password" value={pw} onChange={setPw} />
        {pw && <FormField label={t('backup.passwordConfirm')} type="password" autoComplete="new-password" value={pw2} onChange={setPw2} error={pwError || undefined} />}
        <ActionBar><Button onClick={() => void save()} disabled={busy || !!pwError || (!!pw && pw !== pw2)} icon="upload">{busy ? t('backup.creating') : t('backup.create')}</Button></ActionBar>
        {msg && <Notice tone={msg.ok ? 'ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</Notice>}
      </div>
    </SettingsSection>
  );
}

type Stage =
  | { s: 'idle' }
  | { s: 'locked'; file: BackupFile }
  | { s: 'preview'; file: BackupFile; content: Record<string, unknown>; preview: RestorePreview[] }
  | { s: 'done'; restored: string[]; failed: string[]; skippedProfiles: number };

function RestoreSection() {
  const t = useT();
  const par = useParental();
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>({ s: 'idle' });
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const loadFile = async (f: File) => {
    setError(''); setStage({ s: 'idle' });
    try {
      const file = parseBackup(await readText(f));
      if (file.encrypted) { setStage({ s: 'locked', file }); return; }
      showPreview(file, await openBackup(file));
    } catch (e) { setError(t(errorKey(e))); }
  };
  const showPreview = (file: BackupFile, content: Record<string, unknown>) => {
    const preview = previewBackup(content);
    setSelected(new Set(preview.map((p) => p.part)));
    setStage({ s: 'preview', file, content, preview });
  };
  const needsPin = stage.s === 'preview' && selected.has('parental') && par.pin === 'set';

  const restore = async () => {
    if (stage.s !== 'preview') return;
    if (mode === 'replace' && !confirmReplace) { setConfirmReplace(true); return; } // confirmed in the sheet below
    setBusy(true); setError('');
    try {
      let authorised = false;
      if (needsPin) {
        const r = await checkParentalPin(pin);
        if (!r.ok) { setError(r.reason === 'throttled' ? t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }) : t('pin.wrong')); setPin(''); return; }
        authorised = true;
      }
      const r = await restoreBackup(stage.content, { mode, parts: [...selected], parentalAuthorised: authorised });
      setStage({ s: 'done', restored: r.restored, failed: r.failed.map((f) => f.part), skippedProfiles: r.skippedProfiles.length });
    } finally { setBusy(false); setConfirmReplace(false); }
  };

  return (
    <SettingsSection id="bk-restore" title={t('backup.restoreTitle')} description={t('backup.restoreBody')}>
      <input ref={input} type="file" accept="application/json,.json" hidden aria-hidden="true" tabIndex={-1}
        data-testid="backup-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); e.target.value = ''; }} />
      <SettingsRow icon="folder" label={t('backup.chooseFile')} ariaLabel={t('backup.chooseFile')} onClick={() => input.current?.click()} />
      <div className="set-form set-pad">
        {error && <Notice tone="error" role="alert">{error}</Notice>}

        {stage.s === 'locked' && (
          <form className="set-form" onSubmit={async (e) => {
            e.preventDefault(); setError('');
            try { showPreview(stage.file, await openBackup(stage.file, password)); setPassword(''); } catch (err) { setError(t(errorKey(err))); }
          }}>
            <Notice tone="info">{t('backup.enterPassword')}</Notice>
            <FormField label={t('backup.password')} type="password" autoComplete="current-password" value={password} onChange={setPassword} />
            <ActionBar><Button type="submit" disabled={!password}>{t('backup.unlock')}</Button></ActionBar>
          </form>
        )}

        {stage.s === 'preview' && (
          <div className="set-form">
            <h3 className="set-section__title">{t('backup.contents')}</h3>
            <p className="set-count">{t('backup.createdAt', { date: formatDateTime(Date.parse(stage.file.createdAt) || 0) })} · {stage.file.app}</p>
            <div className="set-group backup-parts">
              {stage.preview.map((p) => {
                const total = Object.values(p.summary.counts).reduce((a, b) => a + b, 0);
                return (
                  <CheckField key={p.part} checked={selected.has(p.part)} onChange={(on) => {
                    const next = new Set(selected); if (on) next.add(p.part); else next.delete(p.part); setSelected(next);
                  }}>
                    <span className="backup-part">
                      <span>{t(partKey(p.part))}</span>
                      <span className="set-count">{t('backup.count', { count: total })}</span>
                      {p.summary.warnings?.includes('no-secrets') && <span className="set-count">{t('backup.noSecrets')}</span>}
                      {p.summary.warnings?.includes('invalid') && <span className="set-count">{t('backup.partInvalid')}</span>}
                    </span>
                  </CheckField>
                );
              })}
            </div>
            <SegmentedControl label={t('backup.restore')} value={mode} onChange={(v) => { setMode(v); setConfirmReplace(false); }}
              options={[{ value: 'merge', label: t('backup.modeMerge') }, { value: 'replace', label: t('backup.modeReplace') }]} />
            {mode === 'replace' && <Notice tone="warn">{t('backup.replaceWarning')}</Notice>}
            {needsPin && (
              <PinEntry targets={[{ label: `${t('backup.pinNeeded')} ${t('pin.label')}`, value: pin, onChange: (v) => setPin(v.replace(/\D/g, '').slice(0, 6)) }]} />
            )}
            <ActionBar>
              <Button icon="refresh" onClick={() => void restore()} disabled={busy || selected.size === 0 || (needsPin && pin.length !== 6)}>
                {busy ? t('backup.restoring') : t('backup.restore')}
              </Button>
            </ActionBar>
          </div>
        )}

        {stage.s === 'done' && (
          <div className="set-form" role="status">
            {stage.restored.length > 0 && <Notice tone="ok">{t('backup.restored', { parts: stage.restored.map((p) => t(partKey(p))).join(', ') })}</Notice>}
            {stage.failed.length > 0 && <Notice tone="error">{t('backup.partFailed', { parts: stage.failed.map((p) => t(partKey(p))).join(', ') })}</Notice>}
            {stage.skippedProfiles > 0 && <Notice tone="info">{t('backup.profilesSkipped', { count: stage.skippedProfiles })}</Notice>}
            {stage.restored.includes('sources') && <p className="set-count">{t('backup.needsReconnect')}</p>}
          </div>
        )}
      </div>
      <ConfirmSheet open={confirmReplace && stage.s === 'preview'} title={t('backup.confirmReplace')} message={t('backup.replaceWarning')} confirmLabel={t('backup.confirmReplace')} tone="danger"
        onCancel={() => setConfirmReplace(false)} onConfirm={() => void restore()} />
    </SettingsSection>
  );
}

/** Blob.text() is missing in some WebViews; FileReader works everywhere. */
function readText(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error ?? new Error('read'));
    r.readAsText(f);
  });
}
