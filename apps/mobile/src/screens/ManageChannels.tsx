import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { checkChannelNumber, groupVariants, orderedGroups, orderedSourceChannels, type Channel, type SourceChannelPrefs } from '@nexus/core';
import { Badge, Button, Icon, IconButton, SearchField, SegmentedControl, Sheet } from '@nexus/ui';
import { useChannels, useSourceManager } from '../data/DataContext';
import { VirtualList } from '../layout/VirtualList';
import { useSources } from '../sources/useSources';
import { useDebounced, useRemembered, useScrollMemory, useSourceChannels } from '../sources/useSourceChannels';
import { channelPrefs, hideDuplicatesOn, useChannelPrefs } from '../state/channelPrefs';
import { useOrganize } from '../state/organize';
import { library, useLibrary } from '../state/library';
import { useParental } from '../state/parentalPin';
import { formatNumber, useT } from '../i18n';
import { ActionBar, ChoiceSheet, DestructiveRow, FormField, SettingsPage, SettingsState, ToggleRow } from './settings/SettingsKit';
import { maskCredentials } from './settings/maskCredentials';
import './Organize.css';
import './ManageChannels.css';

const ALL = '\u0000all';
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Channel and group management for one source (/sources/:id/manage): hide, reorder, favourite groups,
 * renumber, hide duplicates. Changes are stored per source (state/channelPrefs) and applied in one
 * place, the repository, so Live TV, Home, the guide and zapping all follow them.
 */
export function ManageChannels() {
  const t = useT();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const manager = useSourceManager();
  const { sources } = useSources();
  const source = sources?.find((s) => s.id === id);
  const { channels: raw, error } = useSourceChannels(id);
  const allPrefs = useChannelPrefs();
  const prefs: SourceChannelPrefs = allPrefs.sources[id] ?? {};
  const org = useOrganize();
  const [tab, setTab] = useRemembered<'channels' | 'groups'>(`manage:${id}:tab`, 'channels');
  const [group, setGroup] = useRemembered<string>(`manage:${id}:group`, ALL);
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 200);
  const [pickGroup, setPickGroup] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => (raw ? orderedGroups(raw, prefs) : []), [raw, prefs]);
  const ordered = useMemo(() => (raw ? orderedSourceChannels(raw, prefs) : []), [raw, prefs]);
  // Other versions of a channel in this source (quality variants and exact copies): with "Hide duplicate channels" on,
  // they are listed inside their channel (its preferred version), never removed.
  const dupInfo = useMemo(() => {
    const extra = new Set<string>();
    const hiddenKeys = new Set(prefs.hiddenChannels ?? []), hiddenGroups = new Set(prefs.hiddenGroups ?? []);
    const shown = (raw ?? []).filter((c) => !hiddenKeys.has(c.key) && !hiddenGroups.has(c.group));
    for (const g of groupVariants(shown, { split: org.splitVariants, preferred: org.preferredVariant })) {
      for (const c of g.variants) if (c.key !== g.preferred.key) extra.add(c.key);
    }
    return extra;
  }, [raw, prefs.hiddenChannels, prefs.hiddenGroups, org.splitVariants, org.preferredVariant]);
  const dedupeOn = hideDuplicatesOn(allPrefs, id);
  const shown = useMemo(() => {
    const needle = fold(q.trim());
    return ordered.filter((c) => (group === ALL || c.group === group) && (!needle || fold(c.name).includes(needle)));
  }, [ordered, group, q]);

  useScrollMemory(listRef, `manage:${id}:${tab}`, !!raw);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(`/sources/${encodeURIComponent(id)}`));
  const tabs = (
    <SegmentedControl label={t('manage.title')} value={tab} onChange={setTab}
      options={[{ value: 'channels', label: t('manage.channels') }, { value: 'groups', label: t('manage.groups') }]} />
  );
  const shell = (body: ReactNode, toolbar?: ReactNode) => (
    <SettingsPage title={t('manage.title')} subtitle={source ? maskCredentials(source.name) : undefined} onBack={back} width="wide" className="manage" toolbar={toolbar}>{body}</SettingsPage>
  );

  if (!manager) return shell(<SettingsState kind="empty" title={t('sources.notAvailable')} />);
  if (sources && !source) return shell(<SettingsState kind="empty" title={t('detail.notFound')} />);
  if (error) return shell(<SettingsState kind="error" title={t('sources.storageError')} message={maskCredentials(error.message)} />);
  if (!raw) return shell(<SettingsState kind="loading" />);
  if (raw.length === 0) return shell(<SettingsState kind="empty" icon="grid" title={t('manage.notSynced')} />);

  const groupCounts = new Map<string, number>();
  for (const c of raw) groupCounts.set(c.group, (groupCounts.get(c.group) ?? 0) + 1);

  return shell(<>
    <div className="set-columns manage__top">
      <div className="set-group">
        <ToggleRow icon="filter" label={t('manage.hideDuplicates')} checked={dedupeOn} onChange={(v) => channelPrefs.setHideDuplicates(id, v)}
          description={dupInfo.size > 0 ? t('manage.duplicatesFound', { count: dupInfo.size }) : undefined} />
      </div>
      <p className="set-section__desc manage__lock"><Icon name="lock" size={15} />{t('manage.lockHint')}</p>
    </div>

    {tab === 'channels' && (
      <div className="manage__filters">
        <SearchField aria-label={t('manage.search')} placeholder={t('manage.search')} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
        <Button variant="secondary" icon="filter" onClick={() => setPickGroup(true)}>{group === ALL ? t('manage.allGroups') : group}</Button>
      </div>
    )}

    <div ref={listRef} className="manage__list">
      {tab === 'groups' ? (
        <div className="set-group">
          <ul className="organize-list" aria-label={t('manage.groups')}>
            {groups.map((g, i) => (
              <GroupRow key={g} sourceId={id} group={g} index={i} order={groups} prefs={prefs} count={groupCounts.get(g) ?? 0} />
            ))}
          </ul>
        </div>
      ) : (<>
        <p className="set-count" role="status">{t('manage.count', { count: shown.length })}</p>
        {shown.length === 0 ? <SettingsState kind="empty" compact title={t('manage.noChannels')} /> : (
          <div className="set-group set-vlist"><ChannelRows sourceId={id} channels={shown} ordered={ordered} prefs={prefs} duplicates={dedupeOn ? dupInfo : new Set()} /></div>
        )}
      </>)}
    </div>

    <div className="set-group">
      <DestructiveRow icon="refresh" label={t('manage.restore')} confirmMessage={t('manage.restoreConfirm')} confirmLabel={t('common.confirm')}
        onConfirm={() => channelPrefs.resetLayout(id)} />
    </div>

    <ChoiceSheet open={pickGroup} title={t('manage.groupFilter')} value={group}
      options={[{ value: ALL, label: t('manage.allGroups'), detail: formatNumber(raw.length) }, ...groups.map((g) => ({ value: g, label: g || '—', detail: formatNumber(groupCounts.get(g) ?? 0) }))]}
      onChange={(g) => { setGroup(g); setPickGroup(false); }} onClose={() => setPickGroup(false)} />
  </>, tabs);
}

