import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { EPG_SHIFT_LIMIT_MINUTES, EPG_SHIFT_STEP_MINUTES, canSync, countryName, type GuideMode, type SourceRecord } from '@nexus/core';
import { Badge, Button, CheckField, Icon, IconButton, OptionList, Spinner } from '@nexus/ui';
import { useRefreshScheduler, useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import {
  STATUS_TONE, accountLine, accountView, describeSourceError, faultMessage, guideLine, recordError, relativeFuture, sourceErrorAdvice, statusLabel, typeLabel,
} from '../sources/text';
import { isRefreshable, nextUpdateAt, useRefreshProgress, useRefreshSettings } from '../state/refresh';
import { formatDate, formatDateTime, formatNumber, useT, type MessageKey } from '../i18n';
import { ActionBar, DestructiveRow, FactList, FormField, Notice, SettingsPage, SettingsRow, SettingsSection, SettingsState, ToggleRow } from './settings/SettingsKit';
import { countryProblem, fieldMessage, httpUrlProblem, serverProblem } from './settings/settingsModel';
import { maskCredentials as mask } from './settings/maskCredentials';
import './SourceDetail.css';

type Note = { tone: 'ok' | 'error'; text: string; advice?: string };

/**
 * One source (/sources/:id), Module 9 look. TV: the source at a glance on the left (status, on/off, counts, the
 * provider account as the provider reported it, actions); details, name, connection, guide and removal on the right.
 * Phones: the same blocks in one column. Every name, address and message goes through the credential mask; the
 * connection fields always start empty (the stored password is never shown).
 */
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
  const [attest, setAttest] = useState(false);
  const s = sources?.find((x) => x.id === id);
  // A refresh disables the update rows, and "Cancel" exists only while it runs, so the row the remote was on goes away
  // at both ends: when focus was on one of these rows, it moves to Cancel while the refresh runs and back after.
  const actionsFocus = useRef<string | null>(null);
  const busy = !!s && ((progress.running && progress.currentId === s.id) || !!manager?.isSyncing(s.id));
  useLayoutEffect(() => {
    const from = actionsFocus.current;
    if (!from) return;
    const active = document.activeElement as HTMLButtonElement | null;
    if (!active || active === document.body || !active.isConnected || active.disabled) {
      const row = (a: string) => document.querySelector<HTMLElement>(`[data-sd-action="${a}"]:not(:disabled)`);
      (busy ? row('cancel') : row(from) ?? row('update'))?.focus();
    }
    if (!busy) actionsFocus.current = null;
  }, [busy]);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/sources'));
  const page = (body: ReactNode, title?: string) => (
    <SettingsPage title={title ?? t('detail.title')} onBack={back} width="wide" className="source-page">{body}</SettingsPage>
  );
  if (!manager) return page(<SettingsState kind="empty" title={t('sources.notAvailable')} />);
  if (error && !sources) return page(<SettingsState kind="error" title={t('sources.storageError')} message={mask(error.message)} onRetry={reload} />);
  if (!sources) return page(<SettingsState kind="loading" />);
  if (!s) return page(<SettingsState kind="empty" title={t('detail.notFound')} action={<Button onClick={() => navigate('/sources', { replace: true })}>{t('sources.title')}</Button>} />);

  const running = busy;
  const runningGuideOnly = running && !!progress.guideOnly;
  const demo = s.type === 'demo';
  const syncable = canSync(s.authorization) && s.status !== 'needs-credentials';
  const name = mask(s.name);

  const update = async (guideOnly: boolean) => {
    actionsFocus.current = (document.activeElement as HTMLElement | null)?.closest('[data-sd-action]')?.getAttribute('data-sd-action') ?? null;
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
        setNote({ tone: 'error', text: mask(`${faultMessage(e, t)} ${describeSourceError(e, t)}`), advice: sourceErrorAdvice(e, t) });
      }
    } catch (e) {
      setNote({ tone: 'error', text: mask(`${faultMessage(e, t)} ${describeSourceError(e, t)}`), advice: sourceErrorAdvice(e, t) });
    }
  };

  const next = nextUpdateAt(s, cfg);
  const now = Date.now();
  const storedError = s.status === 'error' && !note ? s.errorInfo ?? s.error : undefined;
  const path = `/sources/${encodeURIComponent(s.id)}`;
  const acc = accountView(s, now);
  const matched = s.epgMatchedCount !== undefined && s.channelCount ? Math.round((s.epgMatchedCount / s.channelCount) * 100) : undefined;

  const facts = [
    { key: 'type', label: t('detail.type'), value: typeLabel(s, t) },
    ...(s.displayHost ? [{ key: 'server', label: t('detail.server'), value: mask(s.displayHost) }] : []),
    ...(s.transport ? [{ key: 'conn', label: t('detail.connection'), value: s.transport === 'https' ? t('detail.https') : <span className="src-warning">{t('detail.http')}</span> }] : []),
    { key: 'status', label: t('detail.status'), value: statusLabel(s, t) },
    ...(!demo ? [{ key: 'channels', label: t('detail.channels'), value: formatNumber(s.channelCount) }] : []),
    ...(s.vodCount ? [{ key: 'vod', label: t('detail.vod'), value: formatNumber(s.vodCount) }] : []),
    ...(!demo && s.epgProgrammeCount !== undefined ? [{ key: 'prog', label: t('detail.programmes'), value: formatNumber(s.epgProgrammeCount) }] : []),
    ...(demo ? [{ key: 'content', label: t('detail.content'), value: t('detail.demoContent') }] : []),
    ...(s.lastSyncAt ? [{ key: 'last', label: t('detail.lastSync'), value: formatDateTime(s.lastSyncAt) }] : []),
    ...(s.lastAttemptAt && s.status === 'error' ? [{ key: 'attempt', label: t('detail.lastAttempt'), value: formatDateTime(s.lastAttemptAt) }] : []),
    ...(isRefreshable(s) ? [{ key: 'next', label: t('detail.nextUpdate'), value: next === undefined ? t('detail.nextUpdateOff') : next <= now ? t('detail.nextUpdateDue') : t('detail.nextUpdateWhen', { when: relativeFuture(next, t, now) }) }] : []),
    ...(!isRefreshable(s) && !demo && cfg.interval === 'off' ? [{ key: 'next-off', label: t('detail.nextUpdate'), value: t('detail.nextUpdateOff') }] : []),
    ...(s.countries && s.countries.length > 0 ? [{ key: 'countries', label: t('detail.countries'), value: s.countries.map((c) => `${countryName(c.code)} (${formatNumber(c.count)})`).join(', ') }] : []),
    ...(s.country ? [{ key: 'country', label: t('detail.country'), value: t('detail.countrySetByYou', { country: countryName(s.country) }) }] : []),
    ...(!demo && s.epgStatus ? [{
      key: 'guide', label: t('detail.guide'), value: (<>
        {guideLine(s, t) || '—'}
        {s.epgErrorInfo ? ` — ${mask(describeSourceError(s.epgErrorInfo, t))}` : s.epgError ? ` — ${mask(s.epgError)}` : ''}
        {s.epgMatchedCount !== undefined && <><br /><span className="nx-muted">{t('guide.status', { matched: formatNumber(s.epgMatchedCount), total: formatNumber(s.channelCount) })}</span></>}
      </>),
    }] : []),
    {
      key: 'auth', label: t('detail.authorisation'), value: (<>
        <strong>{t(`auth.${s.authorization.level}` as MessageKey)}</strong>
        {s.authorization.declaredAt && ` ${t('auth.declaredOn', { date: formatDate(s.authorization.declaredAt) })}`}
        <br /><span className="nx-muted">{s.authorization.level === 'verified' ? mask(`${s.authorization.verifiedBy}: ${s.authorization.evidence}`) : t(`auth.${s.authorization.level}Detail` as MessageKey)}</span>
      </>),
    },
  ];

  return page(
    <div className="src-detail">
      <div className="src-detail__side">
        <div className="set-group">
          <div className="src-hero">
            <span className="src-hero__icon" aria-hidden="true"><Icon name={demo ? 'sparkle' : 'server'} size={24} /></span>
            <span className="src-hero__text">
              <span className="src-hero__name">{name}</span>
              <span className="src-hero__status">
                {running ? <Spinner size={14} /> : <Badge tone={STATUS_TONE[s.status]}>{statusLabel(s, t)}</Badge>}
                <span>{typeLabel(s, t)}{s.displayHost ? ` · ${mask(s.displayHost)}` : ''}</span>
              </span>
            </span>
          </div>
          <ToggleRow icon="live" label={t('detail.enabled')} checked={s.enabled} onChange={(v) => void manager.update(s.id, { enabled: v })} />
          {!demo && (
            <div className="src-stats" aria-label={t('detail.facts')}>
              <span className="src-stat"><span className="src-stat__value">{formatNumber(s.channelCount)}</span><span className="src-stat__label">{t('detail.channels')}</span></span>
              {!!s.vodCount && <span className="src-stat"><span className="src-stat__value">{formatNumber(s.vodCount)}</span><span className="src-stat__label">{t('detail.vod')}</span></span>}
              {s.epgProgrammeCount !== undefined && <span className="src-stat"><span className="src-stat__value">{formatNumber(s.epgProgrammeCount)}</span><span className="src-stat__label">{t('detail.programmes')}</span></span>}
              {matched !== undefined && <span className="src-stat"><span className="src-stat__value">{matched}%</span><span className="src-stat__label">{t('sourcesUi.guideCoverage')}</span></span>}
            </div>
          )}
        </div>

        {s.account && acc && (
          <SettingsSection title={t('detail.account')}>
            <SettingsRow icon="user" label={acc.state === 'active' ? t('account.active') : acc.state === 'expired' ? t('account.expired') : t('account.status', { status: mask(acc.status.slice(0, 40)) })}
              tone={acc.state === 'expired' ? 'danger' : 'accent'}
              value={s.account.isTrial ? t('detail.trial') : undefined}
              description={mask(accountLine(s, t, now)?.split(' · ').slice(1).join(' · ')) || undefined} />
            {acc.full && <div className="set-pad"><Notice tone="warn">{t('account.full')}</Notice></div>}
            {s.account.message && <div className="set-pad"><Notice tone="info">{t('detail.providerNotice', { message: mask(s.account.message) })}</Notice></div>}
          </SettingsSection>
        )}

        <SettingsSection title={t('detail.actions')} id="sd-actions">
          {!demo && (<>
            <SettingsRow icon="refresh" label={t('detail.updateNow')} ariaLabel={t('detail.updateNow')} disabled={!syncable || running} chevron={false}
              value={running && !runningGuideOnly ? <Spinner size={16} /> : undefined} onClick={() => void update(false)} data={{ 'data-sd-action': 'update' }} />
            {s.settings?.guideMode !== 'none' && (
              <SettingsRow icon="guide" label={t('detail.updateGuide')} ariaLabel={t('detail.updateGuide')} disabled={!syncable || running || !s.lastSyncAt} chevron={false}
                value={runningGuideOnly ? <Spinner size={16} /> : undefined} onClick={() => void update(true)} data={{ 'data-sd-action': 'guide' }} />
            )}
            {running && scheduler && <SettingsRow icon="close" label={t('detail.cancel')} ariaLabel={t('detail.cancel')} chevron={false} onClick={() => scheduler.cancel()} data={{ 'data-sd-action': 'cancel' }} />}
            <SettingsRow icon="sparkle" label={t('detail.test')} ariaLabel={t('detail.test')} onClick={() => navigate(`${path}/diagnostics`)} />
          </>)}
          <SettingsRow icon="grid" label={t('detail.manage')} ariaLabel={t('detail.manage')} onClick={() => navigate(`${path}/manage`)} />
          {!demo && <SettingsRow icon="link" label={t('detail.mapping')} ariaLabel={t('detail.mapping')} onClick={() => navigate(`${path}/epg`)} />}
          {running && progress.phase && <p className="set-pad set-count" role="status">{t(`updates.phase.${progress.phase}` as MessageKey)}…</p>}
        </SettingsSection>
      </div>

      <div className="src-detail__main">
        {storedError !== undefined && (
          <Notice tone="error" role="alert" title={s.errorInfo ? faultMessage(s.errorInfo, t) : undefined}>
            <p className={s.errorInfo ? 'set-notice__muted' : undefined}>{mask(recordError(s, t))}</p>
            {sourceErrorAdvice(s.errorInfo, t) && <p className="set-notice__muted">{sourceErrorAdvice(s.errorInfo, t)}</p>}
            {s.lastSyncAt && <p className="set-notice__muted">{t('sourceError.keptData')} {t('detail.keptSince', { date: formatDateTime(s.lastSyncAt) })}</p>}
          </Notice>
        )}
        {note && (
          <Notice tone={note.tone === 'error' ? 'error' : 'ok'} role={note.tone === 'error' ? 'alert' : 'status'}>
            <p>{note.text}</p>
            {note.advice && <p className="set-notice__muted">{note.advice}</p>}
          </Notice>
        )}

        <SettingsSection title={t('detail.facts')} id="sd-facts">
          <FactList items={facts} />
          {s.authorization.level === 'unverified' && (
            <div className="set-pad set-form">
              <CheckField checked={attest} onChange={setAttest}>{t('auth.declareCheck')}</CheckField>
              <ActionBar><Button variant="secondary" disabled={!attest} onClick={() => void manager.update(s.id, { declaredAuthorized: true })}>{t('auth.record')}</Button></ActionBar>
            </div>
          )}
          {s.authorization.level === 'declared' && (
            <div className="set-pad"><Button variant="ghost" onClick={() => void manager.update(s.id, { declaredAuthorized: false })}>{t('auth.withdraw')}</Button></div>
          )}
        </SettingsSection>

        <NameForm key={`name-${s.id}`} source={s} />
        {!demo && s.type !== 'm3u-file' && <ConnectionForm key={`conn-${s.id}`} source={s} />}
        {!demo && <GuideSettings key={`guide-${s.id}`} source={s} />}

        <SettingsSection title={t('sourcesUi.dangerTitle')}>
          <DestructiveRow label={t('detail.remove')} description={t('sourcesUi.removeHint')} confirmTitle={t('detail.remove')}
            confirmMessage={t('detail.removeConfirm', { name })} confirmLabel={t('common.remove')}
            onConfirm={() => manager.remove(s.id).then(() => navigate('/sources', { replace: true }))} />
        </SettingsSection>
      </div>
    </div>,
    name,
  );
}

