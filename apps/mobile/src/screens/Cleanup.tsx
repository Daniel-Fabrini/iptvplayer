import { useMemo, useState } from 'react';
import { cleanupReport, groupVariants, type Channel } from '@nexus/core';
import { Button, CheckField, Sheet, StateView } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { useAllRawChannels } from '../sources/useSourceChannels';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { channelPrefs, useChannelPrefs } from '../state/channelPrefs';
import { organize, useOrganize, type OrganizeState } from '../state/organize';
import { formatNumber, useLocale, useT, type MessageKey } from '../i18n';
import { ConfirmBox, OrganizeHeader, UndoBar } from './Organize';
import { useResolvedGroups } from './CustomGroups';

type Pending =
  | { kind: 'hide'; channels: Channel[] }
  | { kind: 'restoreChannels' }
  | { kind: 'restoreGroups' }
  | { kind: 'restoreCustom' }
  | { kind: 'deleteEmpty' };

const bySource = (channels: readonly Channel[]) => {
  const out: Record<string, string[]> = {};
  for (const c of channels) (out[c.sourceId ?? DEMO_SOURCE_ID] ??= []).push(c.key);
  return out;
};

/**
 * Settings → Organization → List cleanup. Reports problems and offers reversible actions only:
 * hiding (restorable), restoring, and deleting EMPTY custom groups. Every action shows a summary and
 * asks for confirmation; the last action can be undone. Stream addresses are validated syntactically.
 */