function GroupRow({ sourceId, group, index, order, prefs, count }: { sourceId: string; group: string; index: number; order: string[]; prefs: SourceChannelPrefs; count: number }) {
  const t = useT();
  const hidden = (prefs.hiddenGroups ?? []).includes(group);
  const fav = (prefs.favoriteGroups ?? []).includes(group);
  const name = group || '—';
  return (
    <li className={`set-list-row manage-row${hidden ? ' is-hidden' : ''}`}>
      <span className="set-list-row__main">
        <strong className="set-list-row__name">{name}</strong>
        <span className="set-list-row__meta">{t('manage.count', { count })}{hidden ? ` · ${t('manage.hidden')}` : ''}{fav ? ` · ${t('manageUi.favourite')}` : ''}</span>
      </span>
      <span className="set-list-row__actions">
        <IconButton icon="star" label={t('manage.favGroup', { name })} active={fav} aria-pressed={fav} onClick={() => channelPrefs.setGroupFavorite(sourceId, group, !fav)} />
        <IconButton icon={hidden ? 'lockOpen' : 'close'} label={hidden ? t('manage.show', { name }) : t('manage.hide', { name })} aria-pressed={hidden}
          onClick={() => channelPrefs.setGroupHidden(sourceId, group, !hidden)} />
        <IconButton icon="prev" label={t('manage.moveTop', { name })} disabled={index === 0} onClick={() => channelPrefs.moveGroup(sourceId, order, group, 'top')} />
        <IconButton icon="chevronRight" className="manage-up" label={t('manage.moveUp', { name })} disabled={index === 0} onClick={() => channelPrefs.moveGroup(sourceId, order, group, -1)} />
        <IconButton icon="chevronRight" className="manage-down" label={t('manage.moveDown', { name })} disabled={index === order.length - 1} onClick={() => channelPrefs.moveGroup(sourceId, order, group, 1)} />
      </span>
    </li>
  );
}

