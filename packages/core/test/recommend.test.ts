import { describe, expect, it } from 'vitest';
import { dayPart, recommend, recommendSteps, topInterest, type Candidate, type ViewEvent } from '../src';

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0, 0).getTime();
const now = at(3, 20); // evening

const history: ViewEvent[] = [
  { itemId: 'sport1', kind: 'channel', tags: ['Sports'], at: at(2, 20), watchedSec: 5400 },
  { itemId: 'sport1', kind: 'channel', tags: ['Sports'], at: at(1, 21), watchedSec: 3600 },
  { itemId: 'news1', kind: 'channel', tags: ['News'], at: at(2, 8), watchedSec: 900 },
  { itemId: 'kids1', kind: 'channel', tags: ['Kids'], at: at(2, 17), watchedSec: 10 }, // zapping
  { itemId: 'm1', kind: 'movie', tags: ['Thriller'], at: at(1, 22), watchedSec: 6000, completion: 1 },
];

const candidates: Candidate[] = [
  { id: 'sport2', kind: 'channel', title: 'Sport 2', tags: ['Sports'] },
  { id: 'news2', kind: 'channel', title: 'News 2', tags: ['News'] },
  { id: 'kids2', kind: 'channel', title: 'Kids 2', tags: ['Kids'] },
  { id: 'm1', kind: 'movie', title: 'Seen thriller', tags: ['Thriller'] },
  { id: 'm2', kind: 'movie', title: 'New thriller', tags: ['Thriller'] },
  { id: 'cook', kind: 'channel', title: 'Cooking', tags: ['Lifestyle'] },
];

describe('local recommendation engine', () => {
  it('ranks by affinity and time of day, with reasons', () => {
    const r = recommend(history, candidates, { now });
    expect(r[0]!.id).toBe('sport2');
    expect(r[0]!.reason).toMatch(/sports in the evening/i);
    expect(r.map((x) => x.id)).not.toContain('m1'); // finished
    expect(r.map((x) => x.id)).not.toContain('cook'); // no signal
    const kids = r.find((x) => x.id === 'kids2');
    expect(!kids || kids.score < r.find((x) => x.id === 'news2')!.score).toBe(true);
  });
  it('makes no personalised claims without history', () => {
    expect(recommend([], candidates, { now })).toEqual([]);
  });
  it('boosts channels whose current programme matches an interest', () => {
    const r = recommend(history, [
      { id: 'x', kind: 'channel', title: 'General A', tags: ['General'], nowTags: ['Sports'] },
      { id: 'y', kind: 'channel', title: 'General B', tags: ['General'] },
    ], { now });
    expect(r.map((x) => x.id)).toEqual(['x']);
    expect(r[0]!.reason).toMatch(/On now/);
  });
  it('derives day parts and top interest', () => {
    expect(dayPart(at(3, 9))).toBe('morning');
    expect(dayPart(at(3, 2))).toBe('night');
    expect(topInterest(history, now)).toBe('sports');
  });

  it('scores a large catalogue: the first ones of the full order, also in steps (recommendSteps)', () => {
    const now = new Date('2026-12-29T21:00:00').getTime();
    const genres = ['Drama', 'Comedy', 'Docs', 'Kids'];
    const candidates: Candidate[] = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, kind: 'movie', title: ['Beta', 'alpha', 'Álvaro', 'beta', 'Zed'][i % 5]! + (i % 3 ? '' : ` ${i % 7}`), tags: [genres[i % 4]!] }));
    const history: ViewEvent[] = [
      { itemId: 'm1', kind: 'movie', tags: ['Drama'], at: now - 3_600_000, watchedSec: 4000, completion: 1 },
      { itemId: 'm6', kind: 'movie', tags: ['Comedy'], at: now - 86_400_000, watchedSec: 900, completion: 0.3 },
    ];
    // What sorting every scored title gave (stable sort: ties by title, then in catalogue order).
    const all = recommend(history, candidates, { now, limit: Number.MAX_SAFE_INTEGER });
    const full = [...all].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    expect(all).toEqual(full);
    for (const limit of [1, 15, 40]) {
      expect(recommend(history, candidates, { now, limit })).toEqual(full.slice(0, limit));
      const steps = recommendSteps(history, candidates, { now, limit }, 97);
      let pauses = 0;
      let r = steps.next();
      while (!r.done) { pauses++; r = steps.next(); }
      expect(pauses).toBeGreaterThan(0);
      expect(r.value).toEqual(full.slice(0, limit));
    }
  });
});
