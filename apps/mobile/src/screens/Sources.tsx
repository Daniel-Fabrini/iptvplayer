import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AUTHORIZATION_LABELS, SOURCE_TYPE_LABELS, canSync, countryName, type SourceRecord } from '@nexus/core';
import { AppBar, Badge, Button, CheckField, IconButton, Sheet, Spinner, StateView, Switch, TextField } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import { describe as describeError } from '../sources/SourceManager';

export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.round((now - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString();
}

const STATUS: Record<SourceRecord['status'], { label: string; tone: 'gold' | 'neutral' | 'live' | 'demo' }> = {
  ok: { label: 'Ready', tone: 'neutral' },
  syncing: { label: 'Syncing', tone: 'gold' },
  error: { label: 'Error', tone: 'live' },
  'never-synced': { label: 'Not synced', tone: 'demo' },
  'needs-authorization': { label: 'Not verified', tone: 'demo' },
  'needs-credentials': { label: 'Needs connection details', tone: 'demo' },
};

/** Advice for the error the user is most likely to hit on the web. */
export function errorAdvice(message?: string): string | undefined {
  if (message && /CORS|could not be reached/.test(message)) {
    return 'Many providers don’t allow access from a web browser. Download the playlist and import it as a file, or use the NEXUS app on Android or iOS.';
  }
  return undefined;
}

/** Never presents a user declaration as verified rights. */
export function authorizationLine(s: SourceRecord): string {
  const a = s.authorization;
  if (a.level === 'verified') return 'Rights verified · public test streams';
  if (a.level === 'declared') return 'Authorisation declared by you · rights not verified by NEXUS';
  return 'Not verified · sync blocked';
}

function guideLine(s: SourceRecord): string {
  if (s.type === 'demo') return 'Demo guide';
  if (s.epgStatus === 'ok') return `Guide: ${s.epgProgrammeCount?.toLocaleString() ?? 0} programmes`;
  if (s.epgStatus === 'error') return 'Guide unavailable';
  return s.lastSyncAt ? 'No guide' : '';
}

export function Sources() {
  const navigate = useNavigate();
  const manager = useSourceManager();
  const { sources, error, reload } = useSources();
  const [openId, setOpenId] = useState<string>();
  const selected = sources?.find((s) => s.id === openId);

  if (!manager) return <div className="screen"><StateView kind="empty" title="Sources are not available in this build" /></div>;

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar
          leading={<IconButton icon="back" label="Back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/live'))} />}
          title={<h1 className="nx-title1">Sources</h1>}
          trailing={<IconButton icon="plus" label="Add source" onClick={() => navigate('/sources/new')} />}
        />
      </div>
      <p className="inline-note sources-intro">
        NEXUS is a player and includes no channels. Add playlists you are authorised to use. Sources stay private on this device, with credentials encrypted.
      </p>

      {error && !sources ? <StateView kind="error" title="Couldn't open storage" message={error.message} onRetry={reload} />
        : !sources ? <StateView kind="loading" />
        : sources.length === 0 ? (
          <StateView kind="empty" title="No sources yet" message="Add an Xtream Codes account or an M3U playlist to see your channels in Live TV."
            action={<Button icon="plus" onClick={() => navigate('/sources/new')}>Add source</Button>} />
        ) : (
          <ul className="source-list" aria-label="Sources">
            {sources.map((s) => (
              <li key={s.id} className="source-card">
                <button type="button" className="source-card__main" onClick={() => setOpenId(s.id)} aria-label={`${s.name}, ${STATUS[s.status].label}`}>
                  <span className="source-card__title">
                    <span className="nx-title3">{s.name}</span>
                    {manager.isSyncing(s.id) || s.status === 'syncing' ? <Spinner size={16} /> : <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>}
                  </span>
                  <span className="source-card__meta">{SOURCE_TYPE_LABELS[s.type]}{s.displayHost ? ` · ${s.displayHost}` : ''}</span>
                  <span className="source-card__meta">
                    {s.type === 'demo' ? 'Fictional channels and public test streams' : `${s.channelCount.toLocaleString()} channels`}
                    {guideLine(s) && ` · ${guideLine(s)}`}
                    {s.lastSyncAt ? ` · Updated ${relativeTime(s.lastSyncAt)}` : ''}
                  </span>
                  <span className="source-card__meta">{authorizationLine(s)}</span>
                  {s.status === 'error' && <span className="source-card__error">{s.error}</span>}
                </button>
                <Switch checked={s.enabled} label={`Show ${s.name} in Live TV`} onChange={(v) => void manager.update(s.id, { enabled: v })} />
              </li>
            ))}
          </ul>
        )}

      <Sheet open={!!selected} title={selected?.name ?? ''} onClose={() => setOpenId(undefined)}>
        {selected && <SourceDetail key={selected.id} source={selected} onRemoved={() => setOpenId(undefined)} />}
      </Sheet>
    </div>
  );
}

function SourceDetail({ source: s, onRemoved }: { source: SourceRecord; onRemoved: () => void }) {
  const manager = useSourceManager()!;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [name, setName] = useState(s.name);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [attest, setAttest] = useState(false);

  const sync = async () => {
    setBusy(true); setMessage(undefined);
    try {
      const r = await manager.sync(s.id);
      setMessage(`Imported ${r.channelCount.toLocaleString()} channels.`);
    } catch (e) {
      setMessage(describeError(e));
    } finally { setBusy(false); }
  };

  return (
    <div className="source-detail">
      <dl className="source-facts">
        <div><dt>Type</dt><dd>{SOURCE_TYPE_LABELS[s.type]}</dd></div>
        {s.displayHost && <div><dt>Server</dt><dd>{s.displayHost}</dd></div>}
        {s.transport && <div><dt>Connection</dt><dd>{s.transport === 'https' ? 'Encrypted (https)' : <span className="source-warning">Unencrypted (http): credentials travel in clear on the network</span>}</dd></div>}
        <div><dt>Status</dt><dd>{STATUS[s.status].label}</dd></div>
        {s.type !== 'demo' && <div><dt>Channels</dt><dd>{s.channelCount.toLocaleString()}</dd></div>}
        {s.type === 'demo' && <div><dt>Content</dt><dd>Fictional channels and programme guide. Streams are public test streams. No provider, account or subscription is involved.</dd></div>}
        {s.lastSyncAt && <div><dt>Last sync</dt><dd>{new Date(s.lastSyncAt).toLocaleString()}</dd></div>}
        {s.countries && s.countries.length > 0 && <div><dt>Countries</dt><dd>{s.countries.map((c) => `${countryName(c.code)} (${c.count})`).join(', ')}</dd></div>}
        {s.country && <div><dt>Country</dt><dd>{countryName(s.country)} (set by you)</dd></div>}
        {s.epgStatus && s.type !== 'demo' && <div><dt>Guide</dt><dd>{guideLine(s) || '—'}{s.epgError ? ` — ${s.epgError}` : ''}</dd></div>}
        {s.account && <div><dt>Account</dt><dd>{s.account.status}{s.account.expiresAt ? ` · expires ${new Date(s.account.expiresAt).toLocaleDateString()}` : ''}{s.account.maxConnections ? ` · ${s.account.maxConnections} connections` : ''}{s.account.isTrial ? ' · trial' : ''}
          {s.account.message && <><br /><span className="nx-muted">Provider notice: “{s.account.message}”</span></>}</dd></div>}
        <div><dt>Authorisation</dt><dd>
          <strong>{AUTHORIZATION_LABELS[s.authorization.level].label}</strong>
          {s.authorization.declaredAt && ` on ${new Date(s.authorization.declaredAt).toLocaleDateString()}`}
          <br /><span className="nx-muted">{s.authorization.level === 'verified' ? `${s.authorization.verifiedBy}: ${s.authorization.evidence}` : AUTHORIZATION_LABELS[s.authorization.level].detail}</span>
        </dd></div>
      </dl>

      {s.status === 'error' && (
        <div className="source-alert" role="alert">
          <p>{s.error}</p>
          {errorAdvice(s.error) && <p className="nx-muted">{errorAdvice(s.error)}</p>}
        </div>
      )}
      {message && (
        <div className="source-alert" role="alert">
          <p>{message}</p>
          {errorAdvice(message) && <p className="nx-muted">{errorAdvice(message)}</p>}
        </div>
      )}

      {s.authorization.level === 'unverified' && (
        <div className="stack-sm">
          <CheckField checked={attest} onChange={setAttest}>I declare that I am authorised to use this source and its content.</CheckField>
          <Button variant="secondary" disabled={!attest} onClick={() => void manager.update(s.id, { declaredAuthorized: true })}>Record declaration</Button>
        </div>
      )}
      {s.authorization.level === 'declared' && (
        <Button variant="ghost" onClick={() => void manager.update(s.id, { declaredAuthorized: false })}>Withdraw my declaration</Button>
      )}

      {s.type !== 'demo' && (
        <Button icon="refresh" block loading={busy || s.status === 'syncing'} disabled={!canSync(s.authorization)} onClick={() => void sync()}>Sync now</Button>
      )}

      <div className="row source-rename">
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <Button variant="secondary" disabled={!name.trim() || name.trim() === s.name} onClick={() => void manager.update(s.id, { name })}>Rename</Button>
      </div>

      {confirmRemove ? (
        <div className="source-alert">
          <p>Remove “{s.name}” and its channels from this device? Favourites from this source stop working.</p>
          <div className="row">
            <Button variant="secondary" onClick={() => setConfirmRemove(false)}>Cancel</Button>
            <Button variant="ghost" className="danger" icon="trash" onClick={() => void manager.remove(s.id).then(onRemoved)}>Remove</Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" icon="trash" className="danger" onClick={() => setConfirmRemove(true)}>Remove source</Button>
      )}
    </div>
  );
}
