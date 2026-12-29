import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { type SourceRecord, type SourceSecret, type Verdict, type VerdictCategory } from '@nexus/core';
import { Badge, Button, Spinner } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import { describeSourceError, typeLabel, type Translate } from '../sources/text';
import { STEP_ORDER, buildReport, runDiagnostics, type DiagnosticRun, type StepId, type StepState } from '../state/diagnostics';
import { nativeBridge } from '../native/bridge';
import { formatDate, formatDateTime, formatNumber, useT, type MessageKey } from '../i18n';
import { ActionBar, Notice, SettingsPage, SettingsSection, SettingsState, ToggleRow } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
import './Diagnostics.css';

const TONE: Record<StepState, 'gold' | 'neutral' | 'live' | 'demo'> = { pending: 'demo', running: 'gold', ok: 'neutral', warn: 'gold', fail: 'live', skipped: 'demo' };
const CATEGORIES: readonly VerdictCategory[] = ['connectivity', 'auth', 'provider', 'playlist', 'player', 'inconclusive'];
const PLAYABLE = new Set(['hls', 'ts', 'other-media']);

/** Translated detail lines of one checklist step. */
export function stepDetail(id: StepId, run: DiagnosticRun, t: Translate): string[] {
  const state = run.steps[id];
  if (state === 'pending' || state === 'running') return [];
  switch (id) {
    case 'server': {
      const l = run.latency;
      if (!l) return [];
      if (!l.samples.length) return [t('diag.noAnswer')];
      return [t('diag.latency', { ms: formatNumber(Math.round(l.medianMs ?? 0)), n: l.samples.length }), ...(l.status ? [t('diag.httpStatus', { status: l.status })] : [])];
    }
    case 'login': {
      const a = run.login;
      if (!a) return [];
      if (!a.ok) return [describeSourceError(a.info ?? { code: a.error ?? 'unknown', reason: 'unknown', message: t('sourceError.unknown') }, t)];
      return [
        t('diag.accountOk', { status: a.status ?? '' }),
        a.expiresAt ? t('diag.accountExpires', { date: formatDate(a.expiresAt) }) : t('diag.accountNoExpiry'),
        ...(a.maxConnections ? [t('diag.accountConnections', { active: a.activeConnections ?? 0, max: a.maxConnections })] : []),
      ];
    }
    case 'playlist': {
      const p = run.playlist;
      if (!p) return [];
      if (p.from === 'file') return [t('diag.fromFile')];
      const out = p.ok ? [] : [describeSourceError(p.info ?? { code: p.error ?? 'unknown', reason: 'unknown', message: t('sourceError.unknown') }, t)];
      if (p.from === 'stored') out.push(t('diag.fromLastSync'));
      return out;
    }
    case 'channels': {
      const st = run.stats;
      if (!st) return [];
      return [
        t('diag.channelsTotal', { count: st.total }),
        ...(st.withoutHttpUrl ? [t('diag.channelsNoUrl', { count: st.withoutHttpUrl })] : []),
        ...(st.unsupportedScheme ? [t('diag.channelsUnsupported', { count: st.unsupportedScheme })] : []),
        ...(st.duplicates ? [t('diag.channelsDuplicates', { count: st.duplicates })] : []),
      ];
    }
    case 'streams': {
      const tested = (run.probes ?? []).filter((p) => p.outcome !== 'unsupported-scheme');
      return run.probes ? [t('diag.streamsSummary', { ok: tested.filter((p) => PLAYABLE.has(p.outcome)).length, total: tested.length })] : [];
    }
    case 'epg': {
      const e = run.epg;
      if (!e) return [];
      if (!e.configured && !e.programmes) return [t('diag.epgNone')];
      const out: string[] = [];
      if (e.reachable !== undefined) out.push(`${e.reachable ? t('diag.epgReachable') : t('diag.epgUnreachable')}${e.status ? ` (${t('diag.httpStatus', { status: e.status })})` : ''}`);
      if (e.programmes !== undefined) out.push(t('diag.epgStored', { programmes: formatNumber(e.programmes), percent: Math.round(e.matchedPercent ?? 0), now: formatNumber(e.matchedWithNow ?? 0) }));
      return out;
    }
    case 'lastSync':
      return [run.lastSyncAt ? t('diag.lastSyncAt', { date: formatDateTime(run.lastSyncAt) }) : t('diag.lastSyncNever')];
  }
}

