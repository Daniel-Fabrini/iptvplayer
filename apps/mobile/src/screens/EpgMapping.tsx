import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { groupVariants, variantIndex, type Channel } from '@nexus/core';
import { Badge, Button, Icon, SearchField, Sheet } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { VirtualList } from '../layout/VirtualList';
import type { GuideChannel } from '../sources/guide';
import { useSources } from '../sources/useSources';
import { useDebounced, useRemembered, useScrollMemory, useSourceChannels } from '../sources/useSourceChannels';
import { channelPrefs, useChannelPrefs } from '../state/channelPrefs';
import { formatNumber, useT } from '../i18n';
import { DestructiveRow, Notice, SettingsPage, SettingsState, ToggleRow } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
import './EpgMapping.css';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MAX_GUIDE_RESULTS = 100;

/**
 * Guide mapping for one source (/sources/:id/epg): which guide (XMLTV) channel each channel uses.
 * Automatic matches come from the last guide update (tvg-id, normalised name, aliases); a manual
 * choice always wins and survives updates. Mapped guide channels are kept at the next guide update.
 */
export function EpgMapping() {
  const t = useT();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const manager = useSourceManager();
  const { sources } = useSources();
  const source = sources?.find((s) => s.id === id);
  const { channels: raw, error } = useSourceChannels(id);
  const epgMap = useChannelPrefs().sources[id]?.epgMap;
  const [guide, setGuide] = useState<{ channels: GuideChannel[]; withProgrammes: Set<string> }>();
  const [unmatchedOnly, setUnmatchedOnly] = useRemembered(`epg:${id}:unmatched`, false);
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 200);
  const [editing, setEditing] = useState<Channel>();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!manager) return;
    let alive = true;
    const load = () => Promise.all([manager.guideChannels(id), manager.programmes(id)]).then(([channels, programmes]) => {
      if (alive) setGuide({ channels, withProgrammes: new Set(programmes.map((p) => p.channelId)) });
    }, () => { if (alive) setGuide({ channels: [], withProgrammes: new Set() }); });
    void load();
    const off = manager.subscribe(() => void load());
    return () => { alive = false; off(); };
  }, [manager, id]);

  const names = useMemo(() => new Map((guide?.channels ?? []).map((g) => [g.id, g.name])), [guide]);
  // The versions of each channel (SD, HD, FHD, FHD²…): a choice made for one applies to all of them (device test: ESPN
  // was set to "no guide" on one version while the list showed another, which kept the wrong programmes).
  const versionsOf = useMemo(() => {
    const index = variantIndex(groupVariants(raw ?? []));
    return (key: string) => index.get(key)?.variants.map((v) => v.key) ?? [key];
  }, [raw]);
  const effective = (c: Channel): string => {
    const m = epgMap?.[c.key];
    return m === undefined ? c.epgId : m ?? '';
  };
  const known = (gid: string) => !!gid && (names.has(gid) || !!guide?.withProgrammes.has(gid));
  const rows = useMemo(() => {
    const needle = fold(q.trim());
    return (raw ?? []).filter((c) => {
      const gid = epgMap?.[c.key] === undefined ? c.epgId : epgMap[c.key] ?? '';
      if (unmatchedOnly && gid && (names.has(gid) || guide?.withProgrammes.has(gid))) return false;
      return !needle || fold(c.name).includes(needle);
    });
  }, [raw, q, unmatchedOnly, epgMap, names, guide]);
  const matched = (raw ?? []).filter((c) => known(effective(c))).length;
  const stale = Object.values(epgMap ?? {}).some((gid) => gid && guide && !guide.withProgrammes.has(gid));

  useScrollMemory(listRef, `epg:${id}`, !!raw && !!guide);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(`/sources/${encodeURIComponent(id)}`));
  const shell = (body: ReactNode) => (
    <SettingsPage title={t('mapping.title')} subtitle={source ? maskCredentials(source.name) : undefined} onBack={back} width="wide" className="epgmap">{body}</SettingsPage>
  );
  if (!manager) return shell(<SettingsState kind="empty" title={t('sources.notAvailable')} />);
  if (sources && !source) return shell(<SettingsState kind="empty" title={t('detail.notFound')} />);
  if (error) return shell(<SettingsState kind="error" title={t('sources.storageError')} message={maskCredentials(error.message)} />);
  if (!raw || !guide) return shell(<SettingsState kind="loading" />);
  if (raw.length === 0) return shell(<SettingsState kind="empty" icon="guide" title={t('manage.notSynced')} />);
  const manualCount = Object.keys(epgMap ?? {}).length;

  return shell(<>
    <div className="set-group epgmap__summary">
      <div className="epgmap__meter" aria-hidden="true"><span style={{ width: `${raw.length ? Math.round((matched / raw.length) * 100) : 0}%` }} /></div>
      <p className="epgmap__count">{t('mapping.matchedCount', { matched: formatNumber(matched), total: formatNumber(raw.length) })}</p>
      {guide.channels.length === 0 && <Notice tone="warn">{t('mapping.noGuideChannels')}</Notice>}
      {stale && <Notice tone="warn" role="note">{t('mapping.needsGuideUpdate')}</Notice>}
    </div>
    <div className="set-columns epgmap__controls">
      <SearchField aria-label={t('mapping.search')} placeholder={t('mapping.search')} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
      <div className="set-group"><ToggleRow label={t('mapping.unmatchedOnly')} checked={unmatchedOnly} onChange={setUnmatchedOnly} /></div>
    </div>
    <div ref={listRef} className="set-group set-vlist epgmap__list">
      {rows.length === 0 ? <SettingsState kind="empty" compact title={t('manage.noChannels')} /> : (
        <VirtualList label={t('manage.channels')} items={rows} rowHeight={64} getKey={(c) => c.key} render={(c) => {
          const gid = effective(c);
          const manual = epgMap?.[c.key] !== undefined;
          const label = known(gid) ? names.get(gid) ?? gid : t('mapping.noGuide');
          return (
            <button type="button" className={`epgmap-row${known(gid) ? '' : ' is-unmatched'}`} onClick={() => setEditing(c)}
              aria-label={`${t('mapping.choose', { name: c.name })}: ${label}`}>
              <span className="epgmap-row__main">
                <strong className="epgmap-row__name">{c.name}</strong>
                <span className="epgmap-row__guide">
                  <Icon name={known(gid) ? 'link' : 'signalOff'} size={14} />{label}
                  {known(gid) && <Badge tone={manual ? 'gold' : 'neutral'}>{manual ? t('mapping.manual') : t('mapping.auto')}</Badge>}
                  {!known(gid) && manual && <Badge tone="gold">{t('mapping.manual')}</Badge>}
                </span>
              </span>
              <Icon name="chevronRight" size={18} className="epgmap-row__chevron" />
            </button>
          );
        }} />
      )}
    </div>
    <div className="set-group">
      <DestructiveRow icon="refresh" label={t('mapping.reset')} description={t('mappingUi.resetHint', { count: manualCount })} disabled={manualCount === 0}
        confirmMessage={t('mappingUi.resetConfirm')} confirmLabel={t('common.confirm')} onConfirm={() => channelPrefs.resetGuideMappings(id)} />
    </div>
    <Sheet open={!!editing} className="set-sheet epgmap-sheet" title={editing ? t('mapping.choose', { name: editing.name }) : ''} onClose={() => setEditing(undefined)} closeLabel={t('common.close')}>
      {editing && (
        <GuidePicker key={editing.key} guide={guide.channels} current={effective(editing)} manual={epgMap?.[editing.key] !== undefined} suggestion={editing.name}
          versions={versionsOf(editing.key).length}
          onPick={(gid) => { for (const k of versionsOf(editing.key)) channelPrefs.setEpgMapping(id, k, gid); setEditing(undefined); }} />
      )}
    </Sheet>
  </>);
}

