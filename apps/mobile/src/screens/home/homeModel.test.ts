import type { Channel, MediaItem } from '@nexus/core';
import type { LibraryState } from '../../state/library';
import { becauseYouWatched, channelsByKeys, continueWatching, heroSlides, recommendedForYou, topFeatured, viewHistory } from './homeModel';

const mv = (id: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title: `Film ${id}`, year: 2020, genres: ['Drama'], synopsis: '', url: `https://x/${id}.mp4`, sourceId: 's', ...extra });
const sr = (id: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'series', title: `Show ${id}`, year: 2020, genres: ['Drama'], synopsis: '', sourceId: 's', ...extra });
const lib = (over: Partial<LibraryState> = {}): LibraryState =>
  ({ version: 2, favoriteChannels: [], favoriteMedia: [], recentChannels: [], progress: {}, watched: {}, ...over });

describe('Home model: featured', () => {
  it('ranks titles with artwork first, then the provider score, then the newest year; ties keep the provider order', () => {
    const items = [
      mv('a', { year: 2024 }), mv('b', { poster: 'https://i/b.jpg', rating: '★ 6.0' }), mv('c', { poster: 'https://i/c.jpg', rating: '★ 8.1' }),
      mv('d', { poster: 'https://i/d.jpg', year: 2025 }), mv('e', { poster: 'https://i/e.jpg', rating: '★ 8.1', year: 2018 }), mv('f', { poster: 'https://i/f.jpg', rating: '★ 8.1', year: 2018 }),
    ];
    expect(topFeatured(items, 10).map((m) => m.id)).toEqual(['c', 'e', 'f', 'b', 'd', 'a']);
    expect(topFeatured(items, 2).map((m) => m.id)).toEqual(['c', 'e']);
    expect(topFeatured(items, 3, { exclude: new Set(['c']) }).map((m) => m.id)).toEqual(['e', 'f', 'b']);
    // Finished titles go last.
    expect(topFeatured(items, 2, { watched: { c: { at: 1 } } }).map((m) => m.id)).toEqual(['e', 'f']);
    expect(topFeatured(items, 0)).toEqual([]);
  });

  it('the hero interleaves films and series (two films, then a series), up to six', () => {
    const films = Array.from({ length: 8 }, (_, i) => mv(`m${i}`, { poster: 'https://i/p.jpg', rating: `★ ${9 - i}.0` }));
    const shows = Array.from({ length: 3 }, (_, i) => sr(`s${i}`, { poster: 'https://i/p.jpg', rating: `★ ${9 - i}.0` }));
    expect(heroSlides(films, shows, lib()).map((m) => m.id)).toEqual(['m0', 'm1', 's0', 'm2', 'm3', 's1']);
    expect(heroSlides([], shows, lib()).map((m) => m.id)).toEqual(['s0', 's1']);
    expect(heroSlides(films.slice(0, 1), [], lib()).map((m) => m.id)).toEqual(['m0']);
    expect(heroSlides([], [], lib())).toEqual([]);
  });
});

describe('Home model: continue watching', () => {
  const show = sr('xtseries:9', { episodes: [{ id: 'xtep:7', season: 2, episode: 3, title: 'Third', durationSec: 2400, url: 'https://x/7.mp4' }] });
  it('resolves movies and episodes, most recent first, with the resume route and the time left; finished ones are out', () => {
    const l = lib({
      progress: {
        'xtvod:1': { position: 600, duration: 6000, updatedAt: 10 },
        'xtep:7': { position: 300, duration: 2400, updatedAt: 20 },
        'xtvod:2': { position: 100, duration: 6000, updatedAt: 30 },
        'gone': { position: 100, duration: 6000, updatedAt: 40 },
      },
      watched: { 'xtvod:2': { at: 31 } },
    });
    const out = continueWatching([mv('xtvod:1'), mv('xtvod:2'), show], l);
    expect(out.map((x) => x.progressId)).toEqual(['xtep:7', 'xtvod:1']);
    expect(out[0]).toMatchObject({ route: '/player/episode/xtep%3A7', remaining: 2100, episode: { season: 2, episode: 3 }, item: { id: 'xtseries:9' } });
    expect(out[1]).toMatchObject({ route: '/player/movie/xtvod%3A1', remaining: 5400 });
  });
});

describe('Home model: recommendations from the viewer\'s own history', () => {
  const now = Date.UTC(2026, 11, 28, 20);
  const catalogue = [
    mv('doc1', { genres: ['Documentary'] }), mv('doc2', { genres: ['Documentary'] }), mv('doc3', { genres: ['Documentary', 'History'] }),
    mv('doc4', { genres: ['Documentary'] }), mv('dr1', { genres: ['Drama'] }), mv('dr2', { genres: ['Drama'] }), mv('dr3', { genres: ['Drama'] }),
    mv('com1', { genres: ['Comedy'] }),
  ];

  it('no history: no recommendation rails', () => {
    const h = viewHistory(catalogue, lib());
    expect(h).toEqual([]);
    expect(becauseYouWatched(h, catalogue)).toBeUndefined();
    expect(recommendedForYou(h, catalogue)).toEqual([]);
  });

  it('"Because you watched X": X is the latest title; suggestions share its genres; seen titles are not suggested', () => {
    const l = lib({
      progress: { doc1: { position: 1800, duration: 5400, updatedAt: now - 60_000 } },
      watched: { dr1: { at: now - 86_400_000 } },
    });
    const h = viewHistory(catalogue, l);
    expect(h.map((e) => e.itemId)).toEqual(['doc1', 'dr1']);
    const b = becauseYouWatched(h, catalogue, { now })!;
    expect(b.anchor.id).toBe('doc1');
    expect(b.items.map((m) => m.id).sort()).toEqual(['doc2', 'doc3', 'doc4']);
    // The whole history: documentaries and dramas, nothing already seen, no comedy (no affinity).
    const r = recommendedForYou(h, catalogue, { now });
    expect(r.map((m) => m.id)).toEqual(expect.arrayContaining(['doc2', 'dr2', 'dr3']));
    expect(r.map((m) => m.id)).not.toContain('doc1');
    expect(r.map((m) => m.id)).not.toContain('dr1');
    expect(r.map((m) => m.id)).not.toContain('com1');
  });

  it('"Recommended for you" needs two different titles in the history (else it would repeat "Because you watched")', () => {
    const h = viewHistory(catalogue, lib({ progress: { doc1: { position: 1800, duration: 5400, updatedAt: now } } }));
    expect(recommendedForYou(h, catalogue, { now })).toEqual([]);
  });

  it('episodes count for their series', () => {
    const show = sr('sh', { genres: ['Crime'], episodes: [{ id: 'ep1', season: 1, episode: 1, title: '', durationSec: 2400, url: 'u' }] });
    expect(viewHistory([show], lib({ progress: { ep1: { position: 600, duration: 2400, updatedAt: now } } }))).toEqual([
      expect.objectContaining({ itemId: 'sh', kind: 'series', tags: ['Crime'] }),
    ]);
  });
});

describe('Home model: channels', () => {
  it('keeps the order of the keys and drops channels that are not visible', () => {
    const ch = (key: string) => ({ key, name: key, epgId: '', group: 'G', url: 'u' }) as Channel;
    expect(channelsByKeys([ch('a'), ch('b'), ch('c')], ['c', 'x', 'a']).map((c) => c.key)).toEqual(['c', 'a']);
    expect(channelsByKeys([ch('a')], [])).toEqual([]);
  });
});
