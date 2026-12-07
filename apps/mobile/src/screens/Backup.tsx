import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppBar, Button, IconButton, SegmentedControl, TextField } from '@nexus/ui';
import { formatDateTime, useT, type MessageKey } from '../i18n';
import {
  BackupError, backupFileName, createBackup, openBackup, parseBackup, previewBackup, restoreBackup, type BackupFile, type RestorePreview,
} from '../state/backup';
import { checkParentalPin, useParental } from '../state/parentalPin';
import { saveTextFile } from '../layout/saveFile';

const partKey = (id: string) => `backup.part.${id}` as MessageKey;
const errorKey = (e: unknown): MessageKey => (e instanceof BackupError && e.code !== 'password-required' && e.code !== 'not-authorised' ? `backup.error.${e.code}` as MessageKey : 'backup.error.invalid');

export function Backup() {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const header = (
    <div className="sticky-top">
      <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title2">{t('backup.title')}</h1>} />
    </div>
  );
  if (par.profile.kind !== 'adult') {
    return <div className="screen screen--settings">{header}<p className="inline-note settings-section">{t('backup.childBlocked')}</p></div>;
  }
  return (
    <div className="screen screen--settings">
      {header}
      <ExportSection />
      <RestoreSection />
    </div>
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
      const file = await createBackup({ password: pw || undefined, app: `NEXUS ${__APP_VERSION__}` });
      const name = backupFileName();
      await saveTextFile(name, JSON.stringify(file, null, 1));
      setMsg({ ok: true, text: t('backup.saved', { name }) });
      setPw(''); setPw2('');
    } catch (e) {
      setMsg({ ok: false, text: t('backup.saveFailed', { error: e instanceof Error ? e.message : String(e) }) });
    } finally { setBusy(false); }
  };
  return (
    <section className="settings-section" aria-labelledby="bk-export">
      <h2 id="bk-export" className="nx-overline">{t('backup.exportTitle')}</h2>
      <p className="nx-body nx-muted">{t('backup.exportBody')}</p>
      <TextField label={t('backup.password')} hint={t('backup.passwordHint')} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      {pw && <TextField label={t('backup.passwordConfirm')} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} error={pwError || undefined} />}
      <div><Button onClick={() => void save()} disabled={busy || !!pwError || (!!pw && pw !== pw2)} icon="upload">{busy ? t('backup.creating') : t('backup.create')}</Button></div>
      {msg && <p className={msg.ok ? 'inline-note' : 'source-alert'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </section>
  );
}

type Stage =
  | { s: 'idle' }
  | { s: 'locked'; file: BackupFile }
  | { s: 'preview'; file: BackupFile; content: Record<string, unknown>; preview: RestorePreview[] }
  | { s: 'done'; restored: string[]; failed: string[] };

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
    if (mode === 'replace' && !confirmReplace) { setConfirmReplace(true); return; }
    setBusy(true); setError('');
    try {
      let authorised = false;
      if (needsPin) {
        const r = await checkParentalPin(pin);
        if (!r.ok) { setError(r.reason === 'throttled' ? t('pin.throttled', { seconds: Math.ceil((r.retryInMs ?? 0) / 1000) }) : t('pin.wrong')); setPin(''); return; }
        authorised = true;
      }
      const r = await restoreBackup(stage.content, { mode, parts: [...selected], parentalAuthorised: authorised });
      setStage({ s: 'done', restored: r.restored, failed: r.failed.map((f) => f.part) });
    } finally { setBusy(false); setConfirmReplace(false); }
  };

  return (
    <section className="settings-section" aria-labelledby="bk-restore">
      <h2 id="bk-restore" className="nx-overline">{t('backup.restoreTitle')}</h2>
      <p className="nx-body nx-muted">{t('backup.restoreBody')}</p>
      <input ref={input} type="file" accept="application/json,.json" hidden aria-hidden="true" tabIndex={-1}
        data-testid="backup-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); e.target.value = ''; }} />
      <div><Button variant="secondary" onClick={() => input.current?.click()}>{t('backup.chooseFile')}</Button></div>
      {error && <p className="source-alert" role="alert">{error}</p>}

      {stage.s === 'locked' && (
        <form className="stack-sm" onSubmit={async (e) => {
          e.preventDefault(); setError('');
          try { showPreview(stage.file, await openBackup(stage.file, password)); setPassword(''); } catch (err) { setError(t(errorKey(err))); }
        }}>
          <p className="inline-note">{t('backup.enterPassword')}</p>
          <TextField label={t('backup.password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button type="submit" disabled={!password}>{t('backup.unlock')}</Button>
        </form>
      )}

      {stage.s === 'preview' && (
        <div className="stack-sm">
          <h3 className="nx-title3">{t('backup.contents')}</h3>
          <p className="nx-caption nx-muted">{t('backup.createdAt', { date: formatDateTime(Date.parse(stage.file.createdAt) || 0) })} · {stage.file.app}</p>
          <div className="settings-options">
            {stage.preview.map((p) => {
              const total = Object.values(p.summary.counts).reduce((a, b) => a + b, 0);
              return (
                <label key={p.part} className="settings-option">
                  <input type="checkbox" checked={selected.has(p.part)} onChange={(e) => {
                    const next = new Set(selected); if (e.target.checked) next.add(p.part); else next.delete(p.part); setSelected(next);
                  }} />
                  <span>{t(partKey(p.part))}</span>
                  <span className="nx-caption nx-muted">{t('backup.count', { count: total })}</span>
                  {p.summary.warnings?.includes('no-secrets') && <span className="nx-caption nx-muted">{t('backup.noSecrets')}</span>}
                  {p.summary.warnings?.includes('invalid') && <span className="nx-caption nx-muted">{t('backup.partInvalid')}</span>}
                </label>
              );
            })}
          </div>
          <SegmentedControl label={t('backup.restore')} value={mode} onChange={(v) => { setMode(v); setConfirmReplace(false); }}
            options={[{ value: 'merge', label: t('backup.modeMerge') }, { value: 'replace', label: t('backup.modeReplace') }]} />
          {mode === 'replace' && <p className="source-alert">{t('backup.replaceWarning')}</p>}
          {needsPin && (
            <TextField label={`${t('backup.pinNeeded')} ${t('pin.label')}`} type="password" inputMode="numeric" maxLength={6} value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          )}
          <Button onClick={() => void restore()} disabled={busy || selected.size === 0 || (needsPin && pin.length !== 6)}>
            {busy ? t('backup.restoring') : confirmReplace ? t('backup.confirmReplace') : t('backup.restore')}
          </Button>
        </div>
      )}

      {stage.s === 'done' && (
        <div className="stack-sm" role="status">
          {stage.restored.length > 0 && <p className="inline-note">{t('backup.restored', { parts: stage.restored.map((p) => t(partKey(p))).join(', ') })}</p>}
          {stage.failed.length > 0 && <p className="source-alert">{t('backup.partFailed', { parts: stage.failed.map((p) => t(partKey(p))).join(', ') })}</p>}
          {stage.restored.includes('sources') && <p className="nx-caption nx-muted">{t('backup.needsReconnect')}</p>}
        </div>
      )}
    </section>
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
