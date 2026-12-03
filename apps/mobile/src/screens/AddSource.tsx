import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { SourceError } from '@nexus/core';
import { AppBar, Button, CheckField, IconButton, SegmentedControl, TextArea, TextField } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { describe as describeError, type NewSource } from '../sources/SourceManager';
import { errorAdvice } from './Sources';

type Kind = 'xtream' | 'm3u-url' | 'm3u-file';
const KINDS = [
  { value: 'xtream', label: 'Xtream Codes' },
  { value: 'm3u-url', label: 'M3U link' },
  { value: 'm3u-file', label: 'M3U file' },
] as const;

type Phase = { step: 'idle' } | { step: 'saving' } | { step: 'syncing' } | { step: 'failed'; message: string; saved: boolean };

export function AddSource() {
  const navigate = useNavigate();
  const manager = useSourceManager();
  const [kind, setKind] = useState<Kind>('xtream');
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

  const complete = kind === 'xtream' ? server.trim() && username.trim() && password : kind === 'm3u-url' ? url.trim() : text.trim();
  const busy = phase.step === 'saving' || phase.step === 'syncing';
  const countryOk = !country || /^[A-Za-z]{2}$/.test(country);
  const address = kind === 'xtream' ? server.trim() : kind === 'm3u-url' ? url.trim() : '';
  // Xtream servers without a scheme are contacted over http.
  const insecure = !!address && !/^https:\/\//i.test(address);

  const onFile = async (f?: File) => {
    if (!f) return;
    setFileName(f.name);
    setText(await f.text());
    if (!name) setName(f.name.replace(/\.(m3u8?|txt)$/i, ''));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!manager || !complete || !declared || busy || !countryOk) return;
    const common = { name: name.trim() || defaultName(kind, server || url), epgUrl, country: country.toUpperCase() || undefined, declaredAuthorized: declared };
    const input: NewSource = kind === 'xtream' ? { type: 'xtream', server, username, password, ...common }
      : kind === 'm3u-url' ? { type: 'm3u-url', url, ...common } : { type: 'm3u-file', text, ...common };
    setPhase({ step: 'saving' });
    let id: string;
    try {
      id = (await manager.add(input)).id;
    } catch (err) {
      return setPhase({ step: 'failed', message: describeError(err), saved: false });
    }
    setPassword(''); // don't keep the secret in UI state longer than needed
    setPhase({ step: 'syncing' });
    try {
      await manager.sync(id);
      navigate('/live', { replace: true });
    } catch (err) {
      setPhase({ step: 'failed', message: err instanceof SourceError || err instanceof Error ? err.message : String(err), saved: true });
    }
  };

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label="Back" onClick={() => navigate(-1)} />} title={<h1 className="nx-title1">Add source</h1>} />
        <div className="pad"><SegmentedControl label="Source type" options={KINDS} value={kind} onChange={(k) => { setKind(k); setPhase({ step: 'idle' }); }} /></div>
      </div>

      <form className="pad form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField label="Name" placeholder={kind === 'xtream' ? 'My provider' : 'My playlist'} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />

        {kind === 'xtream' && (<>
          <TextField label="Server" placeholder="http://provider.example:8080" inputMode="url" value={server} onChange={(e) => setServer(e.target.value)} required />
          <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" required />
          <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        </>)}
        {insecure && (
          <p className="source-warning" role="note">
            This address uses http://. Your username and password will travel unencrypted on the network. Use https:// if your provider supports it.
          </p>
        )}

        {kind === 'm3u-url' && (
          <TextField label="Playlist address" placeholder="https://…/playlist.m3u" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} required
            hint="Links often contain your credentials. NEXUS stores them encrypted on this device only." />
        )}

        {kind === 'm3u-file' && (<>
          <label className="file-drop">
            <input type="file" accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl" onChange={(e) => void onFile(e.target.files?.[0])} />
            <span className="nx-title3">{fileName || 'Choose a playlist file'}</span>
            <span className="nx-muted">{text ? `${text.split('#EXTINF').length - 1} entries found` : '.m3u or .m3u8 — works even when the provider blocks web browsers'}</span>
          </label>
          <TextArea label="…or paste the playlist" rows={5} value={fileName ? '' : text} placeholder="#EXTM3U" disabled={!!fileName}
            onChange={(e) => setText(e.target.value)} />
        </>)}

        <details className="form__more">
          <summary>Guide and country (optional)</summary>
          <div className="form">
            <TextField label="Guide (XMLTV) address" placeholder="https://…/guide.xml.gz" inputMode="url" value={epgUrl} onChange={(e) => setEpgUrl(e.target.value)}
              hint={kind === 'xtream' ? 'Leave empty to use the provider’s guide.' : 'Leave empty to use the guide named in the playlist, if any.'} />
            <TextField label="Country" placeholder="PT" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)}
              error={countryOk ? undefined : 'Use a two-letter country code, e.g. PT.'}
              hint="Leave empty to detect the country of each channel." />
          </div>
        </details>

        <CheckField checked={declared} onChange={setDeclared}>
          I declare that I am authorised to use this source and its content. NEXUS is a player: it doesn’t provide channels and doesn’t verify broadcast rights.
        </CheckField>

        {phase.step === 'failed' && (
          <div className="source-alert" role="alert">
            <p>{phase.saved ? 'The source was saved but couldn’t be synced. ' : ''}{phase.message}</p>
            {errorAdvice(phase.message) && <p className="nx-muted">{errorAdvice(phase.message)}</p>}
            {phase.saved && <Button variant="secondary" onClick={() => navigate('/sources', { replace: true })}>Go to sources</Button>}
          </div>
        )}

        <Button type="submit" size="lg" block loading={busy} disabled={!complete || !declared || !countryOk || (phase.step === 'failed' && phase.saved)}>
          {phase.step === 'syncing' ? 'Importing channels…' : 'Add source'}
        </Button>
        {phase.step === 'syncing' && <p className="inline-note" role="status">Downloading the channel list and guide. Large guides can take a minute.</p>}
      </form>
    </div>
  );
}

function defaultName(kind: Kind, address: string): string {
  try { return new URL(/^https?:/i.test(address) ? address : `http://${address}`).hostname; } catch { return kind === 'm3u-file' ? 'Playlist' : 'Source'; }
}