function ChannelRows({ sourceId, channels, ordered, prefs, duplicates }: { sourceId: string; channels: Channel[]; ordered: Channel[]; prefs: SourceChannelPrefs; duplicates: Set<string> }) {
  const t = useT();
  const lib = useLibrary();
  const parental = useParental();
  const customised = useChannels().data;
  const [editing, setEditing] = useState<Channel>();
  const hidden = useMemo(() => new Set(prefs.hiddenChannels ?? []), [prefs.hiddenChannels]);
  const hiddenGroups = useMemo(() => new Set(prefs.hiddenGroups ?? []), [prefs.hiddenGroups]);
  const favs = useMemo(() => new Set(lib.favoriteChannels), [lib.favoriteChannels]);
  const numberOf = useMemo(() => new Map((customised ?? []).map((c) => [c.key, c.number])), [customised]);
  // Channel keys per group, in the arranged order (moves happen within a group).
  const groupKeys = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of ordered) { const l = m.get(c.group); if (l) l.push(c.key); else m.set(c.group, [c.key]); }
    return m;
  }, [ordered]);

  return (<>
    <VirtualList label={t('manage.channels')} items={channels} rowHeight={72} getKey={(c) => c.key} render={(c) => {
      const keys = groupKeys.get(c.group) ?? [];
      const pos = keys.indexOf(c.key);
      const isHidden = hidden.has(c.key) || hiddenGroups.has(c.group);
      const fav = favs.has(c.key);
      const number = prefs.numbers?.[c.key] ?? numberOf.get(c.key) ?? c.number;
      return (
        <div className={`set-list-row manage-row${isHidden ? ' is-hidden' : ''}`}>
          <button type="button" className="set-list-row__number" aria-label={t('manage.numberFor', { name: c.name })} onClick={() => setEditing(c)}>
            {number ?? '—'}
          </button>
          <span className="set-list-row__main">
            <strong className="set-list-row__name">{c.name}</strong>
            <span className="set-list-row__meta">
              {c.group || '—'}
              {isHidden && <Badge tone="demo">{t('manage.hidden')}</Badge>}
              {duplicates.has(c.key) && <Badge tone="neutral">{t('manage.dupOf')}</Badge>}
              {parental.locked.has(c.key) && <Badge tone="live">{t('manage.locked')}</Badge>}
            </span>
          </span>
          <span className="set-list-row__actions">
            <IconButton icon="star" label={t('manage.favChannel', { name: c.name })} active={fav} aria-pressed={fav} onClick={() => library.toggleFavoriteChannel(c.key)} />
            <IconButton icon={hidden.has(c.key) ? 'lockOpen' : 'close'} label={hidden.has(c.key) ? t('manage.show', { name: c.name }) : t('manage.hide', { name: c.name })}
              aria-pressed={hidden.has(c.key)} onClick={() => channelPrefs.setChannelHidden(sourceId, c.key, !hidden.has(c.key))} />
            <IconButton icon="chevronRight" className="manage-up" label={t('manage.moveUp', { name: c.name })} disabled={pos <= 0} onClick={() => channelPrefs.moveChannel(sourceId, c.group, keys, c.key, -1)} />
            <IconButton icon="chevronRight" className="manage-down" label={t('manage.moveDown', { name: c.name })} disabled={pos < 0 || pos === keys.length - 1} onClick={() => channelPrefs.moveChannel(sourceId, c.group, keys, c.key, 1)} />
          </span>
        </div>
      );
    }} />
    <Sheet open={!!editing} className="set-sheet" title={editing ? t('manage.numberFor', { name: editing.name }) : ''} onClose={() => setEditing(undefined)} closeLabel={t('common.close')}>
      {editing && <NumberForm key={editing.key} sourceId={sourceId} channel={editing} current={prefs.numbers?.[editing.key]} customised={customised ?? []} onDone={() => setEditing(undefined)} />}
    </Sheet>
  </>);
}

function NumberForm({ sourceId, channel, current, customised, onDone }: { sourceId: string; channel: Channel; current?: number; customised: readonly Channel[]; onDone: () => void }) {
  const t = useT();
  const [value, setValue] = useState(String(current ?? channel.number ?? ''));
  const [problem, setProblem] = useState<string>();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(value);
    const check = checkChannelNumber(n, channel.key, customised);
    if (!check.ok) {
      setProblem(check.reason === 'range' ? t('manage.numberRange') : t('manage.numberConflict', { number: n, name: check.conflictName }));
      return;
    }
    channelPrefs.setChannelNumber(sourceId, channel.key, n);
    onDone();
  };
  return (
    <form className="set-form manage__number" onSubmit={submit} noValidate>
      <FormField label={t('manage.number')} inputMode="numeric" pattern="[0-9]*" value={value} autoFocus
        onChange={(v) => { setValue(v.replace(/\D/g, '').slice(0, 5)); setProblem(undefined); }} error={problem} />
      <ActionBar>
        <Button type="submit" icon="check">{t('manage.setNumber')}</Button>
        {current !== undefined && (
          <Button variant="secondary" onClick={() => { channelPrefs.setChannelNumber(sourceId, channel.key, undefined); onDone(); }}>{t('manage.clearNumber')}</Button>
        )}
      </ActionBar>
    </form>
  );
}
