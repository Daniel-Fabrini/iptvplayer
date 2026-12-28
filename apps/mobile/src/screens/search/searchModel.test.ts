import { EpgIndex, type Channel, type MediaItem } from '@nexus/core';
import {
  KB_ROWS, MAX_QUERY, applyKey, browseCategories, buildIndexes, buildPeople, buildProgrammeIndex, categoriesWithResults, isTypable, moveKey, runSearch,
} from './searchModel';

const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: key, group: 'G', url: `https://x/${key}`, sourceId: 's', ...extra });
const mv = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem => ({ id, kind: 'movie', title, year: 2020, genres: ['Drama'], synopsis: '', sourceId: 's', ...extra });
const sr = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem => mv(id, title, { kind: 'series', ...extra });

describe('on-screen keyboard', () => {
  it('A–Z and 0–9 in rows of six, then Space · Delete · Clear', () => {
    expect(KB_ROWS.slice(0, 6).flat().map((k) => k.id).join('')).toBe('abcdefghijklmnopqrstuvwxyz1234567890');
    expect(KB_ROWS[6]!.map((k) => k.id)).toEqual(['space', 'del', 'clear']);
  });

  it('types, deletes, clears; never two spaces in a row nor a leading one; capped length', () => {
    let q = '';
    for (const k of ['space', 's', 't', 'a', 'r', 'space', 'space', 'w']) q = applyKey(q, k);
    expect(q).toBe('star w');
    expect(applyKey(q, 'del')).toBe('star ');
    expect(applyKey(q, 'clear')).toBe('');
    expect(applyKey('x'.repeat(MAX_QUERY), 'a')).toHaveLength(MAX_QUERY);
    expect(applyKey('ab', 'space2')).toBe('ab'); // unknown key ids do nothing
  });

  it('arrows keep the column across rows and report the edge they leave by', () => {
    expect(moveKey('a', 'right')).toEqual({ key: 'b' });
    expect(moveKey('f', 'right')).toEqual({ edge: 'right' });
    expect(moveKey('a', 'left')).toEqual({ edge: 'left' });
    expect(moveKey('c', 'up')).toEqual({ edge: 'up' });
    expect(moveKey('c', 'down')).toEqual({ key: 'i' });
    expect(moveKey('6', 'down')).toEqual({ key: 'space' }); // column 1 → Space (columns 0–1)
    expect(moveKey('9', 'down')).toEqual({ key: 'clear' }); // column 4 → Clear (columns 4–5)
    expect(moveKey('del', 'up')).toEqual({ key: '7' }); // Delete starts at column 2
    expect(moveKey('clear', 'down')).toEqual({ edge: 'down' });
  });

  it('accepts typing from a hardware keyboard / remote digits (any script), not control keys', () => {
    for (const k of ['a', 'Z', '7', 'ç', 'ñ', 'ж', ' ']) expect(isTypable(k)).toBe(true);
    for (const k of ['Enter', 'ArrowUp', 'Tab', '.', '-']) expect(isTypable(k)).toBe(false);
  });
});

