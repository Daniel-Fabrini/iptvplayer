import { createBackup, openBackup, parseBackup, previewBackup, restoreBackup } from './backup';
import { registerSourceBackupParts } from './backupSources';
import { channelPrefs } from './channelPrefs';
import { refreshSettings } from './refresh';
import { getLockedChannels, parental, setChannelLocked } from './parentalPin';
import { SourceManager } from '../sources/SourceManager';

const PLAYLIST = '#EXTM3U\n#EXTINF:-1 group-title="News",One\nhttp://h/1.m3u8\n';

async function freshManager() {
  const manager = new SourceManager({ fetch: async () => new Response(PLAYLIST) });
  for (const s of await manager.list()) if (s.type !== 'demo') await manager.remove(s.id);
  registerSourceBackupParts(manager);
  return manager;
}

afterEach(() => { channelPrefs.reload(); refreshSettings.reload(); });

describe('backup of sources and per-source settings', () => {
  it('restores sources with their connection details (password backup), remaps channel prefs and keeps the update interval', async () => {
    const manager = await freshManager();
    const s = await manager.add({ type: 'm3u-url', name: 'Home list', url: 'https://p.test/l.m3u?username=u&password=p', declaredAuthorized: true });
    channelPrefs.setGroupHidden(s.id, 'News', true);
    refreshSettings.set({ interval: '6h' });

    const text = JSON.stringify(await createBackup({ password: 'long enough password' }));
    expect(text).not.toContain('p.test'); // encrypted

    // "New device": nothing configured.
    await manager.remove(s.id);
    localStorage.clear(); channelPrefs.reload(); refreshSettings.reload();
    expect(refreshSettings.get().interval).toBe('daily');

    const content = await openBackup(parseBackup(text), 'long enough password');
    const preview = previewBackup(content);
    expect(preview.find((p) => p.part === 'sources')?.summary).toEqual({ counts: { sources: 1 } });
    const r = await restoreBackup(content, { mode: 'merge', parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    const restored = (await manager.list()).filter((x) => x.type !== 'demo');
    expect(restored).toHaveLength(1);
    expect(restored[0]!.name).toBe('Home list');
    expect(restored[0]!.status).toBe('never-synced'); // has its connection details, nothing synced yet
    expect(r.idMap[s.id]).toBe(restored[0]!.id);
    expect(channelPrefs.forSource(restored[0]!.id).hiddenGroups).toEqual(['News']);
    expect(refreshSettings.get().interval).toBe('6h');

    // Merging the same backup again does not duplicate the source.
    await restoreBackup(content, { mode: 'merge', parentalAuthorised: false });
    expect((await manager.list()).filter((x) => x.type !== 'demo')).toHaveLength(1);
  });

  it('a backup without a password never contains addresses or passwords; restored sources ask for them', async () => {
    const manager = await freshManager();
    const s = await manager.add({ type: 'm3u-url', name: 'Secret list', url: 'https://secret.test/l.m3u?username=u&password=hunter22', declaredAuthorized: true });
    const text = JSON.stringify(await createBackup());
    expect(text).not.toContain('secret.test');
    expect(text).not.toContain('hunter22');
    await manager.remove(s.id);
    const content = await openBackup(parseBackup(text));
    expect(previewBackup(content).find((p) => p.part === 'sources')?.summary.warnings).toEqual(['no-secrets']);
    await restoreBackup(content, { mode: 'merge', parentalAuthorised: false });
    const [restored] = (await manager.list()).filter((x) => x.type !== 'demo');
    expect(restored?.status).toBe('needs-credentials');
  });

  it('restored sources keep their id, so channel locks keep applying (even when the parental part is not restored)', async () => {
    const manager = await freshManager();
    const s = await manager.add({ type: 'm3u-url', name: 'Locked list', url: 'https://p.test/l.m3u', declaredAuthorized: true });
    await manager.sync(s.id);
    const [ch] = await manager.channels(s.id);
    setChannelLocked(ch!.key, true);
    const content = await openBackup(parseBackup(JSON.stringify(await createBackup({ password: 'long enough password' }))), 'long enough password');
    await manager.remove(s.id);
    const r = await restoreBackup(content, { mode: 'replace', parts: ['sources'], parentalAuthorised: false });
    expect(r.failed).toEqual([]);
    expect(r.idMap[s.id]).toBe(s.id);
    await manager.sync(s.id);
    const [again] = await manager.channels(s.id);
    expect(again!.key).toBe(ch!.key);
    expect(getLockedChannels()).toContain(again!.key);
    expect(parental().restricted(again!)).toBe(true);
    setChannelLocked(ch!.key, false);
  });
});
