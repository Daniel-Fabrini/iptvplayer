import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { parseXtreamLink } from '@nexus/core';
import { AppBar, Button, CheckField, IconButton, SegmentedControl, TextArea, TextField } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import type { NewSource } from '../sources/SourceManager';
import { describeSourceError, faultMessage, sourceErrorAdvice } from '../sources/text';
import { useT, type MessageKey } from '../i18n';
import { nativeBridge } from '../native/bridge';
import { pairingSupported } from '../pairing/tvPairing';

type Kind = 'xtream' | 'm3u-url' | 'm3u-file';
const KINDS: readonly { value: Kind; label: MessageKey }[] = [
  { value: 'xtream', label: 'add.typeXtream' },
  { value: 'm3u-url', label: 'add.typeM3uUrl' },
  { value: 'm3u-file', label: 'add.typeM3uFile' },
];

type Phase = { step: 'idle' } | { step: 'saving' } | { step: 'syncing' } | { step: 'failed'; error: unknown; saved: boolean };

export function AddSource() {
  const t = useT();
  const navigate = useNavigate();
  const manager = useSourceManager();
  const [params] = useSearchParams();
  const tv = pairingSupported(nativeBridge());
  const [kind, setKind] = useState<Kind>('xtream');
  const [name, setName] = useState('');
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [epgUrl, setEpgUrl] = useState('');
  const [country, setCountry] = useState('');
  const [declared, setDeclared] = useState(false);
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });
  const [filled, setFilled] = useState(false);

  const complete = kind === 'xtream' ? server.trim() && username.trim() && password : kind === 'm3u-url' ? url.trim() : text.trim();
  const busy = phase.step === 'saving' || phase.step === 'syncing';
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

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!manager || !complete || !declared || busy || !countryOk) return;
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

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title1">{t('add.title')}</h1>} />
        <div className="pad"><SegmentedControl label={t('add.typeLabel')} options={KINDS.map((k) => ({ value: k.value, label: t(k.label) }))} value={kind} onChange={(k) => { setKind(k); setPhase({ step: 'idle' }); }} /></div>
      </div>

      {tv && (
        <div className="pad">
          <Button variant="secondary" icon="link" block onClick={() => navigate('/sources/pair', { replace: true })}>{t('pair.entry')}</Button>
          <p className="nx-muted">{t('pair.entryHint')}</p>
        </div>
      )}

      <form className="pad form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label={t('add.name')} placeholder={kind === 'xtream' ? t('add.namePlaceholderXtream') : t('add.namePlaceholderList')} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />

        {kind === 'xtream' && (<>
          <TextField label={t('add.server')} placeholder="http://provider.example:8080" inputMode="url" value={server} onChange={(e) => onServer(e.target.value)} required
            hint={t('add.serverHint')} />
          {filled && <p className="inline-note" role="status">{t('add.linkFilled')}</p>}
          <TextField label={t('add.username')} value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" required />
          <TextField label={t('add.password')} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          <Button variant="ghost" className="add-source__reveal" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
            {t(showPassword ? 'add.hidePassword' : 'add.showPassword')}
          </Button>
        </>)}
        {insecure && (
          <p className="source-warning" role="note">{t('add.insecure')}</p>
        )}

        {kind === 'm3u-url' && (
          <TextField label={t('add.playlistUrl')} placeholder="https://…/playlist.m3u" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} required
            hint={t('add.playlistUrlHint')} />
        )}
        {urlAsXtream && (
          <div className="inline-note" role="note">
            <p>{t('add.looksXtream')}</p>
            <Button type="button" variant="secondary" onClick={useAsXtream}>{t('add.useXtream')}</Button>
          </div>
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

        <details className="form__more">
          <summary>{t('add.more')}</summary>
          <div className="form">
            <TextField label={t('add.guideUrl')} placeholder="https://…/guide.xml.gz" inputMode="url" value={epgUrl} onChange={(e) => setEpgUrl(e.target.value)}
              hint={kind === 'xtream' ? t('add.guideHintXtream') : t('add.guideHintList')} />
            <TextField label={t('add.country')} placeholder="PT" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)}
              error={countryOk ? undefined : t('add.countryError')}
              hint={t('add.countryHint')} />
          </div>
        </details>

        <CheckField checked={declared} onChange={setDeclared}>{t('add.declare')}</CheckField>

        {phase.step === 'failed' && (
          <div className="source-alert" role="alert">
            <p><strong>{faultMessage(phase.error, t)}</strong></p>
            <p>{phase.saved ? `${t('add.savedNotSynced')} ` : ''}{describeSourceError(phase.error, t)}</p>
            {sourceErrorAdvice(phase.error, t) && <p className="nx-muted">{sourceErrorAdvice(phase.error, t)}</p>}
            {phase.saved && <Button variant="secondary" onClick={() => navigate('/sources', { replace: true })}>{t('add.goToSources')}</Button>}
          </div>
        )}

        <Button type="submit" size="lg" block loading={busy} disabled={!complete || !declared || !countryOk || (phase.step === 'failed' && phase.saved)}>
          {phase.step === 'syncing' ? t('add.importing') : t('add.submit')}
        </Button>
        {phase.step === 'syncing' && <p className="inline-note" role="status">{t('add.importingHint')}</p>}
      </form>
    </div>
  );
}

function defaultName(kind: Kind, address: string, t: (k: MessageKey) => string): string {
  if (kind === 'm3u-file' || !address.trim()) return kind === 'm3u-file' ? t('add.defaultNameFile') : t('add.defaultName');
  try { return new URL(/^https?:/i.test(address) ? address : `http://${address}`).hostname; } catch { return t('add.defaultName'); }
}
