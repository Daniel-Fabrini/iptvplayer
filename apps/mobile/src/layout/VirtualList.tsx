import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Windowed list for long channel lists (real playlists have 5k–50k entries).
 * Uniform rows: `rowHeight` is an estimate, replaced by the measured height of the first row so
 * the design's spacing is never clipped. Renders only rows near the viewport of the nearest scroller.
 */
export function VirtualList<T>({ items, rowHeight: estimate, render, overscan = 8, label, getKey, scrollKey }: {
  items: readonly T[];
  rowHeight: number;
  render: (item: T, index: number) => ReactNode;
  getKey: (item: T) => string;
  overscan?: number;
  label: string;
  /** Changes when the list moves to another scroller (e.g. the phone Live TV list with a preview): found again. */
  scrollKey?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState({ start: 0, end: 40 });
  const [measured, setMeasured] = useState<number>();
  const rowHeight = measured ?? estimate;

  // Measure the natural row height (fonts, EPG lines) ONCE, as the tallest of the first rendered rows.
  // Rows differ (with / without now-next and progress), and re-measuring whichever row happened to be
  // first on every render made the height flip while scrolling: every row moved and the focus
  // highlight jumped up and down. Rows are then laid out at that fixed height (content clipped).
  useLayoutEffect(() => {
    if (measured !== undefined) return;
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>('.vlist__row > *') ?? [])];
    const h = Math.max(0, ...rows.map((r) => Math.ceil(r.scrollHeight + r.offsetHeight - r.clientHeight))); // + borders
    if (h > 0) setMeasured(Math.max(h, estimate));
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = scrollParent(el);
    const update = () => {
      const viewport = scroller ? scroller.clientHeight : window.innerHeight;
      const top = scroller ? scroller.getBoundingClientRect().top : 0;
      const offset = top - el.getBoundingClientRect().top; // how far the list has scrolled past the viewport top
      const first = Math.max(0, Math.floor(offset / rowHeight) - overscan);
      // Unknown viewport (tests, hidden tab): render a sensible first window.
      const count = viewport > 0 ? Math.ceil(viewport / rowHeight) + overscan * 2 : 40;
      setWin((w) => (w.start === first && w.end === first + count ? w : { start: first, end: first + count }));
    };
    update();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => { target.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
  }, [rowHeight, overscan, items.length, scrollKey]);

  // Scrolled far past a shortened list (filter changed): pull the window back.
  useEffect(() => { if (win.start > items.length) setWin({ start: 0, end: 40 }); }, [items.length, win.start]);

  const end = Math.min(items.length, win.end);
  const start = Math.min(win.start, end);
  return (
    <div ref={ref} role="list" data-nav-zone="grid" aria-label={label} className="vlist" style={{ height: items.length * rowHeight }}>
      {items.slice(start, end).map((item, i) => (
        <div role="listitem" aria-setsize={items.length} aria-posinset={start + i + 1} key={getKey(item)} className="vlist__row" style={{ transform: `translateY(${(start + i) * rowHeight}px)`, height: rowHeight }}>
          {render(item, start + i)}
        </div>
      ))}
    </div>
  );
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}
