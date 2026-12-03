import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Windowed list for long channel lists (real playlists have 5k–50k entries).
 * Fixed row height; renders only rows near the viewport of the nearest scrolling ancestor.
 */
export function VirtualList<T>({ items, rowHeight, render, overscan = 8, label, getKey }: {
  items: readonly T[];
  rowHeight: number;
  render: (item: T, index: number) => ReactNode;
  getKey: (item: T) => string;
  overscan?: number;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState({ start: 0, end: 40 });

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
  }, [rowHeight, overscan, items.length]);

  // Scrolled far past a shortened list (filter changed): pull the window back.
  useEffect(() => { if (win.start > items.length) setWin({ start: 0, end: 40 }); }, [items.length, win.start]);

  const end = Math.min(items.length, win.end);
  const start = Math.min(win.start, end);
  return (
    <div ref={ref} role="list" aria-label={label} aria-rowcount={items.length} className="vlist" style={{ height: items.length * rowHeight }}>
      {items.slice(start, end).map((item, i) => (
        <div role="listitem" key={getKey(item)} className="vlist__row" style={{ transform: `translateY(${(start + i) * rowHeight}px)`, height: rowHeight }}>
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
