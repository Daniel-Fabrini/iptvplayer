import { useNavigate } from 'react-router-dom';
import { AppBar, Button, IconButton, OptionList, ProgressBar, StateView, Switch } from '@nexus/ui';
import { useRefreshScheduler } from '../data/DataContext';
import { useSources } from '../sources/useSources';
import { faultMessage, relativeFuture, relativeTime } from '../sources/text';
import { isRefreshable, nextUpdateAt, refreshSettings, useRefreshProgress, useRefreshSettings, type GuideInterval, type RefreshInterval, type RefreshScheduler } from '../state/refresh';
import { useT, type MessageKey } from '../i18n';
import './Sources.css';
import './UpdateSettings.css';

const INTERVALS: { value: RefreshInterval; label: MessageKey }[] = [
  { value: 'off', label: 'updates.off' },
  { value: '6h', label: 'updates.6h' },
  { value: '12h', label: 'updates.12h' },
  { value: 'daily', label: 'updates.daily' },
];

const GUIDE_INTERVALS: { value: GuideInterval; label: MessageKey }[] = [
  { value: 'off', label: 'updates.off' },
  { value: '3h', label: 'updates.3h' },
  { value: '6h', label: 'updates.6h' },
  { value: '12h', label: 'updates.12h' },
  { value: 'daily', label: 'updates.daily' },
];

/**
 * Progress of the refresh scheduler ("Updating 2 of 3: name · Guide"), with Cancel, and the outcome
 * of the last manual run. Idle: an "Update all" button.
 */
export function RefreshBanner({ scheduler, showUpdateAll = true, lastUpdate, keptOld }: { scheduler: RefreshScheduler; showUpdateAll?: boolean; lastUpdate?: number; keptOld?: boolean }) {
  const t = useT();
  const p = useRefreshProgress(scheduler);
  if (p.running) {
    return (
      <div className="refresh-banner" role="status">
        <div className="refresh-banner__row">
          <span>
            {t('updates.progress', { index: p.index, total: p.total, name: p.currentName ?? '' })}
            {p.phase ? ` · ${t(`updates.phase.${p.phase}` as MessageKey)}` : ''}
            {p.attempt ? ` · ${t('updates.retrying', { attempt: p.attempt })}` : ''}
          </span>
          <Button variant="secondary" icon="close" onClick={() => scheduler.cancel()}>{t('updates.cancel')}</Button>
        </div>
        <ProgressBar value={p.total ? (p.index - 1) / p.total : 0} label={t('common.progress')} />
      </div>
    );
  }
  const values = Object.values(p.results);
  const ok = values.filter((v) => v === 'ok').length;
  const failed = values.filter((v) => v === 'error').length;
  const cancelled = values.includes('cancelled');
  const summary = p.finishedAt && p.reason === 'manual'
    ? (p.total === 0 ? t('updates.nothing') : cancelled ? t('updates.cancelled') : undefined)
    : undefined;
  const showResult = p.finishedAt !== undefined && (p.reason === 'manual' || failed > 0);
  if (!showUpdateAll && !showResult) return null;
  return (
    <div className="refresh-banner">
      {showResult && (
        <div role="status" className="stack-sm">
          {summary && <span>{summary}</span>}
          {!summary && ok > 0 && <span>{t('updates.done', { count: ok })}</span>}
          {failed > 0 && <span className="refresh-banner__error">{t('updates.failed', { count: failed })}</span>}
          {Object.entries(p.errors).slice(0, 3).map(([id, e]) => <span key={id} className="nx-caption nx-muted">{faultMessage(e, t)}</span>)}
        </div>
      )}
      {showUpdateAll && (
        <div className="refresh-banner__row">
          <span className="nx-caption nx-muted refresh-banner__last">
            {lastUpdate ? t('refresh.lastUpdate', { when: relativeTime(lastUpdate, t) }) : t('refresh.never')}
          </span>
          <Button variant="secondary" icon="refresh" onClick={() => void scheduler.refreshAll()}>{t('refresh.now')}</Button>
        </div>
      )}
      {showUpdateAll && keptOld && !showResult && <p className="nx-caption refresh-banner__kept" role="note">{t('refresh.keptOld')}</p>}
    </div>
  );
}

/** Settings → Automatic updates (/settings/updates). Honest: no background updates. */
export function UpdateSettings() {
  const t = useT();
  const navigate = useNavigate();
  const scheduler = useRefreshScheduler();
  const cfg = useRefreshSettings();
  const progress = useRefreshProgress(scheduler);
  const { sources } = useSources();
  const now = Date.now();
  const list = (sources ?? []).filter((s) => s.type !== 'demo');

  return (
    <div className="screen">
      <div className="sticky-top">
        <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={() => navigate(-1)} />} title={<h1 className="nx-title1">{t('updates.title')}</h1>} />
      </div>
      {!scheduler ? <StateView kind="empty" title={t('sources.notAvailable')} /> : (
        <div className="pad updates">
          <p className="inline-note updates__honest" role="note">{t('updates.honest')}</p>
          <section className="settings-section" aria-labelledby="updates-frequency">
            <h2 id="updates-frequency" className="nx-overline">{t('updates.frequency')}</h2>
            <OptionList label={t('updates.frequency')} value={cfg.interval}
              options={INTERVALS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(interval) => refreshSettings.set({ interval })} />
          </section>
          <section className="settings-section" aria-labelledby="updates-guide">
            <h2 id="updates-guide" className="nx-overline">{t('updates.guideFrequency')}</h2>
            <OptionList label={t('updates.guideFrequency')} value={cfg.guideInterval}
              options={GUIDE_INTERVALS.map((o) => ({ value: o.value, label: t(o.label) }))}
              onChange={(guideInterval) => refreshSettings.set({ guideInterval })} />
            <p className="nx-caption nx-muted">{t('updates.guideHint')}</p>
          </section>
          <section className="settings-section">
            <Switch checked={cfg.onStart} label={t('updates.onStart')} onChange={(onStart) => refreshSettings.set({ onStart })} />
            <p className="nx-caption nx-muted">{t('updates.onStartHint')}</p>
          </section>
          <section className="settings-section updates__actions">
            <Button icon="refresh" block loading={progress.running && !progress.guideOnly} disabled={progress.running}
              onClick={() => void scheduler.refreshAll()}>{t('updates.updateAll')}</Button>
            <Button variant="secondary" block loading={progress.running && progress.guideOnly} disabled={progress.running}
              onClick={() => void scheduler.refreshAll({ guideOnly: true })}>{t('updates.updateGuides')}</Button>
            <RefreshBanner scheduler={scheduler} showUpdateAll={false} />
          </section>
          {list.length > 0 && (
            <section className="settings-section" aria-labelledby="updates-sources">
              <h2 id="updates-sources" className="nx-overline">{t('updates.sources')}</h2>
              <ul className="updates__list">
                {list.map((s) => {
                  const next = nextUpdateAt(s, cfg);
                  return (
                    <li key={s.id}>
                      <button type="button" className="settings-link" onClick={() => navigate(`/sources/${encodeURIComponent(s.id)}`)}>
                        <span className="settings-link__text">
                          <strong>{s.name}</strong>
                          <span className="nx-caption nx-muted">
                            {s.lastSyncAt ? t('updates.last', { when: relativeTime(s.lastSyncAt, t, now) }) : t('updates.never')}
                            {isRefreshable(s) && ` · ${t('updates.next', { when: next === undefined ? t('detail.nextUpdateOff') : next <= now ? t('detail.nextUpdateDue') : relativeFuture(next, t, now) })}`}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
