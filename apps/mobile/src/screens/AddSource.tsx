import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { parseXtreamLink } from '@nexus/core';
import { Button, CheckField, Icon, SegmentedControl, TextArea } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import type { NewSource } from '../sources/SourceManager';
import { describeSourceError, faultMessage, sourceErrorAdvice } from '../sources/text';
import { useT, type MessageKey } from '../i18n';
import { nativeBridge } from '../native/bridge';
import { pairingSupported } from '../pairing/tvPairing';
import { FormField, Notice, SettingsPage, SettingsRow, SettingsSection } from './settings/SettingsKit';
import { fieldMessage, httpUrlProblem, serverProblem } from './settings/settingsModel';
import { maskCredentials } from './settings/maskCredentials';

type Kind = 'xtream' | 'm3u-url' | 'm3u-file';
const KINDS: readonly { value: Kind; label: MessageKey }[] = [
  { value: 'xtream', label: 'add.typeXtream' },
  { value: 'm3u-url', label: 'add.typeM3uUrl' },
  { value: 'm3u-file', label: 'add.typeM3uFile' },
];

type Phase = { step: 'idle' } | { step: 'saving' } | { step: 'syncing' } | { step: 'failed'; error: unknown; saved: boolean };

/** `?type=` (the welcome's choices open the form on the kind chosen there); anything else starts on Xtream. */
const kindFrom = (v: string | null): Kind => KINDS.find((k) => k.value === v)?.value ?? 'xtream';

