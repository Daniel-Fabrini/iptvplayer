import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, IconButton, SearchField, Sheet, StateView, TextField } from '@nexus/ui';
import { useChannels } from '../data/DataContext';
import { useDebounced } from '../sources/useSourceChannels';
import { organize, resolveCustomGroups, useOrganize, type CustomGroup, type OrganizeState } from '../state/organize';
import { useT } from '../i18n';
import { ConfirmBox, OrganizeHeader, UndoBar } from './Organize';
import './ManageChannels.css';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Members of every custom group against the current (customised) channel list. Memoised. */
export function useResolvedGroups() {
  const s = useOrganize();
  const channels = useChannels().data;
  return useMemo(() => resolveCustomGroups(s, channels ?? []), [s, channels]);
}

/** Settings → Organization → Custom groups: create, rename, delete, favourite, hide, reorder. */
export function CustomGroups() {
  const t = useT();
  const navigate = useNavigate();
  const s = useOrganize();
  const resolved = useResolvedGroups();
  const counts = useMemo(() => new Map(resolved.map((r) => [r.group.id, r.keys.length])), [resolved]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<CustomGroup>();
  const [undo, setUndo] = useState<{ message: string; snapshot: OrganizeState }>();

  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError(t('groups.nameRequired')); return; }
    organize.createGroup(name);
    setName(''); setError('');
  };

  return (
    <div className="screen organize">
      <OrganizeHeader title={t('organize.groups')} />
      <form className="pad organize__create" onSubmit={create}>
        <TextField label={t('groups.newName')} value={name} maxLength={80} error={error || undefined} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" icon="plus">{t('groups.create')}</Button>
      </form>
      {undo && <UndoBar message={undo.message} onUndo={() => { organize.restore(undo.snapshot); setUndo(undefined); }} />}
      {s.groups.length === 0 ? <StateView kind="empty" title={t('groups.empty')} message={t('groups.emptyHint')} /> : (
        <ul className="manage__groups" aria-label={t('organize.groups')}>
          {s.groups.map((g, i) => (
            <li key={g.id} className={`manage-row${g.hidden ? ' is-hidden' : ''}`}>
              <button type="button" className="manage-row__main organize__open" onClick={() => navigate(`/settings/organize/groups/${encodeURIComponent(g.id)}`)} aria-label={t('groups.edit', { name: g.name })}>
                <strong className="manage-row__name">{g.name}</strong>
                <span className="manage-row__badges nx-caption nx-muted">
                  {t('groups.count', { count: counts.get(g.id) ?? 0 })}
                  {g.hidden && <Badge tone="demo">{t('groups.hidden')}</Badge>}
                </span>
              </button>
              <span className="manage-row__actions">
                <IconButton icon="star" label={t('groups.favorite', { name: g.name })} active={g.favorite} onClick={() => organize.setGroupFavorite(g.id, !g.favorite)} />
                <IconButton icon={g.hidden ? 'lockOpen' : 'close'} label={g.hidden ? t('groups.show', { name: g.name }) : t('groups.hide', { name: g.name })} aria-pressed={g.hidden} onClick={() => organize.setGroupHidden(g.id, !g.hidden)} />
                <IconButton icon="chevronRight" className="manage-up" label={t('organize.moveUp', { name: g.name })} disabled={i === 0} onClick={() => organize.moveGroup(g.id, -1)} />
                <IconButton icon="chevronRight" className="manage-down" label={t('organize.moveDown', { name: g.name })} disabled={i === s.groups.length - 1} onClick={() => organize.moveGroup(g.id, 1)} />
                <IconButton icon="trash" label={`${t('groups.delete')}: ${g.name}`} onClick={() => setDeleting(g)} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <div className="pad">
          <ConfirmBox message={t('groups.deleteConfirm', { name: deleting.name })} confirmLabel={t('groups.delete')} onCancel={() => setDeleting(undefined)}
            onConfirm={() => {
              const snapshot = organize.get();
              organize.deleteGroups([deleting.id]);
              setUndo({ message: t('groups.deleted', { name: deleting.name }), snapshot });
              setDeleting(undefined);
            }} />
        </div>
      )}
    </div>
  );
}

/** One custom group: rename, reorder/remove members, add channels, delete. */
export function CustomGroupEditor() {
  const t = useT();
  const navigate = useNavigate();
  const { gid = '' } = useParams();
  const channels = useChannels();
  const resolved = useResolvedGroups();
  const entry = resolved.find((r) => r.group.id === gid);
  const [rename, setRename] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [query, setQuery] = useState('');
  const q = useDebounced(query, 200);
  const byKey = useMemo(() => new Map((channels.data ?? []).map((c) => [c.key, c])), [channels.data]);

  const results = useMemo(() => {
    const needle = fold(q.trim());
    if (!needle) return [];
    return (channels.data ?? []).filter((c) => fold(c.name).includes(needle)).slice(0, 60);
  }, [channels.data, q]);

  if (!entry) {
    return <div className="screen organize"><OrganizeHeader title={t('organize.groups')} fallback="/settings/organize/groups" /><StateView kind="empty" title={t('groups.notFound')} /></div>;
  }
  const { group, keys } = entry;
  const manual = new Set(group.channels);
  const members = new Set(keys);

  return (
    <div className="screen organize">
      <OrganizeHeader title={group.name} fallback="/settings/organize/groups" />
      <form className="pad organize__create" onSubmit={(e) => { e.preventDefault(); if (rename?.trim()) organize.renameGroup(group.id, rename); setRename(undefined); }}>
        <TextField label={t('groups.name')} value={rename ?? group.name} maxLength={80} onChange={(e) => setRename(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={rename === undefined || !rename.trim() || rename.trim() === group.name}>{t('groups.rename')}</Button>
      </form>
      <div className="pad organize__actions">
        <Button icon="plus" onClick={() => setAdding(true)}>{t('groups.addChannels')}</Button>
        <Button variant="ghost" icon="trash" className="danger" onClick={() => setConfirmDelete(true)}>{t('groups.delete')}</Button>
      </div>
      {confirmDelete && (
        <div className="pad">
          <ConfirmBox message={t('groups.deleteConfirm', { name: group.name })} confirmLabel={t('groups.delete')} onCancel={() => setConfirmDelete(false)}
            onConfirm={() => { organize.deleteGroups([group.id]); navigate('/settings/organize/groups', { replace: true }); }} />
        </div>
      )}
      <p className="pad nx-caption nx-muted" role="status">{t('groups.count', { count: keys.length })}</p>
      {keys.length === 0 ? <StateView kind="empty" compact title={t('groups.noMembers')} /> : (
        <ul className="manage__groups" aria-label={group.name}>
          {keys.map((k, i) => {
            const c = byKey.get(k);
            const name = c?.name ?? k;
            return (
              <li key={k} className="manage-row">
                <span className="manage-row__main">
                  <strong className="manage-row__name">{name}</strong>
                  <span className="manage-row__badges nx-caption nx-muted">{c?.group}{!manual.has(k) && <Badge tone="neutral">{t('groups.byRule')}</Badge>}</span>
                </span>
                <span className="manage-row__actions">
                  <IconButton icon="chevronRight" className="manage-up" label={t('organize.moveUp', { name })} disabled={i === 0} onClick={() => organize.moveChannel(group.id, keys, k, -1)} />
                  <IconButton icon="chevronRight" className="manage-down" label={t('organize.moveDown', { name })} disabled={i === keys.length - 1} onClick={() => organize.moveChannel(group.id, keys, k, 1)} />
                  <IconButton icon="close" label={t('groups.remove', { name })} onClick={() => organize.removeChannel(group.id, k)} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Sheet open={adding} title={t('groups.addChannels')} closeLabel={t('common.close')} onClose={() => setAdding(false)}>
        <div className="stack-sm">
          <SearchField aria-label={t('groups.searchChannels')} placeholder={t('groups.searchChannels')} value={query} onChange={(e) => setQuery(e.target.value)} onClear={() => setQuery('')} />
          {!q.trim() && <p className="inline-note">{t('groups.typeToSearch')}</p>}
          <ul className="manage__groups organize__picker">
            {results.map((c) => {
              const inGroup = members.has(c.key);
              return (
                <li key={c.key} className="manage-row">
                  <span className="manage-row__main"><strong className="manage-row__name">{c.name}</strong><span className="nx-caption nx-muted">{c.group}</span></span>
                  <IconButton icon={inGroup ? 'check' : 'plus'} active={inGroup} label={inGroup ? t('groups.remove', { name: c.name }) : t('groups.add', { name: c.name })}
                    onClick={() => (inGroup ? organize.removeChannel(group.id, c.key) : organize.addChannel(group.id, c.key))} />
                </li>
              );
            })}
          </ul>
          <Button variant="secondary" block onClick={() => setAdding(false)}>{t('common.done')}</Button>
        </div>
      </Sheet>
    </div>
  );
}