export const verdictText = (v: Verdict, t: Translate) => t(`diag.v.${v.code}` as MessageKey, v.params);

/** The plain-text report lines (translated; redaction happens in buildReport). */
export function reportLines(run: DiagnosticRun, s: SourceRecord, t: Translate, version: string): string[] {
  const lines = [
    t('diag.reportTitle'),
    t('diag.reportApp', { version }),
    t('diag.reportTime', { date: formatDateTime(run.startedAt) }),
    t('diag.reportSource', { name: s.name, type: typeLabel(s, t) }),
    ...(s.displayHost ? [t('diag.reportServer', { host: s.displayHost })] : []),
    '',
    `== ${t('diag.checklist')} ==`,
  ];
  for (const id of STEP_ORDER) {
    lines.push(`[${t(`diag.state.${run.steps[id]}` as MessageKey)}] ${t(`diag.step.${id}` as MessageKey)}`);
    for (const d of stepDetail(id, run, t)) lines.push(`    ${d}`);
    if (id === 'streams') for (const p of run.probes ?? []) lines.push(`    - ${p.name} (${p.group || '—'}): ${t(`diag.outcome.${p.outcome}` as MessageKey)}${p.status ? ` · HTTP ${p.status}` : ''}${p.ms !== undefined ? ` · ${p.ms} ms` : ''}`);
  }
  lines.push('', `== ${t('diag.verdicts')} ==`);
  if (run.cancelled) lines.push(t('diag.cancelled'));
  else if (!run.verdicts?.length) lines.push(t('diag.noProblems'));
  for (const v of run.verdicts ?? []) lines.push(`- ${t(`diag.cat.${v.category}` as MessageKey)}: ${verdictText(v, t)}`);
  return lines;
}

