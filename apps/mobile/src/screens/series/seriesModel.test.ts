import type { Episode, MediaItem } from '@nexus/core';
import {
  EPISODE_PAGE, EPISODE_REVEAL, allWatched, bySeason, continuingSeries, defaultSeason, earlierUnwatched, episodeWindow, latestWatched,
  nextEpisode, ownEpisodeTitle, seriesCardState, withEpisodes,
} from './seriesModel';

const ep = (id: string, season: number, episode: number, title = `Title ${id}`): Episode => ({ id, season, episode, title, durationSec: 2400, url: `https://x/${id}.mp4` });
const show = (id: string, episodes?: Episode[], extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'series', title: id, year: 2020, genres: ['Drama'], synopsis: '', sourceId: 's', episodes, ...extra });
const lib = (progress: Record<string, [number, number, number]> = {}, watched: Record<string, number> = {}) => ({
  progress: Object.fromEntries(Object.entries(progress).map(([id, [position, duration, updatedAt]]) => [id, { position, duration, updatedAt }])),
  watched: Object.fromEntries(Object.entries(watched).map(([id, at]) => [id, { at }])),
});

describe('continuingSeries', () => {
  const a = show('A', [ep('a11', 1, 1), ep('a12', 1, 2), ep('a21', 2, 1)]);
  const b = show('B', [ep('b11', 1, 1)]);
  const unknown = show('C'); // episodes not loaded: nothing to resume

  it('one card per series: its most recent episode in progress, most recent series first', () => {
    const l = lib({ a11: [600, 2400, 10], a21: [300, 2400, 30], b11: [100, 2400, 20] });
    const out = continuingSeries([a, b, unknown], l);
    expect(out.map((e) => [e.item.id, e.episode?.id])).toEqual([['A', 'a21'], ['B', 'b11']]);
    expect(out[0]!.route).toBe('/player/episode/a21');
    expect(out[0]!.remaining).toBe(2100);
  });

  it('skips episodes finished after their resume point and series the catalogue has no episodes for', () => {
    const l = lib({ a12: [600, 2400, 10] }, { a12: 20 });
    expect(continuingSeries([a, b, unknown], l)).toEqual([]);
    expect(continuingSeries([unknown], lib({ x: [10, 100, 1] }))).toEqual([]);
  });

  it('respects the limit', () => {
    const many = Array.from({ length: 30 }, (_, i) => show(`S${i}`, [ep(`s${i}`, 1, 1)]));
    const l = lib(Object.fromEntries(many.map((_, i) => [`s${i}`, [60, 2400, i] as [number, number, number]])));
    expect(continuingSeries(many, l, 5)).toHaveLength(5);
  });
});

describe('seriesCardState', () => {
  const s = show('A', [ep('1', 1, 1), ep('2', 1, 2), ep('3', 1, 3), ep('4', 1, 4)]);
  it('nothing without history or without known episodes', () => {
    expect(seriesCardState(s, lib())).toEqual({ watched: false, progress: undefined });
    expect(seriesCardState(show('B'), lib({}, { x: 1 }))).toEqual({ watched: false });
  });
  it('the share of episodes watched (an episode in progress counts by its progress)', () => {
    expect(seriesCardState(s, lib({ 3: [1200, 2400, 1] }, { 1: 1, 2: 1 })).progress).toBeCloseTo(2.5 / 4);
  });
  it('a tick once every episode is watched', () => {
    expect(seriesCardState(s, lib({}, { 1: 1, 2: 1, 3: 1, 4: 1 }))).toEqual({ watched: true });
  });
});

