import {
  applyChannelPrefs, assignUniqueNumbers, checkChannelNumber, findSourceDuplicates, moveItem, normalizeChannels, orderedGroups, orderedSourceChannels, parseM3U,
  remapPrefsSourceIds, sanitizeChannelPrefs, xtreamStreamsToChannels, type Channel, type ChannelPrefs,
} from '../src';

const c = (sourceId: string, name: string, group: string, extra: Partial<Channel> = {}): Channel =>
  ({ key: `${sourceId}:name:${name.toLowerCase()}`, sourceId, epgId: '', name, group, url: `http://h/${sourceId}/${encodeURIComponent(name)}`, ...extra });

const A = [
  c('a', 'One', 'News', { number: 1 }),
  c('a', 'Two', 'News', { number: 2 }),
  c('a', 'Three', 'Sports', { number: 3 }),
  c('a', 'Four', 'Kids', { number: 4 }),
];
const B = [c('b', 'Other', 'News', { number: 1 })];

describe('orderedSourceChannels', () => {
  it('lists every channel (hidden included) in the arranged order', () => {
    const p = { hiddenChannels: ['a:name:one'], hiddenGroups: ['Kids'], favoriteGroups: ['Sports'], channelOrder: { News: ['a:name:two'] } };
    expect(orderedSourceChannels(A, p).map((x) => x.name)).toEqual(['Three', 'Two', 'One', 'Four']);
  });
});

