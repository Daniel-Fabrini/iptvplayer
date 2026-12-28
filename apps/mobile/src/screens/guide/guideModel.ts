import type { Programme } from '@nexus/core';

/**
 * Pure rules of the TV guide grid ("Guia de TV", Module 5): the time axis, a channel's row of cells (programmes as
 * the provider's guide lists them, the holes between them and channels without any guide), which cells a window
 * shows, where focus goes when the viewer moves, how far the grid scrolls, and which days can be chosen.
 * Nothing here invents a programme: a hole in the guide is a "no information" cell, never a made-up listing.
 */

export const MINUTE = 60_000;
export const HALF_HOUR = 30 * MINUTE;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Without catch-up, how far before now the grid goes (past programmes can still be opened, not replayed). */
export const PAST_WITHOUT_CATCHUP = 2 * HOUR;
/** Day chips at most (today included). */
export const MAX_DAYS = 7;
/** Past days at most (only with catch-up and only where the guide has data). */
export const MAX_PAST_DAYS = 3;

/** Start of the half hour holding `t`, in local time (the ruler's marks fall on round local times). */
export function floorHalfHour(t: number): number {
  const d = new Date(t);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  return d.getTime();
}

/** End of the half hour holding `t` (itself when it is already on a mark). */
export function ceilHalfHour(t: number): number {
  const f = floorHalfHour(t);
  return f === t ? t : floorHalfHour(t + HALF_HOUR);
}

/** Local midnight of the day holding `t`. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Local midnight `n` days after the day holding `t` (daylight-saving days are 23 or 25 hours long). */
export function addDays(t: number, n: number): number {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** Whole days between the local days of `a` and `b` (b − a). */
export function dayOffset(a: number, b: number): number {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY);
}

// ---------------------------------------------------------------- axis

/** The guide's time axis: `start`..`end` (ms) drawn at `pxPerMs`. */
export interface Axis { start: number; end: number; pxPerMs: number }

export const timeToX = (axis: Axis, t: number): number => (t - axis.start) * axis.pxPerMs;
export const xToTime = (axis: Axis, x: number): number => axis.start + x / axis.pxPerMs;
export const axisWidth = (axis: Axis): number => Math.max(0, timeToX(axis, axis.end));

/** First / last moment the guide holds programmes for (a sample of channels is enough: providers send the same span). */
export interface Extent { start: number; stop: number }

/**
 * The guide's span over some channels: `range` is EpgIndex.range. Probes at most `sample` channels (evenly spread
 * over the list) between `now − 8 days` and `now + 8 days`; undefined when none of them has a programme.
 */
export function guideExtent(range: (id: string, from: number, to: number) => readonly Programme[], epgIds: readonly string[], now: number, sample = 160): Extent | undefined {
  const ids = [...new Set(epgIds.filter(Boolean))];
  if (!ids.length) return undefined;
  const step = Math.max(1, Math.floor(ids.length / sample));
  let start = Infinity, stop = -Infinity;
  for (let i = 0; i < ids.length; i += step) {
    const list = range(ids[i]!, now - 8 * DAY, now + 8 * DAY);
    if (!list.length) continue;
    start = Math.min(start, list[0]!.start);
    stop = Math.max(stop, list[list.length - 1]!.stop);
  }
  return Number.isFinite(start) && stop > start ? { start, stop } : undefined;
}

// ---------------------------------------------------------------- days

export interface GuideDay {
  /** Local midnight. */
  start: number;
  /** Days from today (−1 yesterday, 0 today, 1 tomorrow…). */
  offset: number;
}

/**
 * The days the viewer can pick: today always; the following days while the guide has programmes on them; past days
 * only when some channel of the list has catch-up (as many as its archive keeps, at most MAX_PAST_DAYS) and the
 * guide still has their programmes. MAX_DAYS chips at most, past days first.
 */
export function guideDays(extent: Extent | undefined, now: number, catchupDays: number): GuideDay[] {
  const today = startOfDay(now);
  const days: GuideDay[] = [];
  if (extent) {
    const past = Math.min(MAX_PAST_DAYS, Math.max(0, Math.floor(catchupDays)));
    for (let n = past; n >= 1; n--) {
      const start = addDays(today, -n);
      if (addDays(start, 1) > extent.start) days.push({ start, offset: -n });
    }
  }
  days.push({ start: today, offset: 0 });
  if (extent) {
    for (let n = 1; days.length < MAX_DAYS; n++) {
      const start = addDays(today, n);
      if (start >= extent.stop) break;
      days.push({ start, offset: n });
    }
  }
  return days;
}

/**
 * The axis of the grid: from the earliest moment the viewer may go back to (the first day offered, today: two
 * hours ago without catch-up) to the end of the last day offered (or of the guide), on half-hour marks.
 */
