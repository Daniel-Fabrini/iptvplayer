import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { EPG_SHIFT_LIMIT_MINUTES, EPG_SHIFT_STEP_MINUTES, canSync, countryName, type GuideMode, type SourceRecord } from '@nexus/core';
import { AppBar, Badge, Button, CheckField, IconButton, OptionList, StateView, Switch, TextField } from '@nexus/ui';
import { useRefreshScheduler, useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import {
  STATUS_TONE, accountLine, accountView, describeSourceError, faultMessage, guideLine, recordError, relativeFuture, sourceErrorAdvice, statusLabel, typeLabel,
} from '../sources/text';
import { isRefreshable, nextUpdateAt, useRefreshProgress, useRefreshSettings } from '../state/refresh';
import { formatDate, formatDateTime, formatNumber, useT, type MessageKey } from '../i18n';
import './SourceDetail.css';

type Note = { tone: 'ok' | 'error'; text: string; advice?: string };

/** One source: status, settings, guide, connection and actions (/sources/:id). */
export function SourceDetail() {
  const t = useT();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const manager = useSourceManager();
  const scheduler = useRefreshScheduler();
  const progress = useRefreshProgress(scheduler);
  const cfg = useRefreshSettings();
  const { sources, error, reload } = useSources();
  const [note, setNote] = useState<Note>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [attest, setAttest] = useState(false);
  const s = sources?.find((x) => x.id === id);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/sources'));
  const header = (
    <div className="sticky-top">
      <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={back} />} title={<h1 className="nx-title1 source-page__title">{s?.name ?? t('detail.title')}</h1>} />
    </div>
  );
  if (!manager) return <div className="screen">{header}<StateView kind="empty" title={t('sources.notAvailable')} /></div>;
  if (error && !sources) return <div className="screen">{header}<StateView kind="error" title={t('sources.storageError')} message={error.message} onRetry={reload} /></div>;
  if (!sources) return <div className="screen">{header}<StateView kind="loading" /></div>;
  if (!s) {
    return (
      <div className="screen">{header}
        <StateView kind="empty" title={t('detail.notFound')} action={<Button onClick={() => navigate('/sources', { replace: true })}>{t('sources.title')}</Button>} />
      </div>
    );
  }

  const running = (progress.running && progress.currentId === s.id) || manager.isSyncing(s.id);
  const runningGuideOnly = running && !!progress.guideOnly;
  const demo = s.type === 'demo';
  const syncable = canSync(s.authorization) && s.status !== 'needs-credentials';

  const update = async (guideOnly: boolean) => {
    setNote(undefined);
    try {
      if (!scheduler) { await manager.sync(s.id, { guideOnly }); return; }
      const res = await scheduler.refreshOne(s.id, { guideOnly });
      const outcome = res.results[s.id];
      const fresh = await manager.get(s.id);
      if (outcome === 'ok' && fresh) {
        setNote({ tone: 'ok', text: guideOnly ? t('detail.guideUpdated', { count: fresh.epgProgrammeCount ?? 0 }) : t('detail.updated', { count: fresh.channelCount }) });
      } else if (outcome === 'cancelled') {
        setNote({ tone: 'ok', text: t('sourceError.cancelled') });
      } else if (outcome === 'error') {
        const e = res.errors[s.id];
        setNote({ tone: 'error', text: `${faultMessage(e, t)} ${describeSourceError(e, t)}`, advice: sourceErrorAdvice(e, t) });
      }
    } catch (e) {
      setNote({ tone: 'error', text: `${faultMessage(e, t)} ${describeSourceError(e, t)}`, advice: sourceErrorAdvice(e, t) });
    }
  };

  const next = nextUpdateAt(s, cfg);
  const now = Date.now();
  const storedError = s.status === 'error' && !note ? s.errorInfo ?? s.error : undefined;
  const path = `/sources/${encodeURIComponent(s.id)}`;

  return (
    <div className="screen">
      {header}
      <div className="pad source-page">
        <div className="source-page__status">
          <Badge tone={STATUS_TONE[s.status]}>{statusLabel(s, t)}</Badge>
          <span className="nx-caption nx-muted">{typeLabel(s, t)}{s.displayHost ? ` · ${s.displayHost}` : ''}</span>
        </div>

        {storedError !== undefined && (
          <div className="source-alert" role="alert">
            {s.errorInfo && <p><strong>{faultMessage(s.errorInfo, t)}</strong></p>}
            <p className={s.errorInfo ? 'nx-muted' : undefined}>{recordError(s, t)}</p>
            {sourceErrorAdvice(s.errorInfo, t) && <p className="nx-muted">{sourceErrorAdvice(s.errorInfo, t)}</p>}
            {s.lastSyncAt && <p className="nx-muted">{t('sourceError.keptData')} {t('detail.keptSince', { date: formatDateTime(s.lastSyncAt) })}</p>}
          </div>
        )}
        {note && (
          <div className={note.tone === 'error' ? 'source-alert' : 'source-page__ok'} role={note.tone === 'error' ? 'alert' : 'status'}>
            <p>{note.text}</p>
            {note.advice && <p className="nx-muted">{note.advice}</p>}
          </div>
        )}

        <Switch checked={s.enabled} label={t('detail.enabled')} onChange={(v) => void manager.update(s.id, { enabled: v })} />

        <section className="source-page__section" aria-labelledby="sd-actions">
          <h2 id="sd-actions" className="nx-overline">{t('detail.actions')}</h2>
          <div className="source-page__actions">
            {!demo && (<>
              <Button icon="refresh" loading={running && !runningGuideOnly} disabled={!syncable || running} onClick={() => void update(false)}>{t('detail.updateNow')}</Button>
              {s.settings?.guideMode !== 'none' && (
                <Button variant="secondary" loading={runningGuideOnly} disabled={!syncable || running || !s.lastSyncAt} onClick={() => void update(true)}>{t('detail.updateGuide')}</Button>
              )}
              {running && scheduler && <Button variant="ghost" icon="close" onClick={() => scheduler.cancel()}>{t('detail.cancel')}</Button>}
              <Button variant="secondary" icon="sparkle" onClick={() => navigate(`${path}/diagnostics`)}>{t('detail.test')}</Button>
            </>)}
            <Button variant="secondary" icon="grid" onClick={() => navigate(`${path}/manage`)}>{t('detail.manage')}</Button>
            {!demo && <Button variant="secondary" icon="link" onClick={() => navigate(`${path}/epg`)}>{t('detail.mapping')}</Button>}
          </div>
          {running && progress.phase && <p className="nx-caption nx-muted" role="status">{t(`updates.phase.${progress.phase}` as MessageKey)}…</p>}
        </section>

        <section className="source-page__section" aria-labelledby="sd-facts">
          <h2 id="sd-facts" className="nx-overline">{t('detail.facts')}</h2>
          <dl className="source-facts">
            <div><dt>{t('detail.type')}</dt><dd>{typeLabel(s, t)}</dd></div>
            {s.displayHost && <div><dt>{t('detail.server')}</dt><dd>{s.displayHost}</dd></div>}
            {s.transport && <div><dt>{t('detail.connection')}</dt><dd>{s.transport === 'https' ? t('detail.https') : <span className="source-warning">{t('detail.http')}</span>}</dd></div>}
            <div><dt>{t('detail.status')}</dt><dd>{statusLabel(s, t)}</dd></div>
            {!demo && <div><dt>{t('detail.channels')}</dt><dd>{formatNumber(s.channelCount)}</dd></div>}
            {!!s.vodCount && <div><dt>{t('detail.vod')}</dt><dd>{formatNumber(s.vodCount)}</dd></div>}
            {!demo && s.epgProgrammeCount !== undefined && <div><dt>{t('detail.programmes')}</dt><dd>{formatNumber(s.epgProgrammeCount)}</dd></div>}
            {demo && <div><dt>{t('detail.content')}</dt><dd>{t('detail.demoContent')}</dd></div>}
            {s.lastSyncAt && <div><dt>{t('detail.lastSync')}</dt><dd>{formatDateTime(s.lastSyncAt)}</dd></div>}
            {s.lastAttemptAt && s.status === 'error' && <div><dt>{t('detail.lastAttempt')}</dt><dd>{formatDateTime(s.lastAttemptAt)}</dd></div>}
            {isRefreshable(s) && (
              <div><dt>{t('detail.nextUpdate')}</dt><dd>
                {next === undefined ? t('detail.nextUpdateOff') : next <= now ? t('detail.nextUpdateDue') : t('detail.nextUpdateWhen', { when: relativeFuture(next, t, now) })}
              </dd></div>
            )}
            {!isRefreshable(s) && !demo && cfg.interval === 'off' && <div><dt>{t('detail.nextUpdate')}</dt><dd>{t('detail.nextUpdateOff')}</dd></div>}
            {s.countries && s.countries.length > 0 && <div><dt>{t('detail.countries')}</dt><dd>{s.countries.map((c) => `${countryName(c.code)} (${formatNumber(c.count)})`).join(', ')}</dd></div>}
            {s.country && <div><dt>{t('detail.country')}</dt><dd>{t('detail.countrySetByYou', { country: countryName(s.country) })}</dd></div>}
            {!demo && s.epgStatus && (
              <div><dt>{t('detail.guide')}</dt><dd>
                {guideLine(s, t) || '—'}
                {s.epgErrorInfo ? ` — ${describeSourceError(s.epgErrorInfo, t)}` : s.epgError ? ` — ${s.epgError}` : ''}
                {s.epgMatchedCount !== undefined && <><br /><span className="nx-muted">{t('guide.status', { matched: formatNumber(s.epgMatchedCount), total: formatNumber(s.channelCount) })}</span></>}
              </dd></div>
            )}
            {s.account && (
              <div><dt>{t('detail.account')}</dt><dd>
                {accountLine(s, t)}
                {s.account.isTrial ? ` · ${t('detail.trial')}` : ''}
                {accountView(s)?.full && <><br /><span className="nx-muted">{t('account.full')}</span></>}
                {s.account.message && <><br /><span className="nx-muted">{t('detail.providerNotice', { message: s.account.message })}</span></>}
              </dd></div>
            )}
            <div><dt>{t('detail.authorisation')}</dt><dd>
              <strong>{t(`auth.${s.authorization.level}` as MessageKey)}</strong>
              {s.authorization.declaredAt && ` ${t('auth.declaredOn', { date: formatDate(s.authorization.declaredAt) })}`}
              <br /><span className="nx-muted">{s.authorization.level === 'verified' ? `${s.authorization.verifiedBy}: ${s.authorization.evidence}` : t(`auth.${s.authorization.level}Detail` as MessageKey)}</span>
            </dd></div>
          </dl>
          {s.authorization.level === 'unverified' && (
            <div className="stack-sm">
              <CheckField checked={attest} onChange={setAttest}>{t('auth.declareCheck')}</CheckField>
              <Button variant="secondary" disabled={!attest} onClick={() => void manager.update(s.id, { declaredAuthorized: true })}>{t('auth.record')}</Button>
            </div>
          )}
          {s.authorization.level === 'declared' && (
            <Button variant="ghost" onClick={() => void manager.update(s.id, { declaredAuthorized: false })}>{t('auth.withdraw')}</Button>
          )}
        </section>

        <NameForm key={`name-${s.id}`} source={s} />
        {!demo && s.type !== 'm3u-file' && <ConnectionForm key={`conn-${s.id}`} source={s} />}
        {!demo && <GuideSettings key={`guide-${s.id}`} source={s} />}

        <section className="source-page__section">
          {confirmRemove ? (
            <div className="source-alert">
              <p>{t('detail.removeConfirm', { name: s.name })}</p>
              <div className="row">
                <Button variant="secondary" onClick={() => setConfirmRemove(false)}>{t('common.cancel')}</Button>
                <Button variant="ghost" className="danger" icon="trash" onClick={() => void manager.remove(s.id).then(() => navigate('/sources', { replace: true }))}>{t('common.remove')}</Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" icon="trash" className="danger" onClick={() => setConfirmRemove(true)}>{t('detail.remove')}</Button>
          )}
        </section>
      </div>
    </div>
  );
}

