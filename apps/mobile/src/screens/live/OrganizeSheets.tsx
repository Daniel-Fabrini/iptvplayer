import { useState, type FormEvent } from 'react';
import { variantQuality, type Channel, type VariantGroup } from '@nexus/core';
import { Badge, Button, CheckField, Sheet, TextField } from '@nexus/ui';
import { organize, resolveCustomGroups, useOrganize } from '../../state/organize';
import { useT } from '../../i18n';

/** Live TV: the versions of one channel (quality variants). Choose the preferred one, play one, or split a wrong match. */
export function VariantsSheet({ channel, group, splitKeys, onClose, onPlay, onPrefer, onSplit }: {
  channel: Channel | null;
  group?: VariantGroup;
  splitKeys: readonly string[];
  onClose: () => void;
  onPlay: (c: Channel) => void;
  onPrefer: (groupId: string, key: string) => void;
  onSplit: (key: string, split: boolean) => void;
}) {
  const t = useT();
  return (
    <Sheet open={!!channel} title={channel ? t('variants.title', { name: channel.name }) : ''} closeLabel={t('common.close')} onClose={onClose}>
      {channel && (
        <div className="stack-sm live-variants">
          <p className="nx-caption nx-muted">{t('variants.hint')}</p>
          {(group?.variants ?? [channel]).map((v) => {
            const q = variantQuality(v.name).quality;
            const preferred = group?.preferred.key === v.key;
            return (
              <div key={v.key} className="live-variant">
                <div className="live-variant__main">
                  <strong>{v.name}</strong>
                  <span className="nx-caption nx-muted">{v.group}{' · '}{q ?? t('variants.unknownQuality')}</span>
                  {preferred && <Badge tone="neutral">{t('variants.preferred')}</Badge>}
                </div>
                <div className="row live-variant__actions">
                  <Button size="md" icon="play" onClick={() => onPlay(v)} aria-label={t('variants.play', { name: v.name })}>{q ?? '▶'}</Button>
                  {group && !preferred && <Button size="md" variant="secondary" onClick={() => onPrefer(group.id, v.key)}>{t('variants.setPreferred')}</Button>}
                  {group && <Button size="md" variant="ghost" onClick={() => { onSplit(v.key, true); if (v.key === channel.key) onClose(); }}>{t('variants.split')}</Button>}
                  {splitKeys.includes(v.key) && <Button size="md" variant="ghost" onClick={() => onSplit(v.key, false)}>{t('variants.unsplit')}</Button>}
                </div>
              </div>
            );
          })}
          <Button variant="secondary" block onClick={onClose}>{t('common.done')}</Button>
        </div>
      )}
    </Sheet>
  );
}

/** Live TV: a channel's custom groups (add/remove, create a group with it) and "group with its versions again". */
export function ChannelGroupsSheet({ channel, onClose }: { channel: Channel | null; onClose: () => void }) {
  const t = useT();
  const s = useOrganize();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const members = channel ? resolveCustomGroups(s, [channel]) : [];
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!channel) return;
    if (!name.trim()) { setError(t('groups.nameRequired')); return; }
    organize.addChannel(organize.createGroup(name), channel.key);
    setName(''); setError('');
  };
  return (
    <Sheet open={!!channel} title={channel ? t('groups.channelMenu', { name: channel.name }) : ''} closeLabel={t('common.close')} onClose={onClose}>
      {channel && (
        <div className="stack-sm">
          {members.map(({ group, keys }) => (
            <CheckField key={group.id} checked={keys.includes(channel.key)}
              onChange={(v) => (v ? organize.addChannel(group.id, channel.key) : organize.removeChannel(group.id, channel.key))}>
              {group.name}{group.hidden ? ` · ${t('groups.hidden')}` : ''}
            </CheckField>
          ))}
          <form className="organize__create" onSubmit={create}>
            <TextField label={t('groups.newName')} value={name} maxLength={80} error={error || undefined} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="secondary" icon="plus">{t('groups.create')}</Button>
          </form>
          {s.splitVariants.includes(channel.key) && <Button variant="ghost" block onClick={() => organize.setSplit(channel.key, false)}>{t('variants.unsplit')}</Button>}
          <Button variant="secondary" block onClick={onClose}>{t('common.done')}</Button>
        </div>
      )}
    </Sheet>
  );
}
