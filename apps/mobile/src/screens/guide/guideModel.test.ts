import { describe, expect, it } from 'vitest';
import { EpgIndex, type Programme } from '@nexus/core';
import {
  DAY, HALF_HOUR, HOUR, MAX_DAYS, MINUTE, PAST_WITHOUT_CATCHUP, addDays, cellAt, cellId, cellTime, cellsIn, clampView, dayIndexAt, floorHalfHour,
  focusTime, guideAxis, guideDays, guideExtent, homeStart, nowNextIn, pageRows, programmeAfter, revealCell, revealRow, rowCells, rowWindow, rulerMarks,
  startOfDay, stepInRow, timeToX, xToTime, minutesUntil, type GuideCell,
} from './guideModel';

const T0 = new Date(2026, 11, 28, 20, 10).getTime(); // a Monday evening, local time
const at = (h: number, m = 0, dayOffset = 0) => { const d = new Date(2026, 11, 28 + dayOffset, h, m); return d.getTime(); };
const p = (start: number, stop: number, title = 't'): Programme => ({ channelId: 'c', start, stop, title });

describe('guide axis: time ↔ x', () => {
  const axis = { start: at(18), end: at(23), pxPerMs: 360 / HOUR };
  it('maps times to pixels and back, proportional to duration', () => {
    expect(timeToX(axis, at(18))).toBe(0);
    expect(timeToX(axis, at(19, 30))).toBeCloseTo(540);
    expect(xToTime(axis, 540)).toBe(at(19, 30));
    // a 10-minute programme is a sixth of an hour wide
    expect(timeToX(axis, at(20, 10)) - timeToX(axis, at(20))).toBeCloseTo(60);
  });
  it('rounds to half hours in local time', () => {
    expect(floorHalfHour(at(20, 10))).toBe(at(20));
    expect(floorHalfHour(at(20, 45))).toBe(at(20, 30));
    expect(floorHalfHour(at(20, 30))).toBe(at(20, 30));
  });
  it('"Now" opens the window on the half hour before now, with a quarter of an hour of margin', () => {
    expect(homeStart(at(19), 2 * HOUR, axis)).toBe(at(18, 30));
    expect(homeStart(at(19, 20), 2 * HOUR, axis)).toBe(at(19));
    expect(homeStart(at(22, 50), 2 * HOUR, axis)).toBe(at(21)); // clamped to the axis end
  });
  it('clamps a window to the axis', () => {
    expect(clampView(at(17), 2 * HOUR, axis)).toBe(at(18));
    expect(clampView(at(22, 30), 2 * HOUR, axis)).toBe(at(21));
    expect(clampView(at(19), 2 * HOUR, axis)).toBe(at(19));
  });
});

describe('row cells: real listings, holes filled, nothing invented', () => {
  it('fills holes before, between and after listings with gap cells', () => {
    const cells = rowCells([p(at(19), at(20), 'A'), p(at(20, 30), at(21), 'B')], at(18), at(22));
    expect(cells.map((c) => [c.kind, c.start, c.stop])).toEqual([
      ['gap', at(18), at(19)], ['programme', at(19), at(20)], ['gap', at(20), at(20, 30)], ['programme', at(20, 30), at(21)], ['gap', at(21), at(22)],
    ]);
  });
  it('pushes an overlapping listing after the previous one and drops one wholly hidden', () => {
    const cells = rowCells([p(at(19), at(21), 'long'), p(at(20), at(22), 'overlap'), p(at(19, 30), at(20, 30), 'hidden')], at(19), at(22));
    expect(cells.filter((c) => c.kind === 'programme').map((c) => (c.kind === 'programme' ? [c.programme.title, c.start] : null))).toEqual([['long', at(19)], ['overlap', at(21)]]);
    for (let i = 1; i < cells.length; i++) expect(cells[i]!.start).toBe(cells[i - 1]!.stop);
  });
  it('drops malformed listings; a channel without guide is one "none" cell; a guide with no listings here is one gap', () => {
    expect(rowCells([p(at(20), at(20)), p(at(21), at(20))], at(18), at(22))).toEqual([{ kind: 'gap', start: at(18), stop: at(22) }]);
    expect(rowCells([], at(18), at(22), false)).toEqual([{ kind: 'none', start: at(18), stop: at(22) }]);
    expect(rowCells([p(at(19), at(20))], at(22), at(18))).toEqual([]);
  });
  it('keeps a programme that started before the axis whole (its real times), and its id stable', () => {
    const [first] = rowCells([p(at(17), at(19), 'early')], at(18), at(22));
    expect(first).toMatchObject({ kind: 'programme', start: at(17), stop: at(19) });
    expect(cellId(first!)).toBe(`p${at(17)}`);
  });
});