function NameForm({ source: s }: { source: SourceRecord }) {
  const t = useT();
  const manager = useSourceManager()!;
  const [name, setName] = useState(s.name);
  const [country, setCountry] = useState(s.country ?? '');
  const countryOk = !country || /^[A-Za-z]{2}$/.test(country);
  const changed = name.trim() !== s.name || (country.toUpperCase() || undefined) !== s.country;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !countryOk || !changed) return;
    void manager.update(s.id, { name: name.trim(), country: country.toUpperCase() || undefined });
  };
  return (
    <form className="source-page__section form" onSubmit={submit}>
      <TextField label={t('add.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
      {s.type !== 'demo' && (
        <TextField label={t('add.country')} placeholder="PT" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)}
          error={countryOk ? undefined : t('add.countryError')} hint={t('add.countryHint')} />
      )}
      <Button type="submit" variant="secondary" disabled={!name.trim() || !countryOk || !changed}>{t('common.save')}</Button>
    </form>
  );
}

function ConnectionForm({ source: s }: { source: SourceRecord }) {
  const t = useT();
  const manager = useSourceManager()!;
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState<Note>();
  const missing = s.status === 'needs-credentials';
  const complete = s.type === 'xtream' ? server.trim() && username.trim() && password : url.trim();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!complete) return;
    try {
      await manager.updateConnection(s.id, s.type === 'xtream' ? { type: 'xtream', server, username, password } : { type: 'm3u-url', url });
      setPassword(''); setUrl('');
      setNote({ tone: 'ok', text: t('detail.connectionSaved') });
    } catch (err) {
      setNote({ tone: 'error', text: describeSourceError(err, t) });
    }
  };
  return (
    <details className="form__more source-page__section" open={missing}>
      <summary>{t('detail.connectionTitle')}</summary>
      <form className="form" onSubmit={(e) => void submit(e)} noValidate>
        {missing && <p className="source-warning" role="note">{t('sourceError.no-secret')}</p>}
        <p className="nx-caption nx-muted">{t('detail.connectionHint')}</p>
        {s.type === 'xtream' ? (<>
          <TextField label={t('add.server')} placeholder={s.displayHost ?? 'http://provider.example:8080'} inputMode="url" value={server} onChange={(e) => setServer(e.target.value)} />
          <TextField label={t('add.username')} value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" />
          <TextField label={t('add.password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </>) : (
          <TextField label={t('add.playlistUrl')} placeholder="https://…/playlist.m3u" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} hint={t('add.playlistUrlHint')} />
        )}
        {note && <p className={note.tone === 'error' ? 'source-warning' : 'nx-caption'} role={note.tone === 'error' ? 'alert' : 'status'}>{note.text}</p>}
        <Button type="submit" variant="secondary" disabled={!complete}>{t('detail.saveConnection')}</Button>
      </form>
    </details>
  );
}