describe('episode titles and seasons', () => {
  it('keeps the provider\'s own title, drops the generic "Episode N" ones', () => {
    expect(ownEpisodeTitle({ title: 'The Long Drive' })).toBe('The Long Drive');
    for (const t of ['Episode 3', 'episódio 12', 'Episodio 4', 'Ep. 7', 'EP 2', '', '  ']) expect(ownEpisodeTitle({ title: t })).toBeUndefined();
    // Device test ("S1 · E1 — S01E01" in the player): a code alone is not a title either.
    for (const t of ['S01E01', 's1e1', 'S01 E01', 'S1.E2', '1x01', 'T1 E1', 'Capítulo 3']) expect(ownEpisodeTitle({ title: t })).toBeUndefined();
    expect(ownEpisodeTitle({ title: 'S01E01 - Pilot' })).toBe('S01E01 - Pilot'); // more than a code: kept
    expect(ownEpisodeTitle({ title: 'Episode 3: The Return' })).toBe('Episode 3: The Return');
  });

  it('groups episodes per season in viewing order; a season without episodes never appears', () => {
    const map = bySeason([ep('b', 3, 2), ep('a', 1, 1), ep('c', 3, 1)]);
    expect([...map.keys()]).toEqual([1, 3]);
    expect(map.get(3)!.map((e) => e.id)).toEqual(['c', 'b']);
  });

  it('opens on the picked season, else the season of the next episode, else the first', () => {
    const s = show('A', [ep('a11', 1, 1), ep('a21', 2, 1), ep('a31', 3, 1)]);
    const next = nextEpisode(s, s.episodes!, lib({}, { a11: 1, a21: 1 }));
    expect(next).toMatchObject({ kind: 'continue', episode: { id: 'a31' } });
    expect(defaultSeason([1, 2, 3], next)).toBe(3);
    expect(defaultSeason([1, 2, 3], next, 2)).toBe(2);
    expect(defaultSeason([1, 2, 3], next, 9)).toBe(3); // a remembered season that no longer exists
    expect(defaultSeason([4, 5], { kind: 'none' })).toBe(4);
    expect(defaultSeason([], { kind: 'none' })).toBeUndefined();
  });
});

describe('next episode (Continue)', () => {
  const eps = [ep('e1', 1, 1), ep('e2', 1, 2), ep('e3', 2, 1)];
  const s = show('A');
  it('uses the episodes the page loaded when the catalogue has none', () => {
    expect(withEpisodes(s, eps).episodes).toHaveLength(3);
    expect(withEpisodes(show('B', [ep('x', 1, 1)]), eps).episodes).toHaveLength(1); // the catalogue's own list wins
    expect(nextEpisode(s, [], lib())).toEqual({ kind: 'none' });
  });
  it('start → resume → continue → again', () => {
    expect(nextEpisode(s, eps, lib())).toMatchObject({ kind: 'start', episode: { id: 'e1' } });
    expect(nextEpisode(s, eps, lib({ e2: [600, 2400, 5] }, { e1: 1 }))).toMatchObject({ kind: 'resume', episode: { id: 'e2' } });
    expect(nextEpisode(s, eps, lib({}, { e1: 1, e2: 2 }))).toMatchObject({ kind: 'continue', episode: { id: 'e3' } });
    expect(nextEpisode(s, eps, lib({}, { e1: 1, e2: 2, e3: 3 }))).toMatchObject({ kind: 'again', episode: { id: 'e1' } });
  });
});

describe('per-episode marking and Back from the player', () => {
  const eps = [ep('e1', 1, 1), ep('e2', 1, 2), ep('e3', 1, 3), ep('f1', 2, 1)];
  it('"Mark earlier episodes as watched" lists only the unwatched episodes before it (across seasons)', () => {
    expect(earlierUnwatched(eps, eps[3]!, lib({}, { e2: 1 }))).toEqual(['e1', 'e3']);
    expect(earlierUnwatched(eps, eps[0]!, lib())).toEqual([]);
  });
  it('a season is watched only when every episode is', () => {
    expect(allWatched(eps.slice(0, 3), lib({}, { e1: 1, e2: 1 }))).toBe(false);
    expect(allWatched(eps.slice(0, 3), lib({}, { e1: 1, e2: 1, e3: 1 }))).toBe(true);
    expect(allWatched([], lib())).toBe(false);
  });
  it('the episode watched last after the player opened is the one to land on (the player may have moved on by itself)', () => {
    const l = lib({ e2: [1200, 2400, 200] }, { e1: 150, f1: 50 });
    expect(latestWatched(eps, l, 100)?.id).toBe('e2');
    expect(latestWatched(eps, l, 300)).toBeUndefined();
  });
  it('the episode window reaches a far episode (Back to E90 of a long season)', () => {
    expect(episodeWindow(-1)).toBe(EPISODE_PAGE);
    expect(episodeWindow(3)).toBe(EPISODE_PAGE);
    expect(episodeWindow(89)).toBe(90 + EPISODE_REVEAL);
  });
});