export function guideAxis(days: readonly GuideDay[], extent: Extent | undefined, now: number, catchupDays: number, pxPerMs: number): Axis {
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const floor = first.offset < 0 || catchupDays > 0 ? first.start : now - PAST_WITHOUT_CATCHUP;
  let start = floorHalfHour(Math.max(floor, extent ? Math.min(extent.start, now) : floor));
  if (first.offset < 0) start = Math.max(start, first.start);
  const dayEnd = addDays(last.start, 1);
  const end = ceilHalfHour(Math.max(now + 3 * HOUR, extent ? Math.min(extent.stop, dayEnd) : now + 3 * HOUR));
  return { start, end: Math.max(end, start + 3 * HOUR), pxPerMs };
}

/** The day (index in `days`) holding `t`; clamped to the first / last day. */
export function dayIndexAt(days: readonly GuideDay[], t: number): number {
  let i = 0;
  for (let k = 0; k < days.length; k++) if (days[k]!.start <= t) i = k;
  return i;
}

// ---------------------------------------------------------------- cells

/**
 * One cell of a channel's row.
 * - programme: a listing; `start` may be later than `programme.start` when the provider's listings overlap (the
 *   later one is drawn after the earlier one, never on top of it).
 * - gap: a hole in the guide between listings (or before the first / after the last one).
 * - none: the channel has no guide at all: one cell for the whole axis.
 */
export type GuideCell =
  | { kind: 'programme'; programme: Programme; start: number; stop: number }
  | { kind: 'gap' | 'none'; start: number; stop: number };

/** Stable id of a cell inside its row (focus memory, React keys). */
export const cellId = (c: GuideCell): string => (c.kind === 'programme' ? `p${c.programme.start}` : `${c.kind}${c.start}`);

/**
 * A channel's cells over [from, to): its listings in order (malformed ones dropped, overlaps pushed after the
 * previous listing, listings wholly hidden by an earlier one dropped) and the holes between them, so the row is
 * covered from `from` to `to` without a single invented programme. `hasGuide` false: one "none" cell.
 */
export function rowCells(programmes: readonly Programme[], from: number, to: number, hasGuide = true): GuideCell[] {
  if (!(to > from)) return [];
  if (!hasGuide) return [{ kind: 'none', start: from, stop: to }];
  const out: GuideCell[] = [];
  // `prev`: where the last listing ended (a listing that began before `from` keeps its real start).
  let prev = -Infinity, cursor = from;
  const sorted = [...programmes].sort((a, b) => a.start - b.start);
  for (const p of sorted) {
    if (!(p.stop > p.start) || p.stop <= from || p.start >= to) continue;
    const start = Math.max(p.start, prev);
    if (p.stop <= start) continue; // hidden by the listing before it
    if (start > cursor) out.push({ kind: 'gap', start: cursor, stop: start });
    out.push({ kind: 'programme', programme: p, start, stop: p.stop });
    prev = cursor = p.stop;
  }
  if (!out.length) return [{ kind: 'gap', start: from, stop: to }];
  if (cursor < to) out.push({ kind: 'gap', start: cursor, stop: to });
  return out;
}