function NameForm({ source: s }: { source: SourceRecord }) {
  const t = useT();
  const manager = useSourceManager()!;
  // A name holding a pasted address is shown (and kept, if saved) without its credentials.
  const shownName = mask(s.name);
  const [name, setName] = useState(shownName);
  const [country, setCountry] = useState(s.country ?? '');
  const [saved, setSaved] = useState(false);
  const countryOk = !countryProblem(country);
  const changed = name.trim() !== shownName || (country.toUpperCase() || undefined) !== s.country;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !countryOk || !changed) return;
    void manager.update(s.id, { name: name.trim(), country: country.toUpperCase() || undefined }).then(() => setSaved(true));
  };
  return (
    <SettingsSection title={t('sourcesUi.nameTitle')}>
      <form className="set-form" onSubmit={submit}>
        <FormField label={t('add.name')} value={name} onChange={(v) => { setName(v); setSaved(false); }} maxLength={60}
          validate={(v) => (v.trim() ? undefined : t('sourceForm.required'))} />
        {s.type !== 'demo' && (
          <FormField label={t('add.country')} placeholder="PT" maxLength={2} value={country} onChange={(v) => { setCountry(v); setSaved(false); }}
            error={countryOk ? undefined : t('add.countryError')} hint={t('add.countryHint')} />
        )}
        <ActionBar>
          <Button type="submit" variant="secondary" disabled={!name.trim() || !countryOk || !changed}>{t('common.save')}</Button>
          {saved && !changed && <span className="set-count" role="status">{t('sourcesUi.saved')}</span>}
        </ActionBar>
      </form>
    </SettingsSection>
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
      setNote({ tone: 'error', text: mask(describeSourceError(err, t)) });
    }
  };
  return (
    <section className="set-section" aria-label={t('detail.connectionTitle')}>
      <details className="set-details" open={missing}>
        <summary className="set-details__summary"><Icon name="lock" size={18} /><span>{t('detail.connectionTitle')}</span><Icon name="chevronRight" size={16} className="set-details__chevron" /></summary>
        <form className="set-form set-details__body" onSubmit={(e) => void submit(e)} noValidate>
          {missing && <Notice tone="warn" role="note">{t('sourceError.no-secret')}</Notice>}
          <p className="set-section__desc">{t('detail.connectionHint')}</p>
          {s.type === 'xtream' ? (<>
            <FormField label={t('add.server')} placeholder={s.displayHost ? mask(s.displayHost) : 'http://provider.example:8080'} inputMode="url" value={server} onChange={setServer}
              validate={(v) => (v.trim() ? fieldMessage(serverProblem(v), t, 'server') : undefined)} />
            <FormField label={t('add.username')} value={username} onChange={setUsername} autoCapitalize="none" />
            <FormField label={t('add.password')} type="password" value={password} onChange={setPassword} autoComplete="new-password"
              reveal={{ show: t('add.showPassword'), hide: t('add.hidePassword') }} />
          </>) : (
            <FormField label={t('add.playlistUrl')} placeholder="https://…/playlist.m3u" inputMode="url" value={url} onChange={setUrl} hint={t('add.playlistUrlHint')}
              validate={(v) => fieldMessage(httpUrlProblem(v, false), t)} />
          )}
          {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'} role={note.tone === 'error' ? 'alert' : 'status'}>{note.text}</Notice>}
          <ActionBar><Button type="submit" variant="secondary" disabled={!complete}>{t('detail.saveConnection')}</Button></ActionBar>
        </form>
      </details>
    </section>
  );
}