describe('search', () => {
  const now = Date.UTC(2026, 11, 28, 20, 0);
  const channels = [ch('c1', 'Star Channel'), ch('c2', 'Notícias 24'), ch('c3', 'Sport TV', { category: 'sports' })];
  const media = [
    mv('m1', 'Star Wars'), mv('m2', 'Lone Star'), mv('m3', 'Alien'),
    sr('s1', 'Stargate', { credits: 'Ana Ribeiro, Rui Mendes' }), sr('s2', 'The Harbour', { credits: 'Ana Ribeiro; Clara Sousa' }),
    sr('demo', 'Star Demo', { sourceId: undefined, credits: 'Blender Foundation' }), // demo: stream credits, not people
  ];
  const epg = new EpgIndex([
    { channelId: 'c2', title: 'Star Report', start: now - 600_000, stop: now + 1_200_000 },
    { channelId: 'c2', title: 'Star Report', start: now + 3_600_000, stop: now + 5_400_000 }, // the same show later: one hit
    { channelId: 'c3', title: 'Old match', start: now - 7_200_000, stop: now - 3_600_000 }, // over: not offered
  ]);
  const people = buildPeople(media);
  const ix = buildIndexes(channels, media, people, buildProgrammeIndex(channels, epg, now, 6 * 3_600_000));

  it('finds channels, films, series, people and programmes, titles starting with the query first', () => {
    const r = runSearch(ix, 'star', 10);
    expect(r.channel.items.map((c) => c.key)).toEqual(['c1']);
    expect(r.movie.items.map((m) => m.id)).toEqual(['m1', 'm2']); // "Star Wars" before "Lone Star"
    expect(r.series.items.map((m) => m.id)).toEqual(['s1', 'demo']);
    expect(r.programme.items).toHaveLength(1);
    expect(r.programme.items[0]).toMatchObject({ title: 'Star Report', start: now - 600_000 });
    expect(categoriesWithResults(r)).toEqual(['all', 'channel', 'movie', 'series', 'programme']);
  });

  it('accent- and case-insensitive; under two characters searches nothing', () => {
    expect(runSearch(ix, 'NOTICIAS', 10).channel.items.map((c) => c.name)).toEqual(['Notícias 24']);
    expect(runSearch(ix, 's', 10).total).toBe(0);
    expect(categoriesWithResults(runSearch(ix, 'zzz', 10))).toEqual([]);
  });

  it('people are the names the provider credits on the viewer\'s own titles (never the demo\'s stream credits)', () => {
    expect(people.map((p) => [p.name, p.titles.map((m) => m.id)])).toEqual([
      ['Ana Ribeiro', ['s1', 's2']], ['Clara Sousa', ['s2']], ['Rui Mendes', ['s1']],
    ]);
    expect(runSearch(ix, 'ribeiro', 10).person.items.map((p) => p.name)).toEqual(['Ana Ribeiro']);
    expect(runSearch(ix, 'blender', 10).person.total).toBe(0);
    // Cast / director of a details page opened this session count too.
    const extra = buildPeople(media, new Map([['m3', { cast: 'Sigourney Test', director: 'Ridley Test' }]]));
    expect(extra.find((p) => p.name === 'Ridley Test')!.titles.map((m) => m.id)).toEqual(['m3']);
  });

  it('only searches what it is given: titles / channels the profile may not see are simply not in the index', () => {
    const childMedia = media.filter((m) => m.id !== 'm1');
    const childIx = buildIndexes(channels.filter((c) => c.key !== 'c1'), childMedia, buildPeople(childMedia), buildProgrammeIndex([], epg, now, 3_600_000));
    const r = runSearch(childIx, 'star', 10);
    expect(r.channel.total).toBe(0);
    expect(r.movie.items.map((m) => m.id)).toEqual(['m2']);
    expect(r.programme.total).toBe(0);
  });

  it('browse categories come from the data (channel categories, genres), never adult ones', () => {
    const b = browseCategories([...channels, ch('x', 'Hot', { category: 'adult' })], [...media, mv('a', 'X', { genres: ['Adultos'] })]);
    expect(b.channel.map((x) => x.value)).not.toContain('adult');
    expect(b.channel.find((x) => x.value === 'sports')?.count).toBe(1);
    expect(b.movie.map((x) => x.value)).toEqual(['Drama']);
    expect(b.movie[0]!.count).toBe(3);
  });

  it('stays fast on a big list: 20 000 channels, 10 000 films, 3 000 series', () => {
    const words = ['Aurora', 'Meridian', 'Atlas', 'Solstice', 'Vertex', 'Harbor', 'Summit', 'Nova', 'Orbit', 'Lumen'];
    const bigCh = Array.from({ length: 20_000 }, (_, i) => ch(`c${i}`, `PT: Mock ${words[i % 10]} ${i}`));
    const bigMedia = [
      ...Array.from({ length: 10_000 }, (_, i) => mv(`m${i}`, `Mock ${words[i % 10]} Drama ${i}`)),
      ...Array.from({ length: 3_000 }, (_, i) => sr(`s${i}`, `Mock Series ${words[i % 10]} ${i}`, { credits: `Actor ${i % 50}, Actor ${(i + 7) % 50}` })),
    ];
    const t0 = performance.now();
    const big = buildIndexes(bigCh, bigMedia, buildPeople(bigMedia), buildProgrammeIndex([], undefined, now, 1));
    const built = performance.now() - t0;
    const t1 = performance.now();
    for (const q of ['au', 'aur', 'auro', 'aurora', 'aurora 1', 'mer', 'actor 4']) runSearch(big, q, 16);
    const perKey = (performance.now() - t1) / 7;
    expect(runSearch(big, 'aurora', 16).channel.total).toBe(2_000);
    expect(built).toBeLessThan(1500);
    expect(perKey).toBeLessThan(60);
  });
});