/** Index of the first cell ending after `t` (binary search; cells are in order and do not overlap). */
function firstEndingAfter(cells: readonly GuideCell[], t: number): number {
  let lo = 0, hi = cells.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cells[mid]!.stop <= t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** The cells overlapping [from, to) (what a window of the grid draws). */
export function cellsIn(cells: readonly GuideCell[], from: number, to: number): GuideCell[] {
  const out: GuideCell[] = [];
  for (let i = firstEndingAfter(cells, from); i < cells.length && cells[i]!.start < to; i++) out.push(cells[i]!);
  return out;
}

/** The cell at `t`, else the nearest one (before the first / after the last cell). */
export function cellAt(cells: readonly GuideCell[], t: number): GuideCell | undefined {
  if (!cells.length) return undefined;
  const i = firstEndingAfter(cells, t);
  if (i >= cells.length) return cells[cells.length - 1];
  return cells[i];
}

export type CellTime = 'past' | 'live' | 'future';

/** Whether a cell has ended, is on air or is still to come at `now`. */
export function cellTime(c: Pick<GuideCell, 'start' | 'stop'>, now: number): CellTime {
  if (c.stop <= now) return 'past';
  return c.start <= now ? 'live' : 'future';
}

/** The programme on air at `now` and the one after it, from a row's cells (holes skipped). */
export function nowNextIn(cells: readonly GuideCell[], now: number): { now?: Programme; next?: Programme } {
  let current: Programme | undefined, next: Programme | undefined;
  for (let i = firstEndingAfter(cells, now); i < cells.length; i++) {
    const c = cells[i]!;
    if (c.kind !== 'programme') continue;
    if (c.start <= now && !current) { current = c.programme; continue; }
    if (c.start > now) { next = c.programme; break; }
  }
  return { now: current, next };
}

/** The programme listed after `cell` in its row (holes skipped): the preview's "Up next". */
export function programmeAfter(cells: readonly GuideCell[], cell: GuideCell): Programme | undefined {
  for (let i = firstEndingAfter(cells, cell.start) + 1; i < cells.length; i++) {
    const c = cells[i]!;
    if (c.kind === 'programme' && c.start >= cell.stop) return c.programme;
  }
  return undefined;
}

// ---------------------------------------------------------------- focus and scrolling

/** What the viewer looks at: the window [start, start + span). */
export interface View { start: number; span: number }

/**
 * The moment focus stands for once it lands on `cell`: its start, or the window's start when it began earlier
 * (a programme on air since an hour ago). Up / Down keep this moment, so moving through channels stays at the
 * same time instead of drifting to each programme's start.
 */
export function focusTime(cell: Pick<GuideCell, 'start' | 'stop'>, view: View): number {
  return Math.min(cell.stop - 1, Math.max(cell.start, view.start));
}

/**
 * Where the window starts for "now": the half hour before now, a quarter of an hour of margin included, so the
 * programme on air and the now line are never pinned against the channel column (19:00 → 18:30, 19:20 → 19:00).
 */
export function homeStart(now: number, span: number, axis: Pick<Axis, 'start' | 'end'>): number {
  return clampView(floorHalfHour(now - 15 * MINUTE), span, axis);
}

/** Clamps a window start to the axis. */
export function clampView(start: number, span: number, axis: Pick<Axis, 'start' | 'end'>): number {
  return Math.max(axis.start, Math.min(start, axis.end - span));
}

/**
 * Where the window goes so `cell` (just focused) is properly visible. It moves only when it must, by whole half
 * hours, instantly:
 * - a cell that started before the window keeps it while enough of it shows (its text follows the left edge);
 *   otherwise the window goes back to show its end part;
 * - a cell starting near or past the right edge brings the window to half an hour before it;
 * - a long cell that starts in the right half and runs past the edge is brought in from its start (only a sliver of
 *   it, and of its focus ring, showed otherwise).
 */
export function revealCell(view: View, cell: Pick<GuideCell, 'start' | 'stop'>, axis: Pick<Axis, 'start' | 'end'>): number {
  const end = view.start + view.span;
  const len = cell.stop - cell.start;
  const need = Math.min(len, view.span * 0.3);
  let start = view.start;
  if (cell.start < view.start) {
    if (cell.stop - view.start < need) start = floorHalfHour(Math.max(cell.start, cell.stop - view.span * 0.75));
  } else if (cell.start > end - need) {
    start = floorHalfHour(cell.start) - HALF_HOUR;
  } else if (cell.stop > end && cell.start > view.start + view.span / 2) {
    start = floorHalfHour(cell.start) - HALF_HOUR;
  }
  return clampView(start, view.span, axis);
}

export type Move = 'left' | 'right' | 'up' | 'down';

/** The cell before / after `current` in its row; undefined at the row's start / end. */
export function stepInRow(cells: readonly GuideCell[], current: GuideCell, dir: 'left' | 'right'): GuideCell | undefined {
  const i = cells.findIndex((c) => c.start === current.start && c.stop === current.stop && c.kind === current.kind);
  if (i < 0) return cellAt(cells, current.start);
  return cells[dir === 'left' ? i - 1 : i + 1];
}

/** Rows a page (Channel up / down) moves: what the window shows, less one row of context. */
export const pageRows = (visibleRows: number): number => Math.max(1, Math.floor(visibleRows) - 1);

// ---------------------------------------------------------------- rows (vertical window)

/** First and last row (exclusive) to draw for a vertical scroll offset, with `overscan` rows each side. */
export function rowWindow(scrollTop: number, height: number, pitch: number, count: number, overscan = 3): { first: number; last: number } {
  if (count <= 0 || pitch <= 0) return { first: 0, last: 0 };
  const first = Math.max(0, Math.floor(scrollTop / pitch) - overscan);
  const last = Math.min(count, Math.ceil((scrollTop + Math.max(height, pitch)) / pitch) + overscan);
  return { first, last: Math.max(first, last) };
}

/** Vertical scroll offset that shows row `index` with half a row of context above / below (unchanged when it shows). */
export function revealRow(scrollTop: number, height: number, pitch: number, index: number, count: number): number {
  const top = index * pitch;
  const margin = Math.min(pitch / 2, Math.max(0, (height - pitch) / 2));
  let next = scrollTop;
  if (top - margin < scrollTop) next = top - margin;
  else if (top + pitch + margin > scrollTop + height) next = top + pitch + margin - height;
  return Math.max(0, Math.min(next, Math.max(0, count * pitch - height)));
}

// ---------------------------------------------------------------- ruler

/** Half-hour marks between `from` and `to` (local time). `day` marks a local midnight. */
export function rulerMarks(from: number, to: number): { at: number; day: boolean }[] {
  const out: { at: number; day: boolean }[] = [];
  for (let t = ceilHalfHour(from); t < to; t = floorHalfHour(t + HALF_HOUR + MINUTE)) {
    out.push({ at: t, day: startOfDay(t) === t });
  }
  return out;
}

/** Minutes until a programme starts (rounded up); 0 once it has. */
export function minutesUntil(p: Pick<Programme, 'start'>, now: number): number {
  return Math.max(0, Math.ceil((p.start - now) / MINUTE));
}