/** "Test my list" (/sources/:id/diagnostics): live checklist, verdicts and a redacted report. */
export function Diagnostics() {
  const t = useT();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const manager = useSourceManager();
  const { sources } = useSources();
  const s = sources?.find((x) => x.id === id);
  const [run, setRun] = useState<DiagnosticRun>();
  const [hideHost, setHideHost] = useState(false);
  const [note, setNote] = useState<string>();
  const ctrl = useRef<AbortController | undefined>(undefined);
  const secret = useRef<SourceSecret | undefined>(undefined);
  useEffect(() => () => ctrl.current?.abort(), []);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(`/sources/${encodeURIComponent(id)}`));
  const page = (body: ReactNode) => (
    <SettingsPage title={t('diag.title')} subtitle={s ? maskCredentials(s.name) : undefined} onBack={back} width="wide" className="diag-page">{body}</SettingsPage>
  );
  if (!manager) return page(<SettingsState kind="empty" title={t('sources.notAvailable')} />);
  if (!sources) return page(<SettingsState kind="loading" />);
  if (!s) return page(<SettingsState kind="empty" title={t('detail.notFound')} />);

  const start = async () => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setNote(undefined);
    secret.current = await manager.connectionFor(s.id).catch(() => undefined);
    await runDiagnostics(manager, s.id, { signal: c.signal, online: typeof navigator === 'undefined' ? undefined : navigator.onLine, onUpdate: setRun });
  };
  const version = nativeBridge()?.version?.() ?? __APP_VERSION__;
  // Redacted by buildReport (the source's own secrets, every address); the shared mask runs over it as well.
  const report = () => (run ? maskCredentials(buildReport(run, { source: s, secret: secret.current, hideHost, appVersion: version, lines: (r) => reportLines(r, s, t, version) })) : '');
  const fileName = `nexus-report-${new Date(run?.startedAt ?? Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;

  const copy = async () => {
    try { await navigator.clipboard.writeText(report()); setNote(t('diag.copied')); } catch { setNote(t('diag.copyFailed')); }
  };
  const share = async () => {
    const text = report();
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: t('diag.reportTitle'), text }); return; } catch (e) { if ((e as Error)?.name === 'AbortError') return; }
    }
    await copy();
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([report()], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const byCategory = CATEGORIES.map((c) => [c, (run?.verdicts ?? []).filter((v) => v.category === c)] as const).filter(([, v]) => v.length > 0);

  return page(<>
    <Notice tone="info">{t('diag.intro')}</Notice>
    <ActionBar>
      {run?.running ? (
        <Button variant="secondary" icon="close" onClick={() => ctrl.current?.abort()}>{t('diag.cancel')}</Button>
      ) : (
        <Button icon="sparkle" onClick={() => void start()}>{run ? t('diag.again') : t('diag.start')}</Button>
      )}
    </ActionBar>

    {run && (
      <div className="set-columns diag">
        <SettingsSection id="diag-checklist" title={t('diag.checklist')}>
          <ol className="diag__steps" aria-live="polite">
            {STEP_ORDER.map((sid) => (
              <li key={sid} className={`diag-step is-${run.steps[sid]}`}>
                <span className="diag-step__head">
                  <strong>{t(`diag.step.${sid}` as MessageKey)}</strong>
                  {run.steps[sid] === 'running' ? <Spinner size={16} label={t('diag.state.running')} /> : <Badge tone={TONE[run.steps[sid]]}>{t(`diag.state.${run.steps[sid]}` as MessageKey)}</Badge>}
                </span>
                {stepDetail(sid, run, t).map((d, i) => <span key={i} className="diag-step__detail">{maskCredentials(d)}</span>)}
                {sid === 'streams' && run.probes && run.probes.length > 0 && (
                  <ul className="diag__probes">
                    {run.probes.map((p, i) => (
                      <li key={i}><span className="diag__probe-name">{p.name}</span><span className={PLAYABLE.has(p.outcome) ? 'diag__ok' : 'diag__bad'}>{t(`diag.outcome.${p.outcome}` as MessageKey)}{p.status && !PLAYABLE.has(p.outcome) ? ` · ${p.status}` : ''}</span></li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </SettingsSection>

        <div className="diag__side">
          {!run.running && (
            <SettingsSection id="diag-verdicts" title={t('diag.verdicts')}>
              {run.cancelled ? <p className="set-pad" role="status">{t('diag.cancelled')}</p>
                : byCategory.length === 0 ? <p role="status" className="set-pad diag__good">{t('diag.noProblems')}</p>
                : byCategory.map(([c, list]) => (
                  <div key={c} className="diag-verdict">
                    <h3 className="diag-verdict__title">{t(`diag.cat.${c}` as MessageKey)}</h3>
                    <ul>{list.map((v, i) => <li key={i} className={`is-${v.severity}`}>{maskCredentials(verdictText(v, t))}</li>)}</ul>
                  </div>
                ))}
            </SettingsSection>
          )}

          {!run.running && (
            <SettingsSection id="diag-report" title={t('diag.report')} description={t('diag.reportRedacted')}>
              <ToggleRow icon="lock" label={t('diag.hideHost')} checked={hideHost} onChange={setHideHost} />
              <div className="set-pad set-form">
                <ActionBar>
                  <Button variant="secondary" onClick={() => void copy()}>{t('diag.copy')}</Button>
                  <Button variant="secondary" onClick={() => void share()}>{t('diag.share')}</Button>
                  <Button variant="secondary" icon="upload" onClick={download}>{t('diag.download')}</Button>
                </ActionBar>
                {note && <p className="set-count" role="status">{note}</p>}
                <pre className="diag__preview" aria-label={t('diag.report')}>{report()}</pre>
              </div>
            </SettingsSection>
          )}
        </div>
      </div>
    )}
  </>);
}