function GuidePicker({ guide, current, manual, suggestion, versions, onPick }: { guide: GuideChannel[]; current: string; manual: boolean; suggestion: string; versions: number; onPick: (gid: string | null | undefined) => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 200);
  const needle = fold(q.trim());
  // No search yet: closest names first (shares a word with the channel name), then the rest.
  const words = useMemo(() => fold(suggestion).split(/[^a-z0-9]+/).filter((w) => w.length > 1), [suggestion]);
  const results = useMemo(() => {
    if (needle) return guide.filter((g) => fold(g.name).includes(needle) || fold(g.id).includes(needle));
    const score = (g: GuideChannel) => words.filter((w) => fold(g.name).includes(w)).length;
    return [...guide].sort((a, b) => score(b) - score(a));
  }, [guide, needle, words]);
  const shown = results.slice(0, MAX_GUIDE_RESULTS);
  return (
    <div className="epgmap-picker">
      <SearchField aria-label={t('mapping.searchGuide')} placeholder={t('mapping.searchGuide')} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
      {versions > 1 && <p className="set-count">{t('mapping.allVersions', { count: formatNumber(versions) })}</p>}
      <div className="set-actions epgmap-picker__fixed">
        <Button variant="secondary" icon="refresh" disabled={!manual} onClick={() => onPick(undefined)}>{t('mapping.clear')}</Button>
        <Button variant="secondary" icon="signalOff" onClick={() => onPick(null)}>{t('mapping.setNone')}</Button>
      </div>
      {guide.length === 0 ? <Notice tone="warn">{t('mapping.noGuideChannels')}</Notice> : (
        <ul className="epgmap-picker__list set-group" aria-label={t('mapping.searchGuide')}>
          {shown.map((g) => (
            <li key={g.id}>
              <button type="button" className={`epgmap-option${g.id === current ? ' is-selected' : ''}`} aria-pressed={g.id === current} onClick={() => onPick(g.id)}>
                <span className="epgmap-option__text"><strong>{g.name}</strong><small>{g.id}</small></span>
                {g.id === current && <Icon name="check" size={18} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {results.length > shown.length && <p className="set-count">{t('mapping.more', { shown: formatNumber(shown.length), total: formatNumber(results.length) })}</p>}
    </div>
  );
}
