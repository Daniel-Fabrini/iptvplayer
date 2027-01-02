import { describe, expect, it, vi } from 'vitest';
import { EpgIndex, type Programme } from '@nexus/core';
import { Selection, episodeLine, heroChannel, minutesLeft, programmeProgress, timeRange, upcoming } from './liveModel';

const MIN = 60_000, H = 60 * MIN;
const T0 = Date.UTC(2026, 11, 28, 11, 30);
const prog = (start: number, len: number, title: string, extra: Partial<Programme> = {}): Programme => ({ channelId: 'a', start, stop: start + len, title, ...extra });

describe('Live TV model', () => {
  it('time range uses the locale formatter and an en dash, no spaces', () => {
    const fmt = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    expect(timeRange(prog(T0, H, 'x'), fmt)).toBe('11:30–12:30');
  });

  it('progress is clamped to 0..1 and survives a zero-length programme', () => {
    const p = prog(T0, H, 'x');
    expect(programmeProgress(p, T0 - MIN)).toBe(0);
    expect(programmeProgress(p, T0 + 15 * MIN)).toBeCloseTo(0.25);
    expect(programmeProgress(p, T0 + 2 * H)).toBe(1);
    expect(programmeProgress(prog(T0, 0, 'x'), T0)).toBe(0);
  });

  it('minutes left round up (the last minute still counts) and stop at zero', () => {
    const p = prog(T0, H, 'x');
    expect(minutesLeft(p, T0 + 37 * MIN)).toBe(23);
    expect(minutesLeft(p, T0 + 37 * MIN + 10_000)).toBe(23);
    expect(minutesLeft(p, T0 + H - 5_000)).toBe(1);
    expect(minutesLeft(p, T0 + H + 1)).toBe(0);
  });

  it('upcoming: only programmes that start after now, next first, at most `count`', () => {
    const epg = new EpgIndex([prog(T0, H, 'Now'), prog(T0 + H, 30 * MIN, 'Next'), prog(T0 + 1.5 * H, H, 'Later'), prog(T0 + 2.5 * H, H, 'After')]);
    expect(upcoming(epg, 'a', T0 + 10 * MIN, 2).map((p) => p.title)).toEqual(['Next', 'Later']);
    expect(upcoming(epg, 'a', T0 + 10 * MIN, 5).map((p) => p.title)).toEqual(['Next', 'Later', 'After']);
    expect(upcoming(epg, '', T0, 2)).toEqual([]);
    expect(upcoming(undefined, 'a', T0, 2)).toEqual([]);
    expect(upcoming(epg, 'a', T0, 0)).toEqual([]);
  });

  it('episode line comes only from the guide (episode label and a subtitle that is not the title)', () => {
    expect(episodeLine({ title: 'Doctor Who', episode: 'S2 E5', subtitle: 'The Return' })).toBe('S2 E5 · The Return');
    expect(episodeLine({ title: 'News', subtitle: 'News' })).toBe('');
    expect(episodeLine({ title: 'News' })).toBe('');
  });

  it('the hero shows the selected channel while it is listed, else the first listed channel', () => {
    const a = { key: 'a' }, b = { key: 'b' }, c = { key: 'c' };
    expect(heroChannel(b, [a, b], new Set(['a', 'b']))).toBe(b);
    expect(heroChannel(c, [a, b], new Set(['a', 'b']))).toBe(a);
    expect(heroChannel(null, [a, b], new Set(['a', 'b']))).toBe(a);
    expect(heroChannel(null, [], new Set())).toBeUndefined();
  });

  it('selection notifies only on a real change', () => {
    const s = new Selection<{ key: string }>();
    const fn = vi.fn();
    const off = s.subscribe(fn);
    const a = { key: 'a' };
    s.set(a); s.set(a);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(s.get()).toBe(a);
    s.set(null);
    expect(fn).toHaveBeenCalledTimes(2);
    off(); s.set(a);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
