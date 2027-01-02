import type { MediaItem } from '@nexus/core';
import { titlesOf, visibleTitles } from './titleVersions';
import { isAdultMedia } from './vodModel';

/**
 * Tab switches (device test on a TV: "muito lento a troca de tabulador"): the catalogue's titles are gathered once per
 * catalogue snapshot, and each screen's filtered titles are the ones gathering its filtered entries gave before.
 */
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 2019, genres: ['Drama'], synopsis: '', sourceId: 's1', url: `http://x/${id}.mp4`, ...extra });
const series = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'series', title, year: 2020, genres: ['Drama'], synopsis: '', sourceId: 's1', ...extra });

const catalogue: MediaItem[] = [
  movie('xtvod:1', 'Filme (Dublado)'),
  movie('xtvod:2', 'Outro filme'),
  movie('xtvod:3', 'Filme (Legendado)', { poster: 'http://p/3.jpg', rating: '★ 7.0' }),
  movie('xtvod:4', 'Quente (Dublado)', { genres: ['XXX Adultos'] }),
  movie('xtvod:5', 'Quente (Legendado)', { genres: ['XXX Adultos'] }),
  movie('xtvod:6', 'Quente (Legendado)'), // same title, not adult: never joins the adult versions
  series('xtseries:1', 'Série [DUAL]'),
  series('xtseries:2', 'Série (Legendado)'),
  movie('demo:1', 'Demo (Dublado)', { sourceId: undefined }),
  movie('demo:2', 'Demo (Legendado)', { sourceId: undefined }),
  series('xtseries:3', 'Adultos', { genres: ['Adultos'] }),
];
/** What the screens computed before: their filter over the entries, then the titles of what was left. */
const before = (keep: (m: MediaItem) => boolean) => titlesOf(catalogue.filter(keep));
const shape = (list: readonly MediaItem[]) => list.map((m) => ({ id: m.id, title: m.title, kind: m.kind, versions: m.versions?.map((v) => `${v.item.id}:${v.lang}`), genres: m.genres }));

describe('visibleTitles', () => {
  it('gives the titles each screen gathered from its own filtered entries (Movies, Series, Home, Search)', () => {
    for (const adultUnlocked of [false, true]) {
      for (const hideDemo of [false, true]) {
        for (const kind of [undefined, 'movie', 'series'] as const) {
          const keep = (m: MediaItem) => (!kind || m.kind === kind) && (adultUnlocked || !isAdultMedia(m)) && (!hideDemo || !!m.sourceId);
          expect(shape(visibleTitles(catalogue, { kind, adultUnlocked, hideDemo }))).toEqual(shape(before(keep)));
        }
      }
    }
  });

  it('gathers the catalogue once per snapshot, whatever the screens and visits asking', async () => {
    // A fresh titleVersions over a core whose gathering is counted (the setup file already loaded the real one).
    let calls = 0;
    vi.resetModules();
    vi.doMock('@nexus/core', async (importOriginal) => {
      const core = await importOriginal<typeof import('@nexus/core')>();
      return {
        ...core,
        collapseLanguageVersions: (...args: Parameters<typeof core.collapseLanguageVersions>) => { calls++; return core.collapseLanguageVersions(...args); },
        collapseLanguageVersionsSteps: (...args: Parameters<typeof core.collapseLanguageVersionsSteps>) => { calls++; return core.collapseLanguageVersionsSteps(...args); },
      };
    });
    const tv = await import('./titleVersions');
    const snapshot = catalogue.map((m) => ({ ...m }));
    const movies = tv.visibleTitles(snapshot, { kind: 'movie', adultUnlocked: false });
    const home = tv.visibleTitles(snapshot, { adultUnlocked: false, hideDemo: true });
    expect(tv.visibleTitles(snapshot, { kind: 'series', adultUnlocked: false }).map((m) => m.title)).toEqual(['Série']); // the adult one hidden
    // Leaving the tab and coming back: the same arrays (and so the same rails, indexes…).
    expect(tv.visibleTitles(snapshot, { kind: 'movie', adultUnlocked: false })).toBe(movies);
    expect(tv.visibleTitles(snapshot, { adultUnlocked: false, hideDemo: true })).toBe(home);
    expect(tv.titleIndex(movies)).toBe(tv.titleIndex(tv.visibleTitles(snapshot, { kind: 'movie', adultUnlocked: false })));
    expect(calls).toBe(1);
    // A new snapshot (a sync, a series' episodes arriving) is gathered again, once.
    const next = [...snapshot, movie('xtvod:9', 'Novo')];
    expect(tv.visibleTitles(next, { kind: 'movie', adultUnlocked: false })).not.toBe(movies);
    tv.visibleTitles(next, { adultUnlocked: true });
    expect(calls).toBe(2);
    vi.doUnmock('@nexus/core');
  });
});