describe('windowing: only cells overlapping the visible time are drawn', () => {
  const day = Array.from({ length: 48 }, (_, i) => p(at(0) + i * HALF_HOUR, at(0) + (i + 1) * HALF_HOUR, `slot ${i}`));
  const cells = rowCells(day, at(0), at(0, 0, 1));
  it('returns the overlapping cells only, in order', () => {
    const w = cellsIn(cells, at(20, 10), at(22, 10));
    expect(w.map((c) => c.start)).toEqual([at(20), at(20, 30), at(21), at(21, 30), at(22)]);
  });
  it('is empty outside the row and handles edges exactly', () => {
    expect(cellsIn(cells, at(0, 0, 2), at(1, 0, 2))).toEqual([]);
    expect(cellsIn(cells, at(20), at(20, 30)).map((c) => c.start)).toEqual([at(20)]);
  });
});

describe('now / next detection', () => {
  const cells = rowCells([p(at(19), at(20, 30), 'Now'), p(at(21), at(22), 'Next'), p(at(22), at(23), 'Later')], at(18), at(23));
  it('finds the programme on air and the next one (holes skipped)', () => {
    const nn = nowNextIn(cells, at(20, 10));
    expect(nn.now?.title).toBe('Now');
    expect(nn.next?.title).toBe('Next');
  });
  it('in a hole: nothing on air, the next listing next', () => {
    const nn = nowNextIn(cells, at(20, 45));
    expect(nn.now).toBeUndefined();
    expect(nn.next?.title).toBe('Next');
  });
  it('says past / live / future and what follows a cell', () => {
    expect(cellTime({ start: at(19), stop: at(20) }, at(20))).toBe('past');
    expect(cellTime({ start: at(19), stop: at(20, 30) }, at(20))).toBe('live');
    expect(cellTime({ start: at(21), stop: at(22) }, at(20))).toBe('future');
    const now = cellAt(cells, at(20))!;
    expect(programmeAfter(cells, now)?.title).toBe('Next');
    expect(programmeAfter(cells, cells[cells.length - 1]!)).toBeUndefined();
    expect(minutesUntil({ start: at(21) }, at(20, 10, 0) + 30_000)).toBe(50);
  });
});

describe('focus: Up / Down keep the time, Left / Right step through the row', () => {
  const view = { start: at(20), span: 2 * HOUR };
  const a = rowCells([p(at(19), at(21), 'A long'), p(at(21), at(21, 30), 'A short')], at(18), at(23));
  const b = rowCells([p(at(20), at(20, 15), 'B1'), p(at(20, 15), at(20, 45), 'B2'), p(at(20, 45), at(22), 'B3')], at(18), at(23));
  it('focus time is the cell start, or the window start for a cell that began earlier', () => {
    expect(focusTime(cellAt(a, at(20, 30))!, view)).toBe(at(20));
    expect(focusTime(cellAt(b, at(20, 20))!, view)).toBe(at(20, 15));
  });
  it('Down picks the programme overlapping the focused time, and repeated Up / Down do not drift', () => {
    let t = focusTime(cellAt(b, at(20, 20))!, view); // B2 at 20:15
    const down = cellAt(a, t)!;
    expect(down.kind === 'programme' && down.programme.title).toBe('A long');
    const up = cellAt(b, t)!; // the time is kept, not reset to A long's start
    expect(up.kind === 'programme' && up.programme.title).toBe('B2');
    t = focusTime(cellAt(b, at(20, 50))!, view);
    expect((cellAt(a, t) as Extract<GuideCell, { kind: 'programme' }>).programme.title).toBe('A long');
  });
  it('picks the nearest cell when the time is outside the row', () => {
    expect(cellAt(a, at(10))).toBe(a[0]);
    expect(cellAt(a, at(23, 30))).toBe(a[a.length - 1]);
  });
  it('steps left / right through programmes and holes, undefined at the ends', () => {
    const first = a[0]!;
    expect(stepInRow(a, first, 'left')).toBeUndefined();
    expect(stepInRow(a, first, 'right')).toBe(a[1]);
    expect(stepInRow(a, a[a.length - 1]!, 'right')).toBeUndefined();
  });
});

describe('scrolling by time to reveal the focused cell', () => {
  const axis = { start: at(14), end: at(23, 30) };
  const view = { start: at(20), span: 2 * HOUR };
  it('does not move for a cell fully in view or a long one already showing enough', () => {
    expect(revealCell(view, { start: at(20, 30), stop: at(21) }, axis)).toBe(at(20));
    expect(revealCell(view, { start: at(18), stop: at(21) }, axis)).toBe(at(20));
  });
  it('a cell at / past the right edge brings the window to half an hour before it', () => {
    expect(revealCell(view, { start: at(22), stop: at(22, 30) }, axis)).toBe(at(21, 30));
    expect(revealCell(view, { start: at(21, 50), stop: at(22, 20) }, axis)).toBe(at(21));
  });
  it('a long cell starting in the right half is brought in from its start', () => {
    expect(revealCell(view, { start: at(21, 15), stop: at(23, 15) }, axis)).toBe(at(20, 30));
  });
  it('a cell that ended just before the window brings it back, never past the axis', () => {
    expect(revealCell(view, { start: at(19, 30), stop: at(20, 5) }, axis)).toBe(at(19, 30));
    expect(revealCell(view, { start: at(10), stop: at(14, 10) }, axis)).toBe(at(14));
    expect(revealCell(view, { start: at(23), stop: at(23, 45) }, axis)).toBe(at(21, 30));
  });
});

