import { afterEach, describe, expect, it } from 'vitest';
import { CHANNEL_PREFS_KEY, channelPrefs, exportPrefs, importPrefs } from './channelPrefs';
import { SourceManager } from '../sources/SourceManager';
import { DemoRepository, SourcesRepository } from '../data/repository';
import { runGuideJob } from '../sources/guide';

afterEach(() => channelPrefs.reload());

const PLAYLIST = '#EXTM3U\n#EXTINF:-1 tvg-chno="1" group-title="News",One\nhttp://h/1.m3u8\n#EXTINF:-1 tvg-chno="2" group-title="News",Two\nhttp://h/2.m3u8\n#EXTINF:-1 tvg-chno="3" group-title="Kids",Three\nhttp://h/3.m3u8\n';

describe('channel prefs store', () => {
  it('persists edits keyed by source and channel key', () => {
    channelPrefs.setChannelHidden('s', 's:name:one', true);
    channelPrefs.setGroupFavorite('s', 'Kids', true);
    channelPrefs.moveGroup('s', ['News', 'Kids'], 'Kids', 'top');
    channelPrefs.setChannelNumber('s', 's:name:two', 42);
    channelPrefs.setEpgMapping('s', 's:name:two', 'RTP1.pt');
    expect(JSON.parse(localStorage.getItem(CHANNEL_PREFS_KEY)!).sources.s).toMatchObject({
      hiddenChannels: ['s:name:one'], favoriteGroups: ['Kids'], groupOrder: ['Kids', 'News'], numbers: { 's:name:two': 42 }, epgMap: { 's:name:two': 'RTP1.pt' },
    });
    expect(channelPrefs.manualGuideIds('s')).toEqual(['RTP1.pt']);
    channelPrefs.resetLayout('s');
    expect(channelPrefs.forSource('s')).toEqual({ epgMap: { 's:name:two': 'RTP1.pt' } });
    channelPrefs.setEpgMapping('s', 's:name:two', undefined);
    expect(channelPrefs.manualGuideIds('s')).toEqual([]);
    channelPrefs.forget('s');
    expect(channelPrefs.get().sources).toEqual({});
  });

  it('exports and imports with source id remapping, ignoring unknown and invalid entries', () => {
    channelPrefs.setChannelHidden('old', 'old:id:x', true);
    channelPrefs.setChannelNumber('old', 'old:id:x', 7);
    channelPrefs.setHideDuplicates('other', true);
    const backup = JSON.parse(JSON.stringify(exportPrefs()));
    channelPrefs.forget('old');
    channelPrefs.forget('other');
    importPrefs(backup, { old: 'new' });
    expect(channelPrefs.get().sources).toEqual({ new: { hiddenChannels: ['new:id:x'], numbers: { 'new:id:x': 7 } } });
    importPrefs('garbage', { old: 'new2' });
    importPrefs({ channelPrefs: { sources: { old: { numbers: { a: -5 } } } } }, { old: 'n3' });
    expect(channelPrefs.forSource('n3')).toEqual({ numbers: {} });
  });

  it('is applied in one place: the repository (hidden channels appear nowhere, numbers stay unique)', async () => {
    const manager = new SourceManager({ fetch: () => Promise.reject(new TypeError('x')), parseGuide: async (j) => runGuideJob(j) });
    const repo = new SourcesRepository(manager, new DemoRepository({ latency: 0, fail: false }));
    const s = await manager.add({ type: 'm3u-file', name: 'P', text: PLAYLIST, declaredAuthorized: true });
    await manager.sync(s.id);
    const all = await repo.channels();
    const one = all.find((c) => c.name === 'One')!;
    channelPrefs.setChannelHidden(s.id, one.key, true);
    channelPrefs.setGroupFavorite(s.id, 'Kids', true);
    channelPrefs.setChannelNumber(s.id, all.find((c) => c.name === 'Three')!.key, 2);
    const after = await repo.channels();
    expect(after.some((c) => c.key === one.key)).toBe(false);
    const mine = after.filter((c) => c.sourceId === s.id);
    expect(mine.map((c) => [c.name, c.number])).toEqual([['Three', 2], ['Two', expect.any(Number)]]);
    const numbers = after.map((c) => c.number);
    expect(new Set(numbers).size).toBe(numbers.length);
    // The demo source's channels can be customised too (no sourceId on demo channels).
    await manager.update('demo', { enabled: true }); // retired automatically when the user added a source
    const demo = (await repo.channels()).find((c) => !c.sourceId)!;
    channelPrefs.setChannelHidden('demo', demo.key, true);
    expect((await repo.channels()).some((c) => c.key === demo.key)).toBe(false);
  });
});