export function AddSource() {
  const t = useT();
  const navigate = useNavigate();
  const manager = useSourceManager();
  const [params] = useSearchParams();
  const tv = pairingSupported(nativeBridge());
  const [kind, setKind] = useState<Kind>(() => kindFrom(params.get('type')));
  const [name, setName] = useState('');
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [epgUrl, setEpgUrl] = useState('');
  const [country, setCountry] = useState('');
  const [declared, setDeclared] = useState(false);
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const [filled, setFilled] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  /** Bumped once the password is saved and cleared from the form: the field starts again untouched (no "required"). */
  const [secretRound, setSecretRound] = useState(0);

  const complete = kind === 'xtream' ? server.trim() && username.trim() && password : kind === 'm3u-url' ? url.trim() : text.trim();
  const busy = phase.step === 'saving' || phase.step === 'syncing';
  /** The source (and its password) is saved: the cleared field is shown masked and locked, never as missing. */
  const secretSaved = phase.step === 'syncing' || (phase.step === 'failed' && phase.saved);
  const countryOk = !country || /^[A-Za-z]{2}$/.test(country);
  const address = kind === 'xtream' ? server.trim() : kind === 'm3u-url' ? url.trim() : '';
  // Xtream servers without a scheme are contacted over http.
  const insecure = !!address && !/^https:\/\//i.test(address);

  // A provider link pasted in the Xtream server field (get.php?username=…&password=…) fills all three fields.
  const onServer = (v: string) => {
    const x = parseXtreamLink(v);
    if (x) { setServer(x.server); setUsername(x.username); setPassword(x.password); setFilled(true); return; }
    setServer(v); setFilled(false);
  };
  const urlAsXtream = kind === 'm3u-url' ? parseXtreamLink(url) : undefined;
  const useAsXtream = () => {
    if (!urlAsXtream) return;
    setServer(urlAsXtream.server); setUsername(urlAsXtream.username); setPassword(urlAsXtream.password);
    setKind('xtream'); setFilled(true); setPhase({ step: 'idle' });
  };

  const onFile = async (f?: File) => {
    if (!f) return;
    setFileName(f.name);
    setText(await f.text());
    if (!name) setName(f.name.replace(/\.(m3u8?|txt)$/i, ''));
  };

  // Inline checks: the same rules the source manager applies when the source is saved, shown while typing.
  const problems = {
    server: kind === 'xtream' ? fieldMessage(serverProblem(server), t, 'server') : undefined,
    username: kind === 'xtream' && !username.trim() ? t('sourceForm.required') : undefined,
    password: kind === 'xtream' && !password ? t('sourceForm.required') : undefined,
    url: kind === 'm3u-url' ? fieldMessage(httpUrlProblem(url, true), t) : undefined,
    epg: fieldMessage(httpUrlProblem(epgUrl, false), t),
  };
  const firstProblem = (Object.keys(problems) as (keyof typeof problems)[]).find((k) => problems[k]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!manager || !complete || !declared || busy || !countryOk) return;
    if (firstProblem) {
      // Show every message and take the viewer to the first field to fix (no request is made).
      setShowErrors(true);
      if (firstProblem === 'epg') setMoreOpen(true);
      window.setTimeout(() => document.querySelector<HTMLElement>(`input[data-field="${firstProblem}"]`)?.focus(), 0);
      return;
    }
    const common = { name: name.trim() || defaultName(kind, server || url, t), epgUrl, country: country.toUpperCase() || undefined, declaredAuthorized: declared };
    const input: NewSource = kind === 'xtream' ? { type: 'xtream', server, username, password, ...common }
      : kind === 'm3u-url' ? { type: 'm3u-url', url, ...common } : { type: 'm3u-file', text, ...common };
    setPhase({ step: 'saving' });
    let id: string;
    try {
      id = (await manager.add(input)).id;
    } catch (err) {
      return setPhase({ step: 'failed', error: err, saved: false });
    }
    setPassword(''); // don't keep the secret in UI state longer than needed
    setShowErrors(false);
    setSecretRound((n) => n + 1);
    setPhase({ step: 'syncing' });
    try {
      await manager.sync(id);
      // Success goes straight to Home (no completion step); the new list is already loaded there.
      navigate('/home', { replace: true });
    } catch (err) {
      setPhase({ step: 'failed', error: err, saved: true });
    }
  };

  // TV: the phone (QR) is the default way to add a list; this form is reached via "Introduzir manualmente".
  if (tv && params.get('manual') !== '1') return <Navigate to="/sources/pair" replace />;

  const advice = phase.step === 'failed' ? sourceErrorAdvice(phase.error, t) : undefined;
  return (
    <SettingsPage title={t('add.title')} onBack={() => navigate(-1)} width="wide" className="add-source-page"
      toolbar={<SegmentedControl label={t('add.typeLabel')} options={KINDS.map((k) => ({ value: k.value, label: t(k.label) }))} value={kind} onChange={(k) => { setKind(k); setPhase({ step: 'idle' }); setShowErrors(false); }} />}>
      <div className="src-add">
        <form className="src-add__main" onSubmit={(e) => void submit(e)} noValidate>
          <SettingsSection title={t(kind === 'xtream' ? 'addUi.accountTitle' : kind === 'm3u-url' ? 'addUi.linkTitle' : 'addUi.fileTitle')}>
            <div className="set-form set-pad">
              <FormField label={t('add.name')} placeholder={kind === 'xtream' ? t('add.namePlaceholderXtream') : t('add.namePlaceholderList')} value={name} onChange={setName} maxLength={60} />

              {kind === 'xtream' && (<>
                <FormField data-field="server" label={t('add.server')} placeholder="http://provider.example:8080" inputMode="url" value={server} onChange={onServer} required
                  hint={t('add.serverHint')} validate={() => problems.server} showErrors={showErrors} className="add-source__field" />
                {filled && <Notice tone="ok" role="status">{t('add.linkFilled')}</Notice>}
                <FormField data-field="username" label={t('add.username')} value={username} onChange={setUsername} autoCapitalize="none" required
                  validate={() => problems.username} showErrors={showErrors} />
                <FormField key={secretRound} data-field="password" label={t('add.password')} type="password" value={password} onChange={setPassword} autoComplete="new-password" required
                  disabled={secretSaved} placeholder={secretSaved ? '••••••••' : undefined}
                  validate={() => (secretSaved ? undefined : problems.password)} showErrors={showErrors} reveal={{ show: t('add.showPassword'), hide: t('add.hidePassword') }} />
              </>)}
              {insecure && <Notice tone="warn" role="note">{t('add.insecure')}</Notice>}

              {kind === 'm3u-url' && (
                <FormField data-field="url" label={t('add.playlistUrl')} placeholder="https://…/playlist.m3u" inputMode="url" value={url} onChange={setUrl} required
                  hint={t('add.playlistUrlHint')} validate={() => problems.url} showErrors={showErrors} />
              )}
              {urlAsXtream && (
                <Notice tone="info" role="note" action={<Button type="button" variant="secondary" onClick={useAsXtream}>{t('add.useXtream')}</Button>}>
                  <p>{t('add.looksXtream')}</p>
                </Notice>
              )}

              {kind === 'm3u-file' && (<>
                <label className="file-drop">
                  <input type="file" accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl" onChange={(e) => void onFile(e.target.files?.[0])} />
                  <span className="nx-title3">{fileName || t('add.chooseFile')}</span>
                  <span className="nx-muted">{text ? t('add.entriesFound', { count: text.split('#EXTINF').length - 1 }) : t('add.fileHint')}</span>
                </label>
                <TextArea label={t('add.paste')} rows={5} value={fileName ? '' : text} placeholder="#EXTM3U" disabled={!!fileName}
                  onChange={(e) => setText(e.target.value)} />
              </>)}
            </div>
          </SettingsSection>

          <section className="set-section" aria-label={t('add.more')}>
            <details className="set-details" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary className="set-details__summary"><Icon name="guide" size={18} /><span>{t('add.more')}</span><Icon name="chevronRight" size={16} className="set-details__chevron" /></summary>
              <div className="set-form set-details__body">
                <FormField data-field="epg" label={t('add.guideUrl')} placeholder="https://…/guide.xml.gz" inputMode="url" value={epgUrl} onChange={setEpgUrl}
                  hint={kind === 'xtream' ? t('add.guideHintXtream') : t('add.guideHintList')} validate={() => problems.epg} showErrors={showErrors} />
                <FormField label={t('add.country')} placeholder="PT" maxLength={2} value={country} onChange={setCountry}
                  error={countryOk ? undefined : t('add.countryError')} hint={t('add.countryHint')} />
              </div>
            </details>
          </section>

          <div className="set-group add-source__declare"><CheckField checked={declared} onChange={setDeclared}>{t('add.declare')}</CheckField></div>

          {phase.step === 'failed' && (
            <Notice tone="error" role="alert" title={faultMessage(phase.error, t)}
              action={phase.saved ? <Button variant="secondary" onClick={() => navigate('/sources', { replace: true })}>{t('add.goToSources')}</Button> : undefined}>
              <p>{phase.saved ? `${t('add.savedNotSynced')} ` : ''}{maskCredentials(describeSourceError(phase.error, t))}</p>
              {advice && <p className="set-notice__muted">{advice}</p>}
            </Notice>
          )}

          <Button type="submit" size="lg" block loading={busy} disabled={!complete || !declared || !countryOk || (phase.step === 'failed' && phase.saved)}>
            {phase.step === 'syncing' ? t('add.importing') : t('add.submit')}
          </Button>
          {phase.step === 'syncing' && <Notice tone="info" role="status">{t('add.importingHint')}</Notice>}
        </form>

        <aside className="src-add__aside">
          {tv && (
            <SettingsSection title={t('addUi.phoneTitle')}>
              <SettingsRow icon="link" label={t('pair.entry')} ariaLabel={t('pair.entry')} description={t('pair.entryHint')} onClick={() => navigate('/sources/pair', { replace: true })} />
            </SettingsSection>
          )}
          <SettingsSection title={t('addUi.privacyTitle')}>
            <SettingsRow icon="lock" label={t('addUi.privacyLabel')} description={t('sources.intro')} />
          </SettingsSection>
        </aside>
      </div>
    </SettingsPage>
  );
}

function defaultName(kind: Kind, address: string, t: (k: MessageKey) => string): string {
  if (kind === 'm3u-file' || !address.trim()) return kind === 'm3u-file' ? t('add.defaultNameFile') : t('add.defaultName');
  try { return new URL(/^https?:/i.test(address) ? address : `http://${address}`).hostname; } catch { return t('add.defaultName'); }
}
