import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { catchupInfo, type Channel, type EpgIndex, type Programme } from '@nexus/core';
import { ChannelLogo, IconButton } from '@nexus/ui';
import { formatTime, formatWeekday, useLocale, useT } from '../../i18n';
import { GUIDE_WINDOW_MS, guideTicks, layoutGuideRow } from '../guideLayout';
import './guide-grid.css';

const ROW = 72;
const OVERSCAN = 6;
const STEP_MS = 2 * 3600_000;
const HALF_HOUR = 30 * 60_000;

export interface GuideGridProps {
  channels: readonly Channel[];
  epg: EpgIndex;
  now: number;
  /** Earliest time the viewer may scroll back to (e.g. the oldest catch-up day). Defaults to 2 h ago. */
  earliest?: number;
  onPlay: (c: Channel) => void;
  onProgramme: (p: Programme, c: Channel) => void;
}

/** Start of the half hour containing `t`: the ruler's marks then fall on round times. */
const floorHalfHour = (t: number) => t - (t % HALF_HOUR);

/**
 * Multi-channel TV guide: channels down, time across.
 * - Virtualised vertically: only rows near the viewport are in the DOM (lists of 20 000+ channels).
 * - Time window of 6 h, moved by Earlier / Now / Later; blocks proportional to duration; overlaps
 *   pushed after the previous block (layoutGuideRow); a "now" line.
 * - D-pad: ←/→ move between programmes of a row (and page the window at its edges), ↑/↓ move to
 *   the programme on air at the same time in the row above/below; OK opens it.
 * - Channels without listings say so in one muted line instead of showing empty blocks.
 */
