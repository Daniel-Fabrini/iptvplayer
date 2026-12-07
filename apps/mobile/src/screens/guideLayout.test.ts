import { describe, expect, it } from 'vitest';
import type { Programme } from '@nexus/core';
import { guideTicks, layoutGuideRow } from './guideLayout';

const H = 3_600_000;
const p = (start: number, stop: number, title = 't'): Programme => ({ channelId: 'c', start, stop, title });

describe('TV guide layout', () => {
  const from = 10 * H, to = 16 * H;

  it('positions programmes by start and end within a six-hour window', () => {
    const [a, b] = layoutGuideRow([p(10 * H, 11.5 * H), p(11.5 * H, 13 * H)], from, to);
    expect(a!.left).toBe(0);
    expect(a!.width).toBe(25);
    expect(b!.left).toBe(25);
    expect(b!.width).toBe(25);
  });

  it('clips programmes that started before or end after the window and flags them', () => {
    const [a, b] = layoutGuideRow([p(9 * H, 11 * H), p(15 * H, 18 * H)], from, to);
    expect(a).toMatchObject({ left: 0, clippedStart: true, clippedEnd: false });
    expect(a!.width).toBeCloseTo(100 / 6);
    expect(b!.left + b!.width).toBeCloseTo(100);
    expect(b!.clippedEnd).toBe(true);
  });

  it('never overlaps blocks and drops listings fully covered by an earlier one', () => {
    const blocks = layoutGuideRow([p(10 * H, 12 * H, 'long'), p(11 * H, 13 * H, 'overlap'), p(10.5 * H, 11 * H, 'hidden')], from, to);
    expect(blocks.map((b) => b.programme.title)).toEqual(['long', 'overlap']);
    expect(blocks[1]!.left).toBeCloseTo(blocks[0]!.left + blocks[0]!.width);
    for (const b of blocks) expect(b.left + b.width).toBeLessThanOrEqual(100 + 1e-9);
  });

  it('ignores malformed listings and empty windows', () => {
    expect(layoutGuideRow([p(12 * H, 12 * H), p(13 * H, 12 * H)], from, to)).toEqual([]);
    expect(layoutGuideRow([p(10 * H, 11 * H)], to, from)).toEqual([]);
  });

  it('marks "now", then every half hour, never two labels within 20 minutes', () => {
    const start = new Date(2026, 11, 3, 12, 46).getTime();
    const ticks = guideTicks(start, start + 6 * H);
    expect(ticks[0]).toEqual({ at: start, left: 0, now: true });
    expect(new Date(ticks[1]!.at).getHours()).toBe(13);
    expect(new Date(ticks[1]!.at).getMinutes()).toBe(30); // 13:00 is only 14 minutes after 12:46
    for (let i = 1; i < ticks.length; i++) expect(ticks[i]!.at - ticks[i - 1]!.at).toBeGreaterThanOrEqual(20 * 60_000);
    expect(ticks.every((t) => t.left >= 0 && t.left < 100)).toBe(true);
    const onHalf = guideTicks(new Date(2026, 11, 3, 12, 5).getTime(), new Date(2026, 11, 3, 18, 5).getTime());
    expect(onHalf.slice(1, 3).map((t) => new Date(t.at).getMinutes())).toEqual([30, 0]);
  });
});