function GuideSettings({ source: s }: { source: SourceRecord }) {
  const t = useT();
  const manager = useSourceManager()!;
  const [mode, setMode] = useState<GuideMode>(s.settings?.guideMode ?? 'auto');
  const [url, setUrl] = useState('');
  // The stored address may hold a token: it is shown masked and never put in the field (type a new one to change it).
  const [stored, setStored] = useState<string>();
  const [note, setNote] = useState<Note>();
  useEffect(() => {
    let alive = true;
    manager.guideUrl(s.id).then((u) => { if (alive) setStored(u || undefined); }, () => undefined);
    return () => { alive = false; };
  }, [manager, s.id, s.settings?.guideMode]);
  // Quick repeated presses (remote) build on the last value asked for, not on a stored value not yet re-read.
  const pendingShift = useRef<number | undefined>(undefined);
  const storedShift = s.settings?.epgTimeShiftMinutes ?? 0;
  useEffect(() => { if (pendingShift.current === storedShift) pendingShift.current = undefined; }, [storedShift]);
  const shift = pendingShift.current ?? storedShift;
  const setShift = (m: number) => {
    const next = Math.max(-EPG_SHIFT_LIMIT_MINUTES, Math.min(EPG_SHIFT_LIMIT_MINUTES, m));
    pendingShift.current = next;
    manager.updateGuide(s.id, { epgTimeShiftMinutes: next }).catch(() => { if (pendingShift.current === next) pendingShift.current = undefined; });
  };
  const autoLabel = s.type === 'xtream' ? t('guide.modeAutoXtream') : s.type === 'm3u-file' ? t('guide.modeAutoFile') : t('guide.modeAutoM3u');
  const save = async () => {
    try {
      await manager.updateGuide(s.id, { guideMode: mode, ...(mode === 'custom' && url.trim() ? { epgUrl: url } : {}) });
      setNote({ tone: 'ok', text: t('guide.saved') });
      if (url.trim()) { setStored(url.trim()); setUrl(''); }
    } catch (e) {
      setNote({ tone: 'error', text: mask(describeSourceError(e, t)) });
    }
  };
  const shiftText = shift === 0 ? t('guide.shiftNone') : t('guide.shiftValue', { value: `${shift > 0 ? '+' : '−'}${formatNumber(Math.abs(shift) / 60)}` });
  return (
    <SettingsSection title={t('guide.settings')} id="sd-guide" description={s.epgSyncAt ? t('guide.lastDownload', { date: formatDateTime(s.epgSyncAt) }) : undefined}>
      <OptionList label={t('guide.mode')} value={mode} onChange={(m) => { setMode(m); setNote(undefined); }}
        options={[{ value: 'auto', label: autoLabel }, { value: 'custom', label: t('guide.modeCustom') }, { value: 'none', label: t('guide.modeNone') }]} />
      <div className="set-pad set-form">
        {mode === 'custom' && (
          <FormField label={t('guide.url')} placeholder="https://…/guide.xml.gz" inputMode="url" value={url} onChange={setUrl}
            hint={stored ? t('sourcesUi.guideStored', { url: mask(stored) }) : t('guide.urlHint')}
            validate={(v) => fieldMessage(httpUrlProblem(v, false), t)} />
        )}
        {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'} role={note.tone === 'error' ? 'alert' : 'status'}>{note.text}</Notice>}
        <ActionBar><Button variant="secondary" disabled={mode === 'custom' && !url.trim() && !stored} onClick={() => void save()}>{t('guide.save')}</Button></ActionBar>
      </div>
      <div className="source-page__shift" role="group" aria-labelledby="sd-shift">
        <SettingsRow icon="clock" label={<span id="sd-shift">{t('guide.shift')}</span>} description={t('guide.shiftHint')} />
        <div className="src-shift">
          <IconButton icon="prev" label={t('guide.shiftEarlier')} disabled={shift <= -EPG_SHIFT_LIMIT_MINUTES} onClick={() => setShift((pendingShift.current ?? shift) - EPG_SHIFT_STEP_MINUTES)} />
          <output className="src-shift__value" aria-live="polite">{shiftText}</output>
          <IconButton icon="next" label={t('guide.shiftLater')} disabled={shift >= EPG_SHIFT_LIMIT_MINUTES} onClick={() => setShift((pendingShift.current ?? shift) + EPG_SHIFT_STEP_MINUTES)} />
          <Button variant="ghost" disabled={shift === 0} onClick={() => setShift(0)}>{t('guide.shiftNone')}</Button>
        </div>
      </div>
    </SettingsSection>
  );
}
