import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type Ref } from 'react';
import { catchupAvailability, catchupInfo, type EpgIndex, type Programme } from '@nexus/core';
import { ChannelLogo, Icon } from '@nexus/ui';
import { formatTime, useLocale, useT } from '../../i18n';
import { remoteLikely } from '../../layout/remoteNavigation';
import type { LiveChannel } from '../live/liveModel';
import {
  HOUR, cellAt, cellId, cellTime, cellsIn, clampView, floorHalfHour, focusTime, homeStart, pageRows, programmeAfter, revealCell, revealRow, rowCells, rowWindow,
  rulerMarks, timeToX, xToTime, type Axis, type GuideCell, type View,
} from './guideModel';

/** Long press of OK on the remote (same as a channel row in Live TV). */
const LONG_PRESS_MS = 500;

/** What the grid tells the screen about the focused (or, while focus is elsewhere, the selected) cell. */
export interface GuideSelection {
  /** Channel key and cell start: changes whenever the selection does. */
  key: string;
  channel: LiveChannel;
  row: number;
  cell: GuideCell;
  /** The programme listed after the cell: the preview's "Up next". */
  next?: Programme;
}

/** Where the viewer was in the grid (memory only): Back from the player returns there. */
export interface GuideMemory { key: string; at: number; viewStart: number; scrollTop: number; zone: 'cell' | 'channel' }

export interface EpgGridHandle {
  /** Moves the window (and the selection) to `t`: "Now" (`now: true`) or the same time on another day. Focus stays where it is. */
  jumpTo(t: number, opts?: { now?: boolean }): void;
  /** Puts remote focus on the selected cell (Down from the toolbar). */
  focusSelected(): void;
}

export interface EpgGridProps {
  channels: readonly LiveChannel[];
  epg?: EpgIndex;
  axis: Axis;
  now: number;
  /** TV / remote layout (focus follows the remote; OK on a programme on air plays it). */
  tv: boolean;
  /** Sizes in CSS px. */
  metrics: { col: number; pitch: number; ruler: number; logo: number; gap: number; unit: number };
  favourites: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  /** `channelKey@start` of programmes with a reminder. */
  reminderKeys: ReadonlySet<string>;
  /** Where to start: a channel (Live's "Open in the TV guide") or the remembered place (Back from the player). */
  initial?: { key?: string; memory?: GuideMemory };
  /** Written on every move (the screen keeps it for when the viewer comes back). */
  memory: { current: GuideMemory | null };
  /** "Today" / "Tomorrow" / weekday for the ruler's corner. */
  dayLabel: (t: number) => string;
  onSelect: (s: GuideSelection) => void;
  /** The moment the viewer looks at changed (day chips follow it). */
  onMoment?: (t: number) => void;
  onPlay: (c: LiveChannel) => void;
  onDetails: (c: LiveChannel, p: Programme) => void;
  onChannelOptions: (c: LiveChannel) => void;
  ref?: Ref<EpgGridHandle>;
}

interface Nav { row: number; at: number; start: number | null; zone: 'cell' | 'channel' }

/**
 * The programme grid of the TV guide (Module 5): channels down (a sticky column: number, logo, name), time across (a
 * sticky ruler of half hours), programmes as cards as wide as they last, and a red "now" line.
 *
 * Performance (20 000 channels × days of programmes): rows are virtualised (only the rows on screen and a few around
 * them are in the DOM) and so are programmes (only those overlapping the visible time, plus a margin). A row's cells
 * are worked out once per guide and axis, for the rows drawn. Every remote step computes its scroll offsets from the
 * model (no layout reads), sets them instantly and renders the new window in the same frame.
 *
 * Remote: Left / Right move between programmes (past the right edge the grid scrolls by time, by half hours); Up / Down
 * move between channels keeping the moment in view (the programme on at that time); Left from the earliest programme
 * in view goes to its channel, and Left there goes back in time (an hour a press), Right enters the programmes at that
 * time; Up from the first row leaves the grid (the toolbar); Page / Channel up and down move a screenful of channels. OK on a programme on air (or a cell without
 * listings) plays the channel; on another programme, opens its details; hold OK or Menu: details (a channel: its
 * options). Touch: a tap on a programme opens its details; the grid scrolls both ways.
 */
