import type { Programme } from '@nexus/core';

export const GUIDE_HOURS = 6;
export const GUIDE_WINDOW_MS = GUIDE_HOURS * 60 * 60 * 1000;
/** Rows rendered at once in the multi-channel grid (each row is ~10 DOM nodes per programme). */
export const GUIDE_MAX_ROWS = 120;

export interface GuideBlock { programme: Programme; left: number; width: number; clippedStart: boolean; clippedEnd: boolean }

/**
 * Places programmes on a [from, to) timeline as percentages. Programmes are clipped to the window
 * (flagged so the UI can say "started earlier"), overlapping listings (common in provider XMLTV) are
 * pushed after the previous block instead of drawn on top of it, and nothing leaves the track.
 */
export function layoutGuideRow(programmes: readonly Programme[], from: number, to: number): GuideBlock[] {
  const span = to - from;
  if (span <= 0) return [];
  const out: GuideBlock[] = [];
  let cursor = from;
  for (const p of [...programmes].sort((a, b) => a.start - b.start)) {
    if (!(p.stop > p.start)) continue; // malformed listing
    const start = Math.max(p.start, from, cursor);
    const stop = Math.min(p.stop, to);
    if (stop <= start) continue; // fully hidden by an earlier overlapping programme
    out.push({
      programme: p,
      left: ((start - from) / span) * 100,
      width: ((stop - start) / span) * 100,
      clippedStart: p.start < from,
      clippedEnd: p.stop > to,
    });
    cursor = stop;
  }
  return out;
}

/** Hour marks for the ruler: the window start, then each following whole hour. */
export function guideTicks(from: number, to: number): { at: number; left: number }[] {
  const hour = 60 * 60 * 1000;
  const first = new Date(from);
  first.setMinutes(0, 0, 0);
  const ticks = [{ at: from, left: 0 }];
  for (let t = first.getTime() + hour; t < to; t += hour) ticks.push({ at: t, left: ((t - from) / (to - from)) * 100 });
  return ticks;
}
