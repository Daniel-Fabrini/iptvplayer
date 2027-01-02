import type { NowNext } from '@nexus/core';
import { liveInfo, vodTimes } from './infoBar';

const MIN = 60_000;
const at = Date.UTC(2026, 11, 28, 21, 0);
const p = (title: string, from: number, to: number) => ({ channelId: 'e1', title, start: at + from * MIN, stop: at + to * MIN });

describe('liveInfo (web player banner)', () => {
  it('now with progress and minutes left, then next', () => {
    const nn: NowNext = { now: p('News', -30, 30), next: p('Film', 30, 150), progress: 0.5 };
    expect(liveInfo(nn, at)).toEqual({
      now: { title: 'News', start: at - 30 * MIN, stop: at + 30 * MIN, progress: 0.5, minutesLeft: 30 },
      next: { title: 'Film', start: at + 30 * MIN, stop: at + 150 * MIN },
    });
  });

  it('rounds the minutes left up and never says 0 while the programme is on', () => {
    const nn: NowNext = { now: p('News', -59.5, 0.5), progress: 0.99 };
    expect(liveInfo(nn, at).now?.minutesLeft).toBe(1);
    expect(liveInfo({ now: p('News', -10, 10.2), progress: 0.5 }, at).now?.minutesLeft).toBe(11);
  });

  it('no guide → no rows (never a placeholder)', () => {
    expect(liveInfo(undefined, at)).toEqual({});
    expect(liveInfo({ progress: 0 }, at)).toEqual({});
  });

  it('a "now" that is not on air at that instant (stale guide) is dropped, a finished "next" too', () => {
    expect(liveInfo({ now: p('Old', -120, -60), next: p('Later', 60, 90), progress: 1 }, at)).toEqual({ next: { title: 'Later', start: at + 60 * MIN, stop: at + 90 * MIN } });
    expect(liveInfo({ next: p('Gone', -30, -1), progress: 0 }, at)).toEqual({});
  });
});

describe('vodTimes (web transport bar)', () => {
  it('played, buffered and remaining', () => {
    expect(vodTimes(600, 2400, 120)).toEqual({ played: 25, buffered: 30, remaining: 1800 });
  });
  it('clamps to the duration and ignores bad values', () => {
    expect(vodTimes(2500, 2400, 300)).toEqual({ played: 100, buffered: 100, remaining: 0 });
    expect(vodTimes(-5, 2400)).toEqual({ played: 0, buffered: 0, remaining: 2400 });
    expect(vodTimes(Number.NaN, 2400, Number.NaN)).toEqual({ played: 0, buffered: 0, remaining: 2400 });
  });
  it('unknown duration (live, not loaded yet) → zeros', () => {
    expect(vodTimes(10, Number.POSITIVE_INFINITY)).toEqual({ played: 0, buffered: 0, remaining: 0 });
    expect(vodTimes(10, 0)).toEqual({ played: 0, buffered: 0, remaining: 0 });
    expect(vodTimes(10, Number.NaN)).toEqual({ played: 0, buffered: 0, remaining: 0 });
  });
});
