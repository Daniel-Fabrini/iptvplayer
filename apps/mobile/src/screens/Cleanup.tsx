import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { cleanupReport, groupVariants, type Channel, type VariantGroup } from '@nexus/core';
import { Button, CheckField, Icon, Sheet } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { useAllRawChannels } from '../sources/useSourceChannels';
import { useSources } from '../sources/useSources';
import { DEMO_SOURCE_ID } from '../sources/SourceManager';
import { channelPrefs, hideDuplicatesOn, useChannelPrefs } from '../state/channelPrefs';
import { organize, useOrganize, type OrganizeState } from '../state/organize';
import { useParental } from '../state/parentalPin';
import { setPlaybackList } from '../state/liveContext';
import { rememberVariant, variantChoices } from '../state/channelVariants';
import { VariantsSheet } from './live/OrganizeSheets';
import { formatNumber, useLocale, useT, type MessageKey } from '../i18n';
import { ConfirmBox, UndoBar } from './Organize';
import { ConfirmSheet, Notice, SettingsPage, SettingsRow, SettingsSection, SettingsState, ToggleRow, useBack } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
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

/** Channels with several versions listed in the versions sheet (a 20 000-channel list can have thousands). */
const VERSIONS_SHOWN = 300;

/**
 * Settings → Organization → List cleanup. Says what it is for, then: channels with several versions (the "Hide
 * duplicate channels" switch, ON by default, and the versions themselves to choose the preferred one), and the
 * checks — each either "Nothing to fix" or its count with one action, on one line where it fits (under the label on
 * a phone, aligned the same way in every row). Only reversible actions: hiding (restorable), restoring, deleting
 * EMPTY custom groups; each shows a summary and asks first, and the last one can be undone. Stream addresses are
 * validated syntactically.
 */
