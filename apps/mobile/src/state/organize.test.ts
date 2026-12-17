import { describe, expect, it } from 'vitest';
import type { Channel } from '@nexus/core';
import { ORGANIZE_KEY, organize, resolveCustomGroups, sanitizeOrganize } from './organize';
import { backupParts, createBackup, restoreBackup } from './backup';
import { channelPrefs } from './channelPrefs';

const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: '', group: 'G', url: `http://x/${key}`, ...extra });
const list = [ch('s:1', 'Sport TV 1', { country: 'PT' }), ch('s:2', 'RTP 1', { country: 'PT' }), ch('s:3', 'BBC', { country: 'GB' })];

describe('organize store', () => {
  it('creates, edits and persists custom groups', () => {
    const a = organize.createGroup('  Desporto ');
    const b = organize.createGroup('Kids');
    organize.addChannel(a, 's:2');
    organize.addChannel(a, 's:3');
    organize.renameGroup(a, 'Sport');
    organize.setGroupFavorite(b, true);
    organize.moveGroup(b, 'top');
    organize.setGroupHidden(a, true);
    const saved = JSON.parse(localStorage.getItem(ORGANIZE_KEY)!);
    expect(saved.groups.map((g: { name: string }) => g.name)).toEqual(['Kids', 'Sport']);
    organize.reload();
    expect(organize.get().groups[1]).toMatchObject({ name: 'Sport', channels: ['s:2', 's:3'], hidden: true });
  });

  it('resolves members from manual adds and rules, minus exclusions, in custom order', () => {
    const g = organize.createGroup('Portugal');
    organize.addChannel(g, 's:3');
    organize.addRule({ name: 'PT', enabled: true, targetGroupId: g, criteria: [{ field: 'country', value: 'PT' }] });
    expect(resolveCustomGroups(organize.get(), list)[0]!.keys).toEqual(['s:3', 's:1', 's:2']);
    organize.removeChannel(g, 's:1');
    organize.moveChannel(g, ['s:3', 's:2'], 's:2', 'top');
    expect(resolveCustomGroups(organize.get(), list)[0]!.keys).toEqual(['s:2', 's:3']);
    organize.addChannel(g, 's:1');
    expect(resolveCustomGroups(organize.get(), list)[0]!.keys).toContain('s:1');
    // Channels not in the list (hidden / source disabled) are skipped.
    expect(resolveCustomGroups(organize.get(), list.slice(0, 1))[0]!.keys).toEqual(['s:1']);
  });

  it('deleting a group removes its rules and can be undone', () => {
    const g = organize.createGroup('X');
    organize.addRule({ name: 'r', enabled: true, targetGroupId: g, criteria: [{ field: 'nameContains', value: 'a' }] });
    const before = organize.get();
    organize.deleteGroups([g]);
    expect(organize.get()).toMatchObject({ groups: [], rules: [] });
    organize.restore(before);
    expect(organize.get().groups).toHaveLength(1);
    expect(organize.get().rules).toHaveLength(1);
  });

  it('reorders and toggles rules; variants choices persist', () => {
    const g = organize.createGroup('X');
    const r1 = organize.addRule({ name: 'one', enabled: false, targetGroupId: g, criteria: [] });
    const r2 = organize.addRule({ name: 'two', enabled: false, targetGroupId: g, criteria: [] });
    organize.moveRule(r2, -1);
    organize.updateRule(r1, { enabled: true });
    expect(organize.get().rules.map((r) => [r.id, r.enabled])).toEqual([[r2, false], [r1, true]]);
    organize.setPreferredVariant('PT|rtp1', 's:2');
    organize.setSplit('s:9', true);
    organize.reload();
    expect(organize.get()).toMatchObject({ preferredVariant: { 'PT|rtp1': 's:2' }, splitVariants: ['s:9'] });
    organize.setSplit('s:9', false);
    expect(organize.get().splitVariants).toEqual([]);
  });

  it('sanitizes untrusted data', () => {
    expect(sanitizeOrganize('x').groups).toEqual([]);
    const s = sanitizeOrganize({ groups: [{ id: 'a', name: 'A', channels: ['k', 5] }, { id: 'a', name: 'dup' }, { name: 'no id' }], rules: [{ id: 'r', targetGroupId: 'missing', criteria: [] }] });
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0]!.channels).toEqual(['k']);
    expect(s.rules).toEqual([]);
  });

  it('is part of backups, with channel keys remapped to restored sources', async () => {
    expect(backupParts().some((p) => p.id === 'organize')).toBe(true);
    const g = organize.createGroup('Fav');
    organize.addChannel(g, 'old:id:x');
    const file = await createBackup();
    organize.deleteGroups([g]);
    await restoreBackup({ organize: JSON.parse(JSON.stringify(file.parts!.organize)) }, { mode: 'merge', parentalAuthorised: false, parts: ['organize'] });
    expect(organize.get().groups[0]!.channels).toEqual(['old:id:x']);
  });

  it('channelPrefs hides and restores many channels at once', () => {
    channelPrefs.setChannelsHidden({ s: ['s:1', 's:2'], t: ['t:1'] }, true);
    expect(channelPrefs.forSource('s').hiddenChannels).toEqual(['s:1', 's:2']);
    channelPrefs.setChannelsHidden({ s: ['s:1'] }, false);
    expect(channelPrefs.forSource('s').hiddenChannels).toEqual(['s:2']);
    expect(channelPrefs.forSource('t').hiddenChannels).toEqual(['t:1']);
  });
});