export function EpgGrid({
  channels, epg, axis, now, tv, metrics, favourites, locked, reminderKeys, initial, memory, dayLabel,
  onSelect, onMoment, onPlay, onDetails, onChannelOptions, ref,
}: EpgGridProps) {
  const t = useT();
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const { col, pitch, ruler, gap } = metrics;
  const px = axis.pxPerMs;
  const count = channels.length;

  // Size of the scroller (read on resize only) and its scroll offsets: `pos` always current (scroll events, remote
  // steps), `win` what was last rendered (updated when the drawn window must change).
  const [size, setSize] = useState({ w: 0, h: 0 });
  const pos = useRef({ x: 0, y: 0 });
  const [win, setWin] = useState({ x: 0, y: 0 });
  const [nav, setNav] = useState<Nav>({ row: 0, at: now, start: null, zone: 'cell' });
  const navRef = useRef(nav);
  navRef.current = nav;
  const [inside, setInside] = useState(false);
  // Remote focus follows the selection once the step that moved it is rendered (a counter, so a step that changes
  // nothing visible, e.g. Down from the toolbar onto the selection, still focuses it).
  const [focusTick, setFocusTick] = useState(0);

  const span = size.w > col ? (size.w - col) / px : 2 * 3_600_000;
  const rowsHeight = Math.max(0, size.h - ruler);

  // A row's cells over the whole axis, cached per guide channel for this guide and axis.
  const cache = useMemo(() => new Map<string, GuideCell[]>(), [epg, axis.start, axis.end]); // eslint-disable-line react-hooks/exhaustive-deps
  const cellsOf = useCallback((c: LiveChannel): GuideCell[] => {
    const id = c.epgId && epg?.has(c.epgId) ? c.epgId : '';
    const hit = cache.get(id);
    if (hit) return hit;
    const cells = rowCells(id && epg ? epg.range(id, axis.start, axis.end) : [], axis.start, axis.end, !!id);
    if (cache.size > 600) cache.clear();
    cache.set(id, cells);
    return cells;
  }, [cache, epg, axis.start, axis.end]);

  const viewAt = (x: number): View => ({ start: xToTime(axis, x), span });
  const maxX = Math.max(0, timeToX(axis, axis.end) - (size.w - col));
  const maxY = Math.max(0, count * pitch - rowsHeight);

  /** Sets the scroll offsets now (instant, never smooth) and renders that window in the same frame. */
  const scrollTo = useCallback((x: number, y: number) => {
    const el = scroller.current;
    const nx = Math.round(Math.max(0, Math.min(x, maxX))), ny = Math.round(Math.max(0, Math.min(y, maxY)));
    pos.current = { x: nx, y: ny };
    if (el) {
      if (Math.abs(el.scrollLeft - nx) >= 1) el.scrollLeft = nx;
      if (Math.abs(el.scrollTop - ny) >= 1) el.scrollTop = ny;
    }
    setWin((w) => (w.x === nx && w.y === ny ? w : { x: nx, y: ny }));
  }, [maxX, maxY]);

  // Measure (and re-measure on resize).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : undefined;
    ro?.observe(el);
    window.addEventListener('resize', read);
    return () => { ro?.disconnect(); window.removeEventListener('resize', read); };
  }, []);

  // Touch / wheel scrolling: the drawn window follows, re-rendered only when it must move (a row or a quarter of the
  // visible time further), at most once per frame; once the grid rests, it is drawn for exactly where it stopped.
  const [settled, setSettled] = useState(true);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let raf = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      pos.current = { x: el.scrollLeft, y: el.scrollTop };
      setSettled(false);
      if (rest) clearTimeout(rest);
      rest = setTimeout(() => { rest = undefined; setWin({ ...pos.current }); setSettled(true); }, 140);
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const { x, y } = pos.current;
        setWin((w) => (Math.abs(w.x - x) < (size.w - col) / 4 && Math.abs(w.y - y) < pitch ? w : { x, y }));
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); if (rest) clearTimeout(rest); };
  }, [size.w, col, pitch]);

  // The axis moved (its start follows the clock): keep the same moment on screen.
  const axisStart = useRef(axis.start);
  useLayoutEffect(() => {
    if (axisStart.current === axis.start) return;
    const dx = (axisStart.current - axis.start) * px;
    axisStart.current = axis.start;
    scrollTo(pos.current.x + dx, pos.current.y);
  }, [axis.start, px, scrollTo]);

  // First placement, once the scroller is measured: a channel asked for, the remembered place, or now on the first row.
  const placed = useRef(false);
  useLayoutEffect(() => {
    // Waits for the measured width, unless the scroller has none to measure (not laid out: a test DOM).
    if (placed.current || count === 0 || (size.w === 0 && (scroller.current?.clientWidth ?? 0) > 0)) return;
    placed.current = true;
    const m = initial?.memory;
    const byKey = (key?: string) => (key ? channels.findIndex((c) => c.key === key) : -1);
    const home = homeStart(now, span, axis);
    if (m && byKey(m.key) >= 0) {
      const row = byKey(m.key);
      const start = clampView(m.viewStart, span, axis);
      const top = Math.abs(m.scrollTop - row * pitch) < rowsHeight ? m.scrollTop : revealRow(0, rowsHeight, pitch, row, count);
      scrollTo(timeToX(axis, start), top);
      const cell = cellAt(cellsOf(channels[row]!), m.at);
      setNav({ row, at: m.at, start: cell?.start ?? null, zone: m.zone });
    } else {
      const row = Math.max(0, byKey(initial?.key));
      scrollTo(timeToX(axis, home), Math.max(0, (row - 1) * pitch));
      const cell = cellAt(cellsOf(channels[row]!), now);
      setNav({ row, at: now, start: cell?.start ?? null, zone: 'cell' });
    }
    // With a remote, focus lands in the grid at once unless the viewer is already somewhere (the header).
    const a = document.activeElement;
    if (remoteLikely() && (!a || a === document.body)) setFocusTick((n) => n + 1);
  }, [size.w, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // The list changed (another category): back to its first row, same moment.
  const listKey = channels.length ? `${channels.length}:${channels[0]!.key}:${channels[channels.length - 1]!.key}` : '';
  const shownList = useRef(listKey);
  useLayoutEffect(() => {
    if (shownList.current === listKey) return;
    shownList.current = listKey;
    if (!placed.current || !count) return;
    scrollTo(pos.current.x, 0);
    const cell = cellAt(cellsOf(channels[0]!), navRef.current.at);
    setNav((n) => ({ ...n, row: 0, start: cell?.start ?? null }));
  }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const row = Math.min(nav.row, Math.max(0, count - 1));
  const rowChannel = channels[row];
  const rowCellsNow = rowChannel ? cellsOf(rowChannel) : [];
  const navCell = rowChannel ? (nav.start !== null ? rowCellsNow.find((c) => c.start === nav.start) : undefined) ?? cellAt(rowCellsNow, nav.at) : undefined;

  // Tell the screen what is selected, and keep the memory current.
  useEffect(() => {
    if (!rowChannel || !navCell) return;
    onSelect({ key: `${rowChannel.key}|${navCell.kind}${navCell.start}`, channel: rowChannel, row, cell: navCell, next: programmeAfter(rowCellsNow, navCell) });
  }, [rowChannel, navCell?.start, navCell?.stop, cache]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!rowChannel) return;
    memory.current = { key: rowChannel.key, at: nav.at, viewStart: xToTime(axis, win.x), scrollTop: win.y, zone: nav.zone };
    const v = viewAt(win.x);
    onMoment?.(nav.at >= v.start && nav.at < v.start + v.span ? nav.at : v.start);
  }, [rowChannel, nav.at, nav.zone, win.x, win.y, axis.start]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remote focus follows the selection after a step (the target is rendered by then).
  const focusNav = useCallback(() => {
    const el = scroller.current;
    const n = navRef.current;
    const target = el?.querySelector<HTMLElement>(n.zone === 'channel' ? `[data-chan="${n.row}"]` : `[data-row="${n.row}"][data-start="${n.start}"]`)
      ?? el?.querySelector<HTMLElement>(`[data-chan="${n.row}"]`);
    target?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => { if (focusTick) focusNav(); }, [focusTick, focusNav]);

  /** Applies a move: new selection, scroll offsets from the model, focus after render. */
  const go = (next: Nav, x: number, y: number) => {
    scrollTo(x, y);
    setNav(next);
    setFocusTick((k) => k + 1);
  };

  const step = (dir: 'left' | 'right' | 'up' | 'down' | 'pageUp' | 'pageDown'): boolean => {
    const n = navRef.current;
    const c = channels[n.row];
    if (!c) return false;
    const { x, y } = pos.current;
    const view = viewAt(x);
    const cells = cellsOf(c);
    const current = (n.start !== null ? cells.find((k) => k.start === n.start) : undefined) ?? cellAt(cells, n.at);
    if (dir === 'up' || dir === 'down' || dir === 'pageUp' || dir === 'pageDown') {
      const by = dir === 'up' ? -1 : dir === 'down' ? 1 : (dir === 'pageUp' ? -1 : 1) * pageRows(rowsHeight / pitch);
      const r = Math.max(0, Math.min(count - 1, n.row + by));
      if (r === n.row) return dir === 'down' || dir === 'pageDown' || dir === 'pageUp'; // Up from the first row leaves the grid
      const target = cellAt(cellsOf(channels[r]!), n.at);
      // The moment is kept; the window moves only when the new cell does not show at all.
      let start = view.start;
      if (target && (target.stop <= view.start || target.start >= view.start + view.span)) start = revealCell(view, target, axis);
      go({ row: r, at: n.at, start: target?.start ?? null, zone: n.zone }, timeToX(axis, start), revealRow(y, rowsHeight, pitch, r, count));
      return true;
    }
    if (n.zone === 'channel') {
      // Left on the channel column goes back in time (an hour a press, to the start of the guide); Right enters the
      // programmes at the window's time: the past (catch-up) is a few presses away, never dozens of programmes.
      if (dir === 'left') {
        const start = clampView(view.start - HOUR, span, axis);
        if (start < view.start) go({ ...n, at: start, start: null }, timeToX(axis, start), y);
        return true;
      }
      const target = cellAt(cells, Math.max(n.at, view.start));
      if (!target) return true;
      const start = revealCell(view, target, axis);
      go({ row: n.row, at: focusTime(target, { start, span }), start: target.start, zone: 'cell' }, timeToX(axis, start), y);
      return true;
    }
    if (!current) return false;
    const i = cells.indexOf(current);
    const target = cells[dir === 'left' ? i - 1 : i + 1];
    // Left from the earliest programme in view (the one before it ended before the window) goes to the channel.
    if (dir === 'left' && (!target || target.stop <= Math.max(axis.start, view.start))) {
      go({ ...n, zone: 'channel' }, x, y);
      return true;
    }
    if (!target || (dir === 'right' && target.start >= axis.end)) return true;
    const start = revealCell(view, target, axis);
    go({ row: n.row, at: focusTime(target, { start, span }), start: target.start, zone: 'cell' }, timeToX(axis, start), y);
    return true;
  };

  useImperativeHandle(ref, () => ({
    jumpTo(time, opts) {
      const c = channels[navRef.current.row];
      if (!c) return;
      const start = opts?.now ? homeStart(time, span, axis) : clampView(floorHalfHour(time), span, axis);
      const at = opts?.now ? time : Math.max(time, start);
      const cell = cellAt(cellsOf(c), at);
      scrollTo(timeToX(axis, start), pos.current.y);
      setNav((n) => ({ ...n, at, start: cell?.start ?? null, zone: 'cell' }));
    },
    focusSelected() {
      const n = navRef.current;
      // The selection may have scrolled away (touch): bring it back first.
      const y = revealRow(pos.current.y, rowsHeight, pitch, n.row, count);
      const c = channels[n.row];
      const cell = c ? cellAt(cellsOf(c), n.at) : undefined;
      const view = viewAt(pos.current.x);
      const x = cell && (cell.stop <= view.start || cell.start >= view.start + view.span) ? timeToX(axis, revealCell(view, cell, axis)) : pos.current.x;
      go(n, x, y);
    },
  }));

  // ---- keys: arrows (claimed with preventDefault, see remoteNavigation.ts), pages, OK (hold: details), Menu.
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean; held: boolean }>({ fired: false, held: false });
  const clearPress = () => { if (press.current.timer) clearTimeout(press.current.timer); press.current = { fired: false, held: false }; };
  const targetOf = (el: EventTarget | null) => {
    const b = (el as HTMLElement | null)?.closest<HTMLElement>('[data-row], [data-chan]');
    if (!b) return undefined;
    const r = Number(b.dataset.row ?? b.dataset.chan);
    const c = channels[r];
    if (!c) return undefined;
    if (b.dataset.chan !== undefined) return { channel: c, cell: undefined };
    const cell = cellsOf(c).find((k) => k.start === Number(b.dataset.start));
    return { channel: c, cell };
  };
  const longAction = (el: EventTarget | null) => {
    const hit = targetOf(el);
    if (!hit) return;
    if (hit.cell?.kind === 'programme') onDetails(hit.channel, hit.cell.programme);
    else onChannelOptions(hit.channel);
  };
  const activate = (el: EventTarget | null, pointer: boolean) => {
    const hit = targetOf(el);
    if (!hit) return;
    const { channel, cell } = hit;
    if (!cell || cell.kind !== 'programme') { onPlay(channel); return; }
    // Remote / keyboard: OK on what is on air plays it. Touch / mouse: a tap opens the details (Watch now is there).
    if (!pointer && cellTime(cell, Date.now()) === 'live') onPlay(channel);
    else onDetails(channel, cell.programme);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === 'ContextMenu' || k === 'Menu' || k === 'm') { e.preventDefault(); clearPress(); longAction(e.target); return; }
    if (k === 'Enter') {
      if (!(e.target as HTMLElement).closest('[data-row], [data-chan]')) return;
      e.preventDefault();
      if (e.repeat || press.current.held) return;
      clearPress();
      press.current.held = true;
      const target = e.target;
      press.current.timer = setTimeout(() => { press.current.fired = true; press.current.timer = undefined; longAction(target); }, LONG_PRESS_MS);
      return;
    }
    const dir = k === 'ArrowLeft' ? 'left' : k === 'ArrowRight' ? 'right' : k === 'ArrowUp' ? 'up' : k === 'ArrowDown' ? 'down'
      : k === 'PageUp' || k === 'ChannelUp' ? 'pageUp' : k === 'PageDown' || k === 'ChannelDown' ? 'pageDown' : null;
    if (!dir) return;
    if (step(dir)) e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || !press.current.held) return;
    const fired = press.current.fired;
    clearPress();
    if (!fired) activate(e.target, false);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!(e.target as HTMLElement).closest('[data-row], [data-chan]')) return;
    activate(e.target, e.detail !== 0);
  };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if (!(e.target as HTMLElement).closest('[data-row], [data-chan]')) return;
    e.preventDefault();
    longAction(e.target);
  };
  // Focus arriving from elsewhere (a tap, the remote controller, Back from a sheet) selects what it lands on.
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    setInside(true);
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-row], [data-chan]');
    if (!b) return;
    const r = Number(b.dataset.row ?? b.dataset.chan);
    const n = navRef.current;
    if (b.dataset.chan !== undefined) { if (n.row !== r || n.zone !== 'channel') setNav({ ...n, row: r, zone: 'channel' }); return; }
    const start = Number(b.dataset.start);
    if (n.row === r && n.start === start && n.zone === 'cell') return;
    const cell = channels[r] ? cellsOf(channels[r]!).find((k) => k.start === start) : undefined;
    setNav({ row: r, at: cell ? focusTime(cell, viewAt(pos.current.x)) : n.at, start, zone: 'cell' });
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setInside(false); clearPress(); }
  };

  // ---- what is drawn
  const rows = rowWindow(win.y, rowsHeight, pitch, count, tv ? 2 : 6);
  const buffer = (tv ? 0.5 : 1) * span;
  const from = Math.max(axis.start, xToTime(axis, win.x) - buffer);
  const to = Math.min(axis.end, xToTime(axis, win.x) + span + buffer);
  const marks = rulerMarks(from, to);
  const nowX = now >= axis.start && now < axis.end ? col + timeToX(axis, now) : null;
  const canvasW = col + timeToX(axis, axis.end);
  const fmt = (ms: number) => formatTime(ms, locale);
  // A card that began before the visible time starts at the channel column (its text and focus ring whole). While a
  // touch scroll runs, cards keep their real start and their text follows the edge (CSS sticky) until it rests.
  const visStart = tv || settled ? Math.max(axis.start, xToTime(axis, win.x)) : axis.start;
  const u = metrics.unit;
  // The now pill hides the ruler label it would cover.
  const pillHalf = ruler * 0.95, labelW = ruler * 1.55;
  const moment = (() => { const v = viewAt(win.x); return nav.at >= v.start && nav.at < v.start + v.span ? nav.at : v.start; })();

  return (
    <div className={`guide-grid${tv ? ' guide-grid--tv' : ' guide-grid--touch'}`} style={{ ['--col' as string]: `${col}px`, ['--pitch' as string]: `${pitch}px`, ['--ruler' as string]: `${ruler}px` }}>
      <div className="guide-grid__scroll" ref={scroller} role="region" aria-label={t('live.guideRegion')} aria-describedby="guide-options-hint"
        onKeyDown={onKeyDown} onKeyUp={onKeyUp} onClick={onClick} onContextMenu={onContextMenu} onFocus={onFocus} onBlur={onBlur}>
        <div className="guide-grid__canvas" style={{ width: canvasW, height: ruler + count * pitch }}>
          <div className="guide-grid__ruler" aria-label={t('guide.timeline')} style={{ width: canvasW }}>
            <div className="guide-grid__corner">{dayLabel(moment)}</div>
            {marks.map((m) => (
              <span key={m.at} className={`guide-grid__mark${m.day ? ' is-day' : ''}${nowX !== null && col + timeToX(axis, m.at) - nowX < pillHalf && col + timeToX(axis, m.at) - nowX > -(pillHalf + labelW) ? ' is-hidden' : ''}`}
                style={{ left: col + timeToX(axis, m.at) }}>
                {m.day ? dayLabel(m.at) : fmt(m.at)}
              </span>
            ))}
            {nowX !== null && <span className="guide-grid__now-pill" style={{ left: nowX }}>{fmt(now)}</span>}
          </div>
          {channels.slice(rows.first, rows.last).map((c, k) => {
            const r = rows.first + k;
            const cells = cellsIn(cellsOf(c), from, to);
            const isNavRow = r === row;
            const fav = favourites.has(c.key);
            const lock = locked.has(c.key);
            const archiveDays = catchupInfo(c)?.days;
            return (
              <div key={c.key} className={`guide-row${isNavRow ? ' is-nav' : ''}`} role="group" aria-label={c.name} style={{ transform: `translateY(${ruler + r * pitch}px)`, height: pitch }}>
                <button type="button" className={`guide-chan${isNavRow && nav.zone === 'channel' && !inside ? ' is-selected' : ''}`} data-chan={r}
                  tabIndex={isNavRow && nav.zone === 'channel' ? 0 : -1} data-nav-primary={isNavRow && nav.zone === 'channel' ? '' : undefined}
                  aria-label={[t('live.watchChannel', { name: c.name }), c.number !== undefined ? t('guide.channelNumber', { number: c.number }) : '',
                    archiveDays ? t('live.archiveBadge', { days: archiveDays }) : '', lock ? t('guide.channelLocked') : ''].filter(Boolean).join(', ')}>
                  {c.number !== undefined && <span className="guide-chan__num">{c.number}</span>}
                  <ChannelLogo name={c.name} src={c.logo} size={metrics.logo} />
                  <span className="guide-chan__name">{c.name}</span>
                  {(fav || lock || !!archiveDays) && (
                    <span className="guide-chan__marks">
                      {fav && <Icon name="star" size={12} filled className="guide-chan__fav" />}
                      {!!archiveDays && <Icon name="rewind" size={12} className="guide-chan__archive" />}
                      {lock && <Icon name="lock" size={12} className="guide-chan__lock" />}
                    </span>
                  )}
                </button>
                {nowX !== null && <span className="guide-row__now" style={{ left: nowX }} aria-hidden="true" />}
                {cells.map((cell) => {
                  const from = cell.stop > visStart ? Math.max(cell.start, visStart) : Math.max(cell.start, axis.start);
                  const left = col + timeToX(axis, from) + gap;
                  const width = Math.max(2, timeToX(axis, Math.min(cell.stop, axis.end)) - timeToX(axis, from) - 2 * gap);
                  const when = cellTime(cell, now);
                  const selected = isNavRow && nav.zone === 'cell' && navCell === cell;
                  const p = cell.kind === 'programme' ? cell.programme : undefined;
                  const reminder = !!p && when === 'future' && reminderKeys.has(`${c.key}@${p.start}`);
                  const archive = !!p && when !== 'future' && catchupAvailability(c, p, now).status === 'available';
                  const size = width < 26 * u ? ' is-tiny' : width < 92 * u ? ' is-narrow' : '';
                  const label = p
                    ? [t(when === 'live' ? 'live.progLabelLive' : when === 'past' ? 'guide.cellPast' : 'live.progLabel', { title: p.title, start: fmt(p.start), end: fmt(p.stop), channel: c.name }),
                      reminder ? t('live.reminderOn') : '', archive && when === 'past' ? t('guide.inArchive') : ''].filter(Boolean).join(', ')
                    : t('guide.noInfoLabel', { channel: c.name });
                  return (
                    <button type="button" key={cellId(cell)} data-row={r} data-start={cell.start}
                      className={`guide-cell is-${when} is-${cell.kind}${size}${selected && !inside ? ' is-selected' : ''}`}
                      style={{ left, width }} tabIndex={selected ? 0 : -1} data-nav-primary={selected ? '' : undefined} aria-label={label}>
                      <span className="guide-cell__text">
                        {p ? (
                          <>
                            <span className="guide-cell__title">
                              {reminder && <Icon name="bell" size={12} className="guide-cell__icon" />}
                              {archive && when === 'past' && <Icon name="rewind" size={12} className="guide-cell__icon" />}
                              {p.title}
                            </span>
                            <span className="guide-cell__time">{fmt(p.start)} – {fmt(p.stop)}</span>
                          </>
                        ) : <span className="guide-cell__none">{t('guide.noInfo')}</span>}
                      </span>
                      {when === 'live' && p && <span className="guide-cell__progress" style={{ width: `${Math.round(((now - cell.start) / (cell.stop - cell.start)) * 1000) / 10}%` }} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <p id="guide-options-hint" className="nx-visually-hidden">{t('guide.optionsHint')}</p>
    </div>
  );
}