export function Cleanup() {
  const t = useT();
  const locale = useLocale();
  const { channels: raw, error } = useAllRawChannels();
  const visible = useChannels().data;
  const prefs = useChannelPrefs();
  const org = useOrganize();
  const par = useParental();
  const navigate = useNavigate();
  const { sources } = useSources();
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [variantsId, setVariantsFor] = useState<string>();
  const resolved = useResolvedGroups();
  const [review, setReview] = useState<{ title: MessageKey; channels: Channel[] }>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Pending>();
  const [undo, setUndo] = useState<{ count: number; run: () => void }>();
  const back = useBack('/settings/organize');

  const hiddenKeys = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [id, p] of Object.entries(prefs.sources)) if (p.hiddenChannels?.length) out[id] = [...p.hiddenChannels];
    return out;
  }, [prefs]);
  const hiddenGroups = useMemo(() => Object.entries(prefs.sources).flatMap(([id, p]) => (p.hiddenGroups ?? []).map((g) => ({ id, g }))), [prefs]);
  const hiddenSet = useMemo(() => new Set(Object.values(hiddenKeys).flat()), [hiddenKeys]);
  const report = useMemo(() => cleanupReport((raw ?? []).filter((c) => !hiddenSet.has(c.key))), [raw, hiddenSet]);
  // Every channel with several versions (whatever the switch says), among those this profile may see.
  const versionGroups = useMemo(() => groupVariants((visible ?? []).filter((c) => !par.hidden(c)), { preferred: org.preferredVariant, split: org.splitVariants })
    .sort((a, b) => a.preferred.name.localeCompare(b.preferred.name, locale)), [visible, par, org.preferredVariant, org.splitVariants, locale]);
  const duplicates = versionGroups.length;
  const enabledIds = (sources ?? []).filter((s) => s.enabled).map((s) => s.id);
  const dedupeIds = enabledIds.length ? enabledIds : [DEMO_SOURCE_ID];
  const dedupeOn = dedupeIds.every((id) => hideDuplicatesOn(prefs, id));
  const altLabel = (n: number) => t('variants.alternative', { n });
  // Looked up again on every change, so "Preferred" follows a choice made in the sheet.
  const variantsFor: VariantGroup | undefined = variantsId ? versionGroups.find((g) => g.id === variantsId) : undefined;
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

  const page = (body: ReactNode) => <SettingsPage title={t('organize.cleanup')} subtitle={t('organize.cleanupHint')} onBack={back} className="organize">{body}</SettingsPage>;
  if (error) return page(<SettingsState kind="error" title={t('sources.storageError')} message={maskCredentials(error.message)} />);
  if (!raw) return page(<SettingsState kind="loading" title={t('cleanup.loading')} />);

  const rows: { label: MessageKey; count: number; action: { label: string; run: () => void }; hint?: string }[] = [
    { label: 'cleanup.invalidNames', count: report.invalidNames.length, action: { label: t('cleanup.review'), run: () => openReview('cleanup.invalidNames', report.invalidNames) } },
    { label: 'cleanup.invalidUrls', count: report.invalidUrls.length, action: { label: t('cleanup.review'), run: () => openReview('cleanup.invalidUrls', report.invalidUrls) }, hint: t('cleanup.note') },
    { label: 'cleanup.emptyGroups', count: emptyGroups.length, action: { label: t('cleanup.deleteEmpty'), run: () => setPending({ kind: 'deleteEmpty' }) } },
    { label: 'cleanup.hiddenChannels', count: hiddenChannelCount, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreChannels' }) } },
    { label: 'cleanup.hiddenGroups', count: hiddenGroups.length, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreGroups' }) } },
    { label: 'cleanup.hiddenCustom', count: hiddenCustom.length, action: { label: t('cleanup.restoreAll'), run: () => setPending({ kind: 'restoreCustom' }) } },
  ];
  // Versions listed separately (switch off) are the one thing left to tidy about duplicates.
  const allClean = rows.every((r) => r.count === 0) && (dedupeOn || duplicates === 0);
  const playVersion = (c: Channel, groupId?: string) => {
    if (groupId) rememberVariant(groupId, c.key);
    setVariantsFor(undefined);
    setPlaybackList(null);
    navigate(`/player/live/${encodeURIComponent(c.key)}`);
  };

  return page(<>
      <p className="cleanup__intro">{t('cleanup.intro')}</p>
      {undo && <UndoBar message={t('cleanup.done', { count: undo.count })} onUndo={() => { undo.run(); setUndo(undefined); }} />}
      {allClean && <Notice tone="ok" role="status" title={t('cleanup.allClean')}>{t('cleanup.allCleanHint')}</Notice>}
      <SettingsSection title={t('cleanup.duplicates')} description={t('cleanup.duplicatesHint')}>
        <ToggleRow icon="filter" label={t('live.hideDuplicates')} checked={dedupeOn} onChange={(v) => channelPrefs.setHideDuplicatesFor(dedupeIds, v)}
          description={duplicates ? t('cleanup.duplicatesCount', { count: duplicates }) : t('cleanup.nothing')} />
        {duplicates > 0 && (
          <SettingsRow icon="quality" label={t('cleanup.seeVersions')} value={formatNumber(duplicates, locale)} onClick={() => setVersionsOpen(true)} />
        )}
      </SettingsSection>
      <SettingsSection title={t('cleanupUi.checks')}>
        <ul className="organize-list cleanup-list" aria-label={t('organize.cleanup')}>
          {rows.map((r) => (
            <li key={r.label} className={`cleanup-row${r.count === 0 ? ' is-clean' : ''}`}>
              <span className="cleanup-row__text">
                <strong className="cleanup-row__name">{t(r.label)}</strong>
                {r.hint && r.count > 0 && <span className="cleanup-row__hint">{r.hint}</span>}
              </span>
              <span className="cleanup-row__end">
                {r.count === 0 ? (
                  <span className="cleanup-row__ok"><Icon name="check" size={16} />{t('cleanup.nothing')}</span>
                ) : (<>
                  <span className="organize__count cleanup-row__count">{formatNumber(r.count, locale)}</span>
                  <Button variant="secondary" onClick={r.action.run}>{r.action.label}</Button>
                </>)}
              </span>
            </li>
          ))}
        </ul>
      </SettingsSection>
      <Sheet open={versionsOpen} className="set-sheet" title={t('cleanup.versionsTitle')} closeLabel={t('common.close')} onClose={() => setVersionsOpen(false)}>
        <div className="stack-sm">
          <p className="nx-caption nx-muted">{t('cleanup.versionsHint')}</p>
          <div className="set-group cleanup-versions">
            {versionGroups.slice(0, VERSIONS_SHOWN).map((g, i) => (
              <SettingsRow key={g.id} label={g.preferred.name} description={variantChoices(g, altLabel).map((c) => c.label).join(' · ')}
                onClick={() => { setVersionsOpen(false); setVariantsFor(g.id); }} data={i === 0 ? { 'data-autofocus': '' } : undefined} />
            ))}
          </div>
          {duplicates > VERSIONS_SHOWN && <p className="nx-caption nx-muted">{t('cleanup.versionsMore', { count: duplicates - VERSIONS_SHOWN })}</p>}
        </div>
      </Sheet>
      <VariantsSheet channel={variantsFor?.preferred ?? null} group={variantsFor} splitKeys={org.splitVariants} isLocked={(c) => par.restricted(c)}
        onClose={() => { setVariantsFor(undefined); setVersionsOpen(true); }} onPlay={playVersion}
        onPrefer={(id, key) => organize.setPreferredVariant(id, key)} onSplit={(key, split) => { organize.setSplit(key, split); setVariantsFor(undefined); setVersionsOpen(true); }} />
      <ConfirmSheet open={!!pending && pending.kind !== 'hide'} title={t('organize.cleanup')} message={pending && pending.kind !== 'hide' ? confirmMessage(pending) : ''}
        confirmLabel={t('common.confirm')} tone={pending?.kind === 'deleteEmpty' ? 'danger' : 'default'} onCancel={() => setPending(undefined)} onConfirm={apply} />

      <Sheet open={!!review} className="set-sheet" title={review ? t(review.title) : ''} closeLabel={t('common.close')} onClose={() => { setReview(undefined); setPending(undefined); }}>
        {review && (
          <div className="stack-sm">
            {review.title === 'cleanup.invalidUrls' && <Notice tone="info">{t('cleanup.note')}</Notice>}
            <div className="set-actions">
              <Button variant="ghost" onClick={() => setSelected(new Set(review.channels.map((c) => c.key)))}>{t('cleanup.selectAll')}</Button>
              <Button variant="ghost" onClick={() => setSelected(new Set())}>{t('cleanup.selectNone')}</Button>
            </div>
            <div className="organize__review set-group">
              {review.channels.slice(0, 500).map((c) => (
                <CheckField key={c.key} checked={selected.has(c.key)} onChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(c.key); else n.delete(c.key); return n; })}>
                  <span>{c.name.trim() || t('cleanup.noName')}</span> <span className="nx-caption nx-muted">{c.group} · {maskCredentials(c.url) || '—'}</span>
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
  </>);
}
