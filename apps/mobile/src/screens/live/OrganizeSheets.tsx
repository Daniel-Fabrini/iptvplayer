import { useState, type FormEvent } from 'react';
import { variantQuality, type Channel, type VariantGroup } from '@nexus/core';
import { Badge, Button, CheckField, Icon, Sheet, TextField } from '@nexus/ui';
import { organize, resolveCustomGroups, useOrganize } from '../../state/organize';
import { useT } from '../../i18n';
import { useVariantChoices } from '../../state/channelVariants';

/**
 * The versions of one channel (quality variants: SD / HD / FHD / 4K, ², exact copies): play one — which also makes it
 * the channel's preferred version — set the preferred one without playing, or split a wrong match. Labels are short
 * ("FHD²", "Alternativa 2"); a version protected by the parental PIN says so and asks for the PIN when played.
 */
export function VariantsSheet({ channel, group, splitKeys, isLocked, onClose, onPlay, onPrefer, onSplit }: {
  channel: Channel | null;
  group?: VariantGroup;
  splitKeys: readonly string[];
  /** Playing this version needs the parental PIN first. */
  isLocked?: (c: Channel) => boolean;
  onClose: () => void;
  onPlay: (c: Channel, groupId?: string) => void;
  onPrefer: (groupId: string, key: string) => void;
  onSplit: (key: string, split: boolean) => void;
}) {
  const t = useT();
  const choices = useVariantChoices(group);
  const rows = choices.length ? choices : channel ? [{ channel, label: variantQuality(channel.name).quality ?? t('variants.unknownQuality') }] : [];
  return (
    <Sheet open={!!channel} title={channel ? t('variants.title', { name: channel.name }) : ''} closeLabel={t('common.close')} onClose={onClose}>
      {channel && (
        <div className="stack-sm live-variants">
          <p className="nx-caption nx-muted">{t('variants.hint')}</p>
          {rows.map(({ channel: v, label }, i) => {
            const preferred = group?.preferred.key === v.key;
            const locked = isLocked?.(v) ?? false;
            return (
              <div key={v.key} className="live-variant">
                <div className="live-variant__main">
                  <strong className="live-variant__label">{label}</strong>
                  <span className="nx-caption nx-muted">{v.name}{' · '}{v.group}</span>
                  <span className="row live-variant__badges">
                    {preferred && <Badge tone="neutral">{t('variants.preferred')}</Badge>}
                    {locked && <Badge tone="neutral"><Icon name="lock" size={12} /> {t('variants.locked')}</Badge>}
                  </span>
                </div>
                <div className="row live-variant__actions">
                  <Button size="md" icon={locked ? 'lock' : 'play'} onClick={() => onPlay(v, group?.id)} aria-label={t('variants.play', { name: v.name })}
                    {...(i === 0 ? { 'data-autofocus': '' } : {})}>{label}</Button>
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