describe('applyChannelPrefs', () => {
  it('without prefs keeps order and makes numbers unique (first claim wins)', () => {
    const out = applyChannelPrefs([...A, ...B]);
    expect(out.map((x) => [x.name, x.number])).toEqual([['One', 1], ['Two', 2], ['Three', 3], ['Four', 4], ['Other', 5]]);
  });

  it('hides groups and channels everywhere', () => {
    const prefs: ChannelPrefs = { sources: { a: { hiddenGroups: ['Kids'], hiddenChannels: ['a:name:two'] } } };
    expect(applyChannelPrefs(A, prefs).map((x) => x.name)).toEqual(['One', 'Three']);
  });

  it('orders groups (favourites first) and channels inside a group, keyed by name/key not index', () => {
    const prefs: ChannelPrefs = { sources: { a: { groupOrder: ['Kids', 'News'], favoriteGroups: ['Sports'], channelOrder: { News: ['a:name:two'] } } } };
    expect(applyChannelPrefs(A, prefs).map((x) => x.name)).toEqual(['Three', 'Four', 'Two', 'One']);
    // A refresh that adds and reorders channels keeps the customisation.
    const refreshed = [c('a', 'Zero', 'News', { number: 9 }), ...[...A].reverse()];
    expect(applyChannelPrefs(refreshed, prefs).map((x) => x.name)).toEqual(['Three', 'Four', 'Two', 'Zero', 'One']);
    expect(orderedGroups(A, prefs.sources.a)).toEqual(['Sports', 'Kids', 'News']);
  });

  it('user numbers win over provider numbers; the displaced channel gets a free number', () => {
    const prefs: ChannelPrefs = { sources: { b: { numbers: { 'b:name:other': 2 } } } };
    const out = applyChannelPrefs([...A, ...B], prefs);
    expect(out.find((x) => x.name === 'Other')!.number).toBe(2);
    expect(out.find((x) => x.name === 'Two')!.number).toBe(5);
    const numbers = out.map((x) => x.number);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('applies manual guide mappings (null = no guide)', () => {
    const prefs: ChannelPrefs = { sources: { a: { epgMap: { 'a:name:one': 'RTP1.pt', 'a:name:two': null } } } };
    const out = applyChannelPrefs(A.map((x) => ({ ...x, epgId: 'auto' })), prefs);
    expect(out.map((x) => x.epgId)).toEqual(['RTP1.pt', '', 'auto', 'auto']);
  });

  it('finds duplicates (same name + group, or same URL) but never removes a channel: every version stays playable', () => {
    const list = [
      c('a', 'RTP 1', 'PT', { key: 'k1' }),
      c('a', 'RTP 1 FHD', 'PT', { key: 'k2' }),
      c('a', 'Mirror', 'Other', { key: 'k3', url: 'http://h/a/RTP%201' }),
      c('a', 'RTP 1', 'Elsewhere', { key: 'k4', url: 'http://h/a/other' }),
    ];
    expect(findSourceDuplicates(list).map((g) => g.map((x) => x.key))).toEqual([['k2', 'k1', 'k3']]);
    // "Hide duplicate channels" is applied by the screens (variant view): the list keeps every copy.
    const out = applyChannelPrefs(list, { sources: { a: { hideDuplicates: true } } });
    expect(out.map((x) => x.key)).toEqual(['k1', 'k2', 'k3', 'k4']);
    expect(out.every((x) => !x.alternates)).toBe(true);
  });
});

describe('channel number validation and helpers', () => {
  it('reports range errors and conflicts', () => {
    const list = applyChannelPrefs(A);
    expect(checkChannelNumber(0, 'a:name:one', list)).toEqual({ ok: false, reason: 'range' });
    expect(checkChannelNumber(100000, 'a:name:one', list)).toEqual({ ok: false, reason: 'range' });
    expect(checkChannelNumber(2.5, 'a:name:one', list)).toEqual({ ok: false, reason: 'range' });
    expect(checkChannelNumber(2, 'a:name:one', list)).toMatchObject({ ok: false, reason: 'conflict', conflictName: 'Two' });
    expect(checkChannelNumber(1, 'a:name:one', list)).toEqual({ ok: true });
    expect(checkChannelNumber(42, 'a:name:one', list)).toEqual({ ok: true });
  });

  it('moves items up, down and to the top', () => {
    expect(moveItem(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 'c', 'top')).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
  });

  it('assigns numbers after the highest without collisions', () => {
    const out = assignUniqueNumbers([c('a', 'x', 'g', { number: 5 }), c('a', 'y', 'g'), c('a', 'z', 'g', { number: 5 })]);
    expect(out.map((x) => x.number)).toEqual([5, 6, 7]);
  });

  it('remaps source ids and key prefixes, and sanitises untrusted data', () => {
    const prefs: ChannelPrefs = { sources: { old: { hiddenChannels: ['old:id:x'], numbers: { 'old:id:x': 7 }, epgMap: { 'old:id:x': null }, channelOrder: { G: ['old:id:x'] } }, gone: { hideDuplicates: true } } };
    expect(remapPrefsSourceIds(prefs, { old: 'new' })).toEqual({ sources: { new: { hiddenChannels: ['new:id:x'], numbers: { 'new:id:x': 7 }, epgMap: { 'new:id:x': null }, channelOrder: { G: ['new:id:x'] } } } });
    expect(sanitizeChannelPrefs({ sources: { s: { hiddenChannels: ['a', 3], numbers: { a: 5, b: -1, c: 'x' }, hideDuplicates: 'yes', epgMap: { a: 'x', b: 5 } }, t: 'bad' } }))
      .toEqual({ sources: { s: { numbers: { a: 5 }, epgMap: { a: 'x' } } } });
    expect(sanitizeChannelPrefs('nope')).toEqual({ sources: {} });
  });
});

describe('performance with 20 000 channels', () => {
  const N = 20_000;
  const m3u = ['#EXTM3U url-tvg="http://epg/guide.xml"'];
  for (let i = 0; i < N; i++) {
    m3u.push(`#EXTINF:-1 tvg-id="ch${i}.pt" tvg-name="PT: Channel ${i}" tvg-logo="http://logo/${i}.png" tvg-chno="${i + 1}" group-title="PT | Group ${i % 200}",PT: Channel ${i} ${i % 3 ? 'HD' : 'FHD'}`);
    m3u.push(`http://provider.test/live/user/pass/${i}.m3u8`);
  }
  const text = m3u.join('\n');

  it('parses, normalises and applies prefs to a 20k M3U well within budget', () => {
    const t0 = performance.now();
    const channels = normalizeChannels(parseM3U(text).channels, { sourceId: 's' });
    const groups = [...new Set(channels.map((x) => x.group))];
    const prefs: ChannelPrefs = {
      sources: {
        s: {
          hiddenGroups: groups.slice(0, 10), favoriteGroups: groups.slice(50, 55), groupOrder: [...groups].reverse(),
          hiddenChannels: channels.filter((_, i) => i % 7 === 0).map((x) => x.key),
          numbers: Object.fromEntries(channels.slice(0, 500).map((x, i) => [x.key, 50_000 + i])),
          channelOrder: { [groups[100]!]: channels.filter((x) => x.group === groups[100]).map((x) => x.key).reverse() },
          hideDuplicates: true,
        },
      },
    };
    const out = applyChannelPrefs(channels, prefs);
    const ms = performance.now() - t0;
    expect(channels).toHaveLength(N);
    expect(out.length).toBeGreaterThan(N * 0.8);
    expect(out.length).toBeLessThan(N);
    expect(new Set(out.map((x) => x.number)).size).toBe(out.length);
    expect(ms).toBeLessThan(2000);
  });

  it('converts and applies prefs to 20k Xtream streams within budget', () => {
    const json = JSON.stringify(Array.from({ length: N }, (_, i) => ({ num: i + 1, name: `UK: Channel ${i}`, stream_id: i, epg_channel_id: `c${i}.uk`, category_id: String(i % 100), tv_archive: i % 2, tv_archive_duration: '2' })));
    const cats = Array.from({ length: 100 }, (_, i) => ({ category_id: String(i), category_name: `UK | Cat ${i}`, parent_id: 0 }));
    const t0 = performance.now();
    const channels = normalizeChannels(xtreamStreamsToChannels({ server: 'http://x', username: 'u', password: 'p' }, JSON.parse(json), cats), { sourceId: 'x' });
    const out = applyChannelPrefs(channels, { sources: { x: { hiddenGroups: ['Cat 1'], hideDuplicates: true } } });
    expect(out.length).toBe(N - N / 100);
    expect(channels.filter((x) => x.catchup).length).toBe(N / 2);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