export function GuideGrid({ channels, epg, now, earliest = now - 2 * 3600_000, onPlay, onProgramme }: GuideGridProps) {
  const t = useT();
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(() => floorHalfHour(now));
  const to = from + GUIDE_WINDOW_MS;
  const [win, setWin] = useState({ start: 0, end: 30 });
  // Pending keyboard focus: a row index and a moment in time (focus the programme on air then).
  const [pending, setPending] = useState<{ row: number; at: number } | null>(null);

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const head = 40;
    const vh = el.clientHeight;
    const first = Math.max(0, Math.floor((el.scrollTop - head) / ROW) - OVERSCAN);
    const count = vh > 0 ? Math.ceil(vh / ROW) + OVERSCAN * 2 : 30;
    setWin((w) => (w.start === first && w.end === first + count ? w : { start: first, end: first + count }));
  }, []);
  useLayoutEffect(() => {
    update();
    const el = scroller.current;
    el?.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => { el?.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
  }, [update]);

  const end = Math.min(channels.length, win.end);
  const start = Math.min(win.start, end);
  const rows = useMemo(() => channels.slice(start, end).map((c, i) => ({
    channel: c, index: start + i, blocks: c.epgId ? layoutGuideRow(epg.range(c.epgId, from, to), from, to) : [],
  })), [channels, start, end, epg, from, to]);

  const ticks = guideTicks(from, to).map((x, i) => (i === 0 ? { ...x, now: false } : x));
  const nowLeft = now >= from && now < to ? ((now - from) / (to - from)) * 100 : null;

  const shift = (delta: number) => setFrom((f) => Math.max(floorHalfHour(earliest), f + delta));

  // Apply pending keyboard focus once the target row is rendered.
  useEffect(() => {
    if (!pending) return;
    const el = scroller.current;
    const row = el?.querySelector<HTMLElement>(`[data-row="${pending.row}"]`);
    if (!el || !row) return;
    const progs = [...row.querySelectorAll<HTMLElement>('.epg__prog')];
    const target = progs.find((p) => Number(p.dataset.start) <= pending.at && Number(p.dataset.stop) > pending.at)
      ?? progs.reduce<HTMLElement | undefined>((best, p) => (!best || Math.abs(Number(p.dataset.start) - pending.at) < Math.abs(Number(best.dataset.start) - pending.at) ? p : best), undefined)
      ?? row.querySelector<HTMLElement>('.epg__channel');
    target?.focus({ preventScroll: true });
    if (target) reveal(el, target);
    setPending(null);
  }, [pending, rows]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = scroller.current;
    const active = document.activeElement as HTMLElement | null;
    if (!el || !active || !el.contains(active)) return;
    const rowEl = active.closest<HTMLElement>('[data-row]');
    if (!rowEl) return;
    const row = Number(rowEl.dataset.row);
    const isProg = active.classList.contains('epg__prog');
    const at = isProg ? Math.max(Number(active.dataset.start), from) : Math.max(now, from);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = row + (e.key === 'ArrowDown' ? 1 : -1);
      if (next < 0 || next >= channels.length) return;
      e.preventDefault();
      const top = next * ROW; // row top in scroll coordinates, below the 40 px sticky ruler
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top + ROW + 40 > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW + 40 - el.clientHeight;
      setPending({ row: next, at });
      return;
    }
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const progs = [...rowEl.querySelectorAll<HTMLElement>('.epg__prog')];
    const i = isProg ? progs.indexOf(active) : -1;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (i + 1 < progs.length) { progs[i + 1]!.focus({ preventScroll: true }); reveal(el, progs[i + 1]!); return; }
      shift(STEP_MS); setPending({ row, at: to });
    } else {
      if (!isProg) return; // channel column: let spatial navigation leave the grid
      e.preventDefault();
      if (i > 0) { progs[i - 1]!.focus({ preventScroll: true }); reveal(el, progs[i - 1]!); return; }
      if (from > floorHalfHour(earliest)) { shift(-STEP_MS); setPending({ row, at: from - 1 }); }
      else rowEl.querySelector<HTMLElement>('.epg__channel')?.focus();
    }
  };

  return (
    <div className="epg">
      <div className="epg__toolbar">
        <IconButton icon="back" label={t('live.guideEarlier')} disabled={from <= floorHalfHour(earliest)} onClick={() => shift(-STEP_MS)} />
        <button type="button" className={`epg__now${from === floorHalfHour(now) ? ' is-active' : ''}`} onClick={() => setFrom(floorHalfHour(now))}>{t('live.guideNow')}</button>
        <IconButton icon="chevronRight" label={t('live.guideLater')} onClick={() => shift(STEP_MS)} />
        <span className="epg__day" aria-live="polite">{formatWeekday(from, locale)} · {formatTime(from, locale)}–{formatTime(to, locale)}</span>
      </div>
      <div className="epg__scroll" ref={scroller} role="grid" aria-label={t('live.guideRegion')} aria-rowcount={channels.length} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="epg__grid" style={{ height: 40 + channels.length * ROW }}>
          <div className="epg__head" role="row">
            <div className="epg__corner" role="columnheader">{t('live.guideChannel')}</div>
            <div className="epg__ruler" role="columnheader">
              {ticks.map((x) => <span key={x.at} style={{ left: `${x.left}%` }}>{formatTime(x.at, locale)}</span>)}
              {nowLeft !== null && <span className="epg__nowline-label" style={{ left: `${nowLeft}%` }}>{t('live.guideNowAt', { time: formatTime(now, locale) })}</span>}
            </div>
          </div>
          {rows.map(({ channel, index, blocks }) => (
            <div className="epg__row" role="row" aria-rowindex={index + 2} key={channel.key} data-row={index} style={{ transform: `translateY(${index * ROW}px)` }}>
              <button type="button" className="epg__channel" onClick={() => onPlay(channel)} aria-label={t('live.watchChannel', { name: channel.name })}>
                <ChannelLogo name={channel.name} src={channel.logo} size={32} />
                <span className="epg__channel-text"><small>{channel.number ?? ''}{catchupInfo(channel) && <span className="epg__archive">{t('live.archiveBadge', { days: catchupInfo(channel)!.days })}</span>}</small><strong>{channel.name}</strong></span>
              </button>
              <div className="epg__track" role="gridcell">
                {nowLeft !== null && <span className="epg__nowline" style={{ left: `${nowLeft}%` }} aria-hidden="true" />}
                {blocks.length === 0 ? <span className="epg__none">{t('live.guideNoListings')}</span> : blocks.map(({ programme: p, left, width, clippedStart }) => {
                  const live = p.start <= now && p.stop > now;
                  const past = p.stop <= now;
                  const narrow = width < 2.5;
                  return (
                    <button type="button" key={`${p.start}-${p.title}`} data-start={p.start} data-stop={p.stop}
                      className={`epg__prog${live ? ' is-live' : ''}${past ? ' is-past' : ''}${narrow ? ' is-narrow' : ''}`} style={{ left: `${left}%`, width: `${width}%` }}
                      aria-label={t(live ? 'live.progLabelLive' : 'live.progLabel', { title: p.title, start: formatTime(p.start, locale), end: formatTime(p.stop, locale), channel: channel.name })}
                      onClick={() => (live ? onPlay(channel) : onProgramme(p, channel))}
                      onContextMenu={(e) => { e.preventDefault(); onProgramme(p, channel); }}>
                      <strong>{p.title}</strong>
                      <span>{clippedStart ? t('live.startedAt', { time: formatTime(p.start, locale) }) : `${formatTime(p.start, locale)} – ${formatTime(p.stop, locale)}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps a focused programme visible: below the sticky ruler and right of the sticky channel column. A long
 * programme that starts in the right half and runs past the edge is brought in from its start too (only a
 * sliver of it, and of its focus ring, was on screen).
 */
function reveal(scroller: HTMLElement, el: HTMLElement) {
  const box = scroller.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const col = scroller.querySelector<HTMLElement>('.epg__corner')?.getBoundingClientRect().width ?? 0;
  const head = scroller.querySelector<HTMLElement>('.epg__head')?.getBoundingClientRect().height ?? 0;
  const pastHalf = r.right > box.right && r.left > box.left + col + (box.right - box.left - col) / 2;
  if (r.left < box.left + col) scroller.scrollLeft -= box.left + col - r.left + 8;
  else if (r.left > box.right - 120 || pastHalf) scroller.scrollLeft += r.left - (box.left + col) - 8;
  if (r.top < box.top + head) scroller.scrollTop -= box.top + head - r.top;
  else if (r.bottom > box.bottom) scroller.scrollTop += r.bottom - box.bottom;
}