export function Cleanup() {
  const t = useT();
  const locale = useLocale();
  const { channels: raw, error } = useAllRawChannels();
  const visible = useChannels().data;
  const prefs = useChannelPrefs();
  const org = useOrganize();
  const resolved = useResolvedGroups();
  const [review, setReview] = useState<{ title: MessageKey; channels: Channel[] }>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Pending>();
  const [undo, setUndo] = useState<{ count: number; run: () => void }>();

  const hiddenKeys = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [id, p] of Object.entries(prefs.sources)) if (p.hiddenChannels?.length) out[id] = [...p.hiddenChannels];
    return out;
  }, [prefs]);
  const hiddenGroups = useMemo(() => Object.entries(prefs.sources).flatMap(([id, p]) => (p.hiddenGroups ?? []).map((g) => ({ id, g }))), [prefs]);
  const hiddenSet = useMemo(() => new Set(Object.values(hiddenKeys).flat()), [hiddenKeys]);
  const report = useMemo(() => cleanupReport((raw ?? []).filter((c) => !hiddenSet.has(c.key))), [raw, hiddenSet]);
  const duplicates = useMemo(() => groupVariants(visible ?? [], { preferred: org.preferredVariant, split: org.splitVariants }).length, [visible, org.preferredVariant, org.splitVariants]);
  const emptyGroups = resolved.filter((r) => r.keys.length === 0).map((r) => r.group);
  const hiddenCustom = org.groups.filter((g) => g.hidden);
  const hiddenChannelCount = hiddenSet.size;

  const openReview = (title: MessageKey, channels: Channel[]) => { setReview({ title, channels }); setSelected(new Set(channels.map((c) => c.key))); };

  const apply = () => {
    if (!pending) return;
    let count = 0;
    let run: (() => void) | undefined;
    if (pending.kind === 'hide') {
      const map = bySource(pending.channels);
      channelPrefs.setChannelsHidden(map, true);
      count = pending.channels.length;
      run = () => channelPrefs.setChannelsHidden(map, false);
      setReview(undefined);
    } else if (pending.kind === 'restoreChannels') {
      const map = hiddenKeys;
      channelPrefs.setChannelsHidden(map, false);
      count = hiddenChannelCount;
      run = () => channelPrefs.setChannelsHidden(map, true);
    } else if (pending.kind === 'restoreGroups') {
      const list = hiddenGroups;
      list.forEach(({ id, g }) => channelPrefs.setGroupHidden(id, g, false));
      count = list.length;
      run = () => list.forEach(({ id, g }) => channelPrefs.setGroupHidden(id, g, true));
    } else {
      const snapshot: OrganizeState = organize.get();
      if (pending.kind === 'restoreCustom') { hiddenCustom.forEach((g) => organize.setGroupHidden(g.id, false)); count = hiddenCustom.length; }
      else { organize.deleteGroups(emptyGroups.map((g) => g.id)); count = emptyGroups.length; }
      run = () => organize.restore(snapshot);
    }
    setPending(undefined);
    setUndo({ count, run });
  };

  const confirmMessage = (p: Pending): string => {
    switch (p.kind) {
      case 'hide': return t('cleanup.confirmHide', { count: p.channels.length });
      case 'restoreChannels': return t('cleanup.confirmRestore', { count: hiddenChannelCount });
      case 'restoreGroups': return t('cleanup.confirmRestore', { count: hiddenGroups.length });
      case 'restoreCustom': return t('cleanup.confirmRestore', { count: hiddenCustom.length });
      case 'deleteEmpty': return t('cleanup.confirmDelete', { count: emptyGroups.length });
    }
  };

  if (error) return <div className="screen organize"><OrganizeHeader title={t('organize.cleanup')} /><StateView kind="error" title={t('sources.storageError')} message={error.message} /></div>;
  if (!raw) return <div className="screen organize"><OrganizeHeader title={t('organize.cleanup')} /><StateView kind="loading" title={t('cleanup.loading')} /></div>;

  const rows: { label: MessageKey; count: number; action?: { label: string; run: () => void }; hint?: string }[] = [
    { label: 'cleanup.invalidNames', count: report.invalidNames.length, action: { label: t('cleanup.review'), run: () => openReview('cleanup.invalidNames', report.invalidNames) } },
    { label: 'cleanup.invalidUrls', count: report.invalidUrls.length, action: { label: t('cleanup.review'), run: () => openReview('cleanup.invalidUrls', report.invalidUrls) }, hint: t('cleanup.note') },
    { label: 'cleanup.duplicates', count: duplicates, hint: t('cleanup.duplicatesHint') },
    { label: 'cleanup.emptyGroups', count: emptyGroups.length, action: { label: t('cleanup.deleteEmpty'), run: () => setPending({ kind: 'deleteEmpty' }) } },
    { label: 'cleanup.hiddenChannels', count: hiddenChannelCount, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreChannels' }) } },
    { label: 'cleanup.hiddenGroups', count: hiddenGroups.length, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreGroups' }) } },
    { label: 'cleanup.hiddenCustom', count: hiddenCustom.length, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreCustom' }) } },
  ];
  const allClean = rows.every((r) => r.count === 0);

  return (
    <div className="screen organize">
      <OrganizeHeader title={t('organize.cleanup')} />
      {undo && <UndoBar message={t('cleanup.done', { count: undo.count })} onUndo={() => { undo.run(); setUndo(undefined); }} />}
      {pending && pending.kind !== 'hide' && <div className="pad"><ConfirmBox message={confirmMessage(pending)} onCancel={() => setPending(undefined)} onConfirm={apply} /></div>}
      {allClean && <p className="pad inline-note" role="status">{t('cleanup.allClean')}</p>}
      <ul className="manage__groups" aria-label={t('organize.cleanup')}>
        {rows.map((r) => (
          <li key={r.label} className="manage-row organize__check">
            <span className="manage-row__main">
              <strong className="manage-row__name">{t(r.label)}</strong>
              {r.hint && <span className="nx-caption nx-muted organize__hint">{r.hint}</span>}
            </span>
            <span className="organize__count" aria-label={formatNumber(r.count, locale)}>{formatNumber(r.count, locale)}</span>
            {r.action && <Button variant="secondary" disabled={r.count === 0} onClick={r.action.run}>{r.action.label}</Button>}
          </li>
        ))}
      </ul>

      <Sheet open={!!review} title={review ? t(review.title) : ''} closeLabel={t('common.close')} onClose={() => { setReview(undefined); setPending(undefined); }}>
        {review && (
          <div className="stack-sm">
            {review.title === 'cleanup.invalidUrls' && <p className="inline-note">{t('cleanup.note')}</p>}
            <div className="row">
              <Button variant="ghost" onClick={() => setSelected(new Set(review.channels.map((c) => c.key)))}>{t('cleanup.selectAll')}</Button>
              <Button variant="ghost" onClick={() => setSelected(new Set())}>{t('cleanup.selectNone')}</Button>
            </div>
            <div className="organize__review">
              {review.channels.slice(0, 500).map((c) => (
                <CheckField key={c.key} checked={selected.has(c.key)} onChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(c.key); else n.delete(c.key); return n; })}>
                  <span>{c.name.trim() || t('cleanup.noName')}</span> <span className="nx-caption nx-muted">{c.group} · {c.url || '—'}</span>
                </CheckField>
              ))}
            </div>
            {pending?.kind === 'hide' ? (
              <ConfirmBox message={confirmMessage(pending)} onCancel={() => setPending(undefined)} onConfirm={apply} />
            ) : (
              <Button block disabled={selected.size === 0} onClick={() => setPending({ kind: 'hide', channels: review.channels.filter((c) => selected.has(c.key)) })}>
                {t('cleanup.hideSelected', { count: selected.size })}
              </Button>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
