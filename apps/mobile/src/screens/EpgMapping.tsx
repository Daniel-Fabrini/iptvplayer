import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Channel } from '@nexus/core';
import { AppBar, Badge, Button, Icon, IconButton, SearchField, Sheet, StateView, Switch } from '@nexus/ui';
import { useSourceManager } from '../data/DataContext';
import { VirtualList } from '../layout/VirtualList';
import type { GuideChannel } from '../sources/guide';
import { useSources } from '../sources/useSources';
import { useDebounced, useRemembered, useScrollMemory, useSourceChannels } from '../sources/useSourceChannels';
import { channelPrefs, useChannelPrefs } from '../state/channelPrefs';
import { formatNumber, useT } from '../i18n';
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
  const [confirmReset, setConfirmReset] = useState(false);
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
  const header = (
    <AppBar leading={<IconButton icon="back" label={t('common.back')} onClick={back} />}
      title={<h1 className="nx-title2">{t('mapping.title')}{source ? <small className="nx-caption nx-muted"> · {source.name}</small> : null}</h1>} />
  );
  const shell = (body: ReactNode) => <div className="screen"><div className="sticky-top">{header}</div>{body}</div>;
  if (!manager) return shell(<StateView kind="empty" title={t('sources.notAvailable')} />);
  if (sources && !source) return shell(<StateView kind="empty" title={t('detail.notFound')} />);
  if (error) return shell(<StateView kind="error" title={t('sources.storageError')} message={error.message} />);
  if (!raw || !guide) return shell(<StateView kind="loading" />);
  if (raw.length === 0) return shell(<StateView kind="empty" title={t('manage.notSynced')} />);

  return (
    <div className="screen epgmap">
      <div className="sticky-top">
        {header}
        <div className="pad epgmap__controls">
          <SearchField aria-label={t('mapping.search')} placeholder={t('mapping.search')} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
          <Switch checked={unmatchedOnly} label={t('mapping.unmatchedOnly')} onChange={setUnmatchedOnly} />
        </div>
      </div>
      <div className="pad epgmap__summary">
        <p className="nx-caption" role="status">{t('mapping.matchedCount', { matched: formatNumber(matched), total: formatNumber(raw.length) })}</p>
        {guide.channels.length === 0 && <p className="source-warning">{t('mapping.noGuideChannels')}</p>}
        {stale && <p className="source-warning" role="note">{t('mapping.needsGuideUpdate')}</p>}
      </div>
      <div ref={listRef} className="epgmap__list">
        {rows.length === 0 ? <StateView kind="empty" compact title={t('manage.noChannels')} /> : (
          <VirtualList label={t('manage.channels')} items={rows} rowHeight={64} getKey={(c) => c.key} render={(c) => {
            const gid = effective(c);
            const manual = epgMap?.[c.key] !== undefined;
            const label = known(gid) ? names.get(gid) ?? gid : t('mapping.noGuide');
            return (
              <button type="button" className={`epgmap-row${known(gid) ? '' : ' is-unmatched'}`} onClick={() => setEditing(c)}
                aria-label={`${t('mapping.choose', { name: c.name })}: ${label}`}>
                <span className="epgmap-row__main">
                  <strong className="epgmap-row__name">{c.name}</strong>
                  <span className="nx-caption nx-muted epgmap-row__guide">
                    <Icon name={known(gid) ? 'link' : 'signalOff'} size={14} />{label}
                    {known(gid) && <Badge tone={manual ? 'gold' : 'neutral'}>{manual ? t('mapping.manual') : t('mapping.auto')}</Badge>}
                    {!known(gid) && manual && <Badge tone="gold">{t('mapping.manual')}</Badge>}
                  </span>
                </span>
                <Icon name="chevronRight" size={18} />
              </button>
            );
          }} />
        )}
      </div>
      <div className="pad epgmap__reset">
        {confirmReset ? (
          <div className="source-alert">
            <p>{t('mapping.reset')}?</p>
            <div className="row">
              <Button variant="secondary" onClick={() => setConfirmReset(false)}>{t('common.cancel')}</Button>
              <Button variant="ghost" className="danger" onClick={() => { channelPrefs.resetGuideMappings(id); setConfirmReset(false); }}>{t('common.confirm')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" icon="refresh" disabled={!epgMap || Object.keys(epgMap).length === 0} onClick={() => setConfirmReset(true)}>{t('mapping.reset')}</Button>
        )}
      </div>
      <Sheet open={!!editing} size="full" title={editing ? t('mapping.choose', { name: editing.name }) : ''} onClose={() => setEditing(undefined)} closeLabel={t('common.close')}>
        {editing && (
          <GuidePicker key={editing.key} guide={guide.channels} current={effective(editing)} manual={epgMap?.[editing.key] !== undefined} suggestion={editing.name}
            onPick={(gid) => { channelPrefs.setEpgMapping(id, editing.key, gid); setEditing(undefined); }} />
        )}
      </Sheet>
    </div>
  );
}

function GuidePicker({ guide, current, manual, suggestion, onPick }: { guide: GuideChannel[]; current: string; manual: boolean; suggestion: string; onPick: (gid: string | null | undefined) => void }) {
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
      <div className="epgmap-picker__fixed">
        <Button variant="secondary" disabled={!manual} onClick={() => onPick(undefined)}>{t('mapping.clear')}</Button>
        <Button variant="ghost" onClick={() => onPick(null)}>{t('mapping.setNone')}</Button>
      </div>
      {guide.length === 0 ? <p className="source-warning">{t('mapping.noGuideChannels')}</p> : (
        <ul className="epgmap-picker__list" aria-label={t('mapping.searchGuide')}>
          {shown.map((g) => (
            <li key={g.id}>
              <button type="button" className={`epgmap-option${g.id === current ? ' is-selected' : ''}`} aria-pressed={g.id === current} onClick={() => onPick(g.id)}>
                <span><strong>{g.name}</strong><small className="nx-caption nx-muted"> {g.id}</small></span>
                {g.id === current && <Icon name="check" size={18} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {results.length > shown.length && <p className="nx-caption nx-muted">{t('mapping.more', { shown: formatNumber(shown.length), total: formatNumber(results.length) })}</p>}
    </div>
  );
}