describe('vertical window', () => {
  it('draws the rows in view plus overscan, never past the list', () => {
    expect(rowWindow(0, 260, 52, 20000)).toEqual({ first: 0, last: 8 });
    expect(rowWindow(52 * 1000, 260, 52, 20000)).toEqual({ first: 997, last: 1008 });
    expect(rowWindow(52 * 19998, 260, 52, 20000).last).toBe(20000);
    expect(rowWindow(0, 260, 52, 0)).toEqual({ first: 0, last: 0 });
  });
  it('reveals a row with half a row of context, only when needed', () => {
    expect(revealRow(0, 260, 52, 2, 100)).toBe(0);
    expect(revealRow(0, 260, 52, 5, 100)).toBe(5 * 52 + 52 + 26 - 260);
    expect(revealRow(520, 260, 52, 9, 100)).toBe(9 * 52 - 26);
    expect(revealRow(0, 260, 52, 99, 100)).toBe(100 * 52 - 260);
    expect(pageRows(5.2)).toBe(4);
  });
});

describe('days and axis', () => {
  const extent = { start: at(14, 0, -1), stop: at(6, 0, 3) }; // yesterday 14:00 → in three days 06:00
  it('offers today and the following days while the guide has programmes', () => {
    const days = guideDays(extent, T0, 0);
    expect(days.map((d) => d.offset)).toEqual([0, 1, 2, 3]);
    expect(days[1]!.start).toBe(addDays(T0, 1));
  });
  it('offers past days only with catch-up and only where the guide has data', () => {
    expect(guideDays(extent, T0, 7).map((d) => d.offset)).toEqual([-1, 0, 1, 2, 3]);
    expect(guideDays({ start: at(23, 30, -2), stop: extent.stop }, T0, 7).map((d) => d.offset)).toEqual([-2, -1, 0, 1, 2, 3]);
  });
  it('never offers more than MAX_DAYS, and only today without a guide', () => {
    expect(guideDays({ start: extent.start, stop: T0 + 30 * DAY }, T0, 0)).toHaveLength(MAX_DAYS);
    expect(guideDays(undefined, T0, 7).map((d) => d.offset)).toEqual([0]);
  });
  it('the axis starts two hours ago without catch-up, at the first day with it, on half hours', () => {
    const days = guideDays(extent, T0, 0);
    const axis = guideAxis(days, extent, T0, 0, 1);
    expect(axis.start).toBe(floorHalfHour(T0 - PAST_WITHOUT_CATCHUP));
    expect(axis.end).toBe(at(6, 0, 3));
    const withCatchup = guideAxis(guideDays(extent, T0, 7), extent, T0, 7, 1);
    expect(withCatchup.start).toBe(at(14, 0, -1)); // the guide starts yesterday 14:00
  });
  it('finds the day of a moment', () => {
    const days = guideDays(extent, T0, 7);
    expect(dayIndexAt(days, T0)).toBe(1);
    expect(days[dayIndexAt(days, at(1, 0, 2))]!.offset).toBe(2);
    expect(dayIndexAt(days, at(0, 0, -5))).toBe(0);
    expect(startOfDay(T0)).toBe(at(0));
  });
  it('samples the guide span from the index', () => {
    const ix = new EpgIndex([{ channelId: 'a', start: at(10), stop: at(11), title: 'x' }, { channelId: 'b', start: at(9), stop: at(23), title: 'y' }]);
    expect(guideExtent((id, f, t) => ix.range(id, f, t), ['a', 'b', '', 'a'], T0)).toEqual({ start: at(9), stop: at(23) });
    expect(guideExtent((id, f, t) => ix.range(id, f, t), ['zz'], T0)).toBeUndefined();
  });
});

describe('ruler', () => {
  it('marks every half hour and flags midnight', () => {
    const marks = rulerMarks(at(23, 10), at(1, 10, 1));
    expect(marks.map((m) => new Date(m.at).getHours() * 60 + new Date(m.at).getMinutes())).toEqual([23 * 60 + 30, 0, 30, 60]);
    expect(marks.find((m) => m.day)?.at).toBe(at(0, 0, 1));
    expect(rulerMarks(at(20), at(21)).map((m) => m.at)).toEqual([at(20), at(20, 30)]);
  });
  it('steps whole minutes', () => { expect(MINUTE * 30).toBe(HALF_HOUR); });
});