function GuideSettings({ source: s }: { source: SourceRecord }) {
  const t = useT();
  const manager = useSourceManager()!;
  const [mode, setMode] = useState<GuideMode>(s.settings?.guideMode ?? 'auto');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState<Note>();
  useEffect(() => {
    let alive = true;
    manager.guideUrl(s.id).then((u) => { if (alive && u) setUrl(u); }, () => undefined);
    return () => { alive = false; };
  }, [manager, s.id]);
  // Quick repeated presses (remote) build on the last value asked for, not on a stored value not yet re-read.
  const pendingShift = useRef<number | undefined>(undefined);
  const stored = s.settings?.epgTimeShiftMinutes ?? 0;
  useEffect(() => { if (pendingShift.current === stored) pendingShift.current = undefined; }, [stored]);
  const shift = pendingShift.current ?? stored;
  const setShift = (m: number) => {
    const next = Math.max(-EPG_SHIFT_LIMIT_MINUTES, Math.min(EPG_SHIFT_LIMIT_MINUTES, m));
    pendingShift.current = next;
    manager.updateGuide(s.id, { epgTimeShiftMinutes: next }).catch(() => { if (pendingShift.current === next) pendingShift.current = undefined; });
  };
  const autoLabel = s.type === 'xtream' ? t('guide.modeAutoXtream') : s.type === 'm3u-file' ? t('guide.modeAutoFile') : t('guide.modeAutoM3u');
  const save = async () => {
    try {
      await manager.updateGuide(s.id, { guideMode: mode, ...(mode === 'custom' ? { epgUrl: url } : {}) });
      setNote({ tone: 'ok', text: t('guide.saved') });
    } catch (e) {
      setNote({ tone: 'error', text: describeSourceError(e, t) });
    }
  };
  const shiftText = shift === 0 ? t('guide.shiftNone') : t('guide.shiftValue', { value: `${shift > 0 ? '+' : '−'}${formatNumber(Math.abs(shift) / 60)}` });
  return (
    <section className="source-page__section" aria-labelledby="sd-guide">
      <h2 id="sd-guide" className="nx-overline">{t('guide.settings')}</h2>
      {s.epgSyncAt && <p className="nx-caption nx-muted">{t('guide.lastDownload', { date: formatDateTime(s.epgSyncAt) })}</p>}
      <OptionList label={t('guide.mode')} value={mode} onChange={(m) => { setMode(m); setNote(undefined); }}
        options={[{ value: 'auto', label: autoLabel }, { value: 'custom', label: t('guide.modeCustom') }, { value: 'none', label: t('guide.modeNone') }]} />
      {mode === 'custom' && (
        <TextField label={t('guide.url')} placeholder="https://…/guide.xml.gz" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} hint={t('guide.urlHint')} />
      )}
      {note && <p className={note.tone === 'error' ? 'source-warning' : 'nx-caption'} role={note.tone === 'error' ? 'alert' : 'status'}>{note.text}</p>}
      <Button variant="secondary" disabled={mode === 'custom' && !url.trim()} onClick={() => void save()}>{t('guide.save')}</Button>

      <div className="source-page__shift" role="group" aria-labelledby="sd-shift">
        <h3 id="sd-shift" className="nx-title3">{t('guide.shift')}</h3>
        <p className="nx-caption nx-muted">{t('guide.shiftHint')}</p>
        <div className="source-page__stepper">
          <IconButton icon="prev" label={t('guide.shiftEarlier')} disabled={shift <= -EPG_SHIFT_LIMIT_MINUTES} onClick={() => setShift((pendingShift.current ?? shift) - EPG_SHIFT_STEP_MINUTES)} />
          <output className="source-page__shift-value" aria-live="polite">{shiftText}</output>
          <IconButton icon="next" label={t('guide.shiftLater')} disabled={shift >= EPG_SHIFT_LIMIT_MINUTES} onClick={() => setShift((pendingShift.current ?? shift) + EPG_SHIFT_STEP_MINUTES)} />
          <Button variant="ghost" disabled={shift === 0} onClick={() => setShift(0)}>{t('guide.shiftNone')}</Button>
        </div>
      </div>
    </section>
  );
}
