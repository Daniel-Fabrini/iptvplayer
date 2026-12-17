import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Button, Sheet } from '@nexus/ui';
import { useT } from '../i18n';

/**
 * User order of the category rail / chips (Live, Cinema, Series). Pinned entries (All, Favourites,
 * Recent) are not part of it. Saved per mode and per source as a list of category ids; categories that
 * appear later (list refresh) keep their provider position after the saved ones, ids that vanished are
 * ignored, so the order survives refreshes.
 */
const KEY = 'nexus.categoryOrder.v1';
export const HOLD_MS = 500;

function readAll(): Record<string, string[]> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string[]>) : {};
  } catch { return {}; }
}
export function readCategoryOrder(scope: string): string[] {
  const v = readAll()[scope];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
function writeCategoryOrder(scope: string, order: string[]) {
  try {
    const all = readAll();
    if (order.length) all[scope] = order; else delete all[scope];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage unavailable: the order lasts for this session only */ }
}

/** Saved ids first (in saved order, if still present), then the rest in their original order. */
export function applyCategoryOrder<T extends string>(ids: readonly T[], saved: readonly string[]): T[] {
  if (!saved.length) return [...ids];
  const present = new Set<string>(ids);
  const seen = new Set<string>();
  const head: T[] = [];
  for (const id of saved) if (present.has(id) && !seen.has(id)) { seen.add(id); head.push(id as T); }
  return [...head, ...ids.filter((id) => !seen.has(id))];
}

export interface CategoryOrder<T extends string> {
  ordered: T[];
  /** Id lifted in "organise" mode (TV: Up/Down moves it), or null. */
  editing: T | null;
  setEditing: (id: T | null) => void;
  /** Id whose options sheet is open, or null. */
  menuFor: T | null;
  setMenuFor: (id: T | null) => void;
  move: (id: T, delta: number) => void;
  toTop: (id: T) => void;
  reset: () => void;
  custom: boolean;
}

export function useCategoryOrder<T extends string>(scope: string, ids: readonly T[]): CategoryOrder<T> {
  const [state, setState] = useState(() => ({ scope, saved: readCategoryOrder(scope) }));
  const saved = state.scope === scope ? state.saved : readCategoryOrder(scope);
  useEffect(() => { if (state.scope !== scope) setState({ scope, saved: readCategoryOrder(scope) }); }, [scope, state.scope]);
  const ordered = useMemo(() => applyCategoryOrder(ids, saved), [ids, saved]);
  const [editing, setEditing] = useState<T | null>(null);
  const [menuFor, setMenuFor] = useState<T | null>(null);
  const commit = useCallback((next: string[]) => { setState({ scope, saved: next }); writeCategoryOrder(scope, next); }, [scope]);
  const move = useCallback((id: T, delta: number) => {
    const list: string[] = [...ordered];
    const i = list.indexOf(id);
    const j = Math.max(0, Math.min(list.length - 1, i + delta));
    if (i < 0 || i === j) return;
    list.splice(i, 1); list.splice(j, 0, id);
    commit(list);
  }, [ordered, commit]);
  const toTop = useCallback((id: T) => move(id, -ordered.length), [move, ordered.length]);
  const reset = useCallback(() => commit([]), [commit]);
  // Leaving the screen's mode/source ends organising.
  useEffect(() => { setEditing(null); setMenuFor(null); }, [scope]);
  return { ordered, editing: editing && ordered.includes(editing) ? editing : null, setEditing, menuFor, setMenuFor, move, toTop, reset, custom: saved.length > 0 };
}

/** Props for one reorderable rail entry / chip. */
export interface ReorderHandlers {
  editing: boolean;
  /** Position in the list: a change re-focuses the lifted item (React may move its DOM node, dropping focus). */
  index: number;
  onLift: () => void;
  onMenu: () => void;
  onMove: (delta: number) => void;
  onDone: () => void;
}

/**
 * Remote / keyboard / touch behaviour of a reorderable category:
 *  - OK: short press selects (click); held for HOLD_MS lifts the item (organise mode).
 *  - Lifted: Up/Down move it, OK / Back / Escape put it down; holding OK, Menu or a long-press opens the options sheet.
 *  - Menu / ContextMenu key and touch long-press open the options sheet.
 */
export function useReorderKeys(r: ReorderHandlers | undefined) {
  const ref = useRef<HTMLButtonElement>(null);
  const held = useRef(false), fired = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const touch = useRef({ fired: false, x: 0, y: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = undefined; };
  const clearTouch = () => { if (touch.current.timer) clearTimeout(touch.current.timer); touch.current.timer = undefined; };
  useEffect(() => () => { clear(); clearTouch(); }, []);
  /** This element has focus, or lost it only to a DOM move (no new focus target). */
  const owns = useRef(false);
  const editing = !!r?.editing, index = r?.index ?? -1;
  useLayoutEffect(() => {
    const el = ref.current;
    // Only the copy that has focus (TV rail or phone chip) takes it back after its node was moved.
    if (!editing || !el || !owns.current) return;
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest' });
  }, [editing, index]);
  if (!r) return { ref, props: {} };
  const props = {
    'data-reordering': r.editing ? '' : undefined,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'ContextMenu' || e.key === 'Menu') { e.preventDefault(); e.stopPropagation(); clear(); r.onMenu(); return; }
      if (r.editing) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); r.onMove(e.key === 'ArrowUp' ? -1 : 1); return; }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); return; }
        if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.key === 'BrowserBack') { e.preventDefault(); e.stopPropagation(); r.onDone(); return; }
      }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (e.repeat || held.current) return;
      held.current = true; fired.current = false; clear();
      timer.current = setTimeout(() => { fired.current = true; timer.current = undefined; if (r.editing) r.onMenu(); else r.onLift(); }, HOLD_MS);
    },
    onKeyUp: (e: KeyboardEvent<HTMLElement>) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || !held.current) return;
      e.preventDefault();
      held.current = false; clear();
      if (!fired.current) { if (r.editing) r.onDone(); else (e.currentTarget as HTMLElement).click(); }
      fired.current = false;
    },
    onFocus: () => { owns.current = true; },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      held.current = false; clear();
      if (e.relatedTarget) owns.current = false;
      // Focus moved elsewhere by the user (not a DOM move of this node): put the item down.
      if (r.editing && e.relatedTarget) r.onDone();
    },
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      const t = touch.current; t.fired = false; t.x = e.clientX; t.y = e.clientY; clearTouch();
      t.timer = setTimeout(() => { t.timer = undefined; if (!t.fired) { t.fired = true; r.onMenu(); } }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => { const t = touch.current; if (Math.abs(e.clientX - t.x) > 10 || Math.abs(e.clientY - t.y) > 10) clearTouch(); },
    onPointerUp: clearTouch, onPointerCancel: clearTouch, onPointerLeave: clearTouch,
    onContextMenu: (e: MouseEvent) => { e.preventDefault(); clearTouch(); if (!touch.current.fired) { touch.current.fired = true; r.onMenu(); } },
    onClickCapture: (e: MouseEvent) => { if (touch.current.fired) { e.preventDefault(); e.stopPropagation(); touch.current.fired = false; } },
  };
  return { ref, props };
}

export function GripIcon() {
  return (
    <svg className="nx-rail-item__grip" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      {[3, 7, 11].flatMap((y) => [4, 10].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" fill="currentColor" />))}
    </svg>
  );
}

/** Builds the per-item reorder handlers for `id` from a CategoryOrder. */
export function reorderFor<T extends string>(o: CategoryOrder<T>, id: T, index: number): ReorderHandlers {
  return {
    editing: o.editing === id, index,
    onLift: () => o.setEditing(id),
    onMenu: () => o.setMenuFor(id),
    onMove: (d) => o.move(id, d),
    onDone: () => o.setEditing(null),
  };
}

/** A chip (phone) that can be reordered by long-press → options sheet. */
export function ReorderChip({ selected, onClick, reorder, children }: { selected: boolean; onClick: () => void; reorder: ReorderHandlers; children: ReactNode }) {
  const { ref, props } = useReorderKeys(reorder);
  return (
    <button ref={ref} type="button" className={`nx-chip${selected ? ' is-selected' : ''}${reorder.editing ? ' is-reordering' : ''}`} aria-pressed={selected} onClick={onClick} {...props}>
      {reorder.editing && <GripIcon />}{children}
    </button>
  );
}

/** Phones / tablets: lifting needs arrow keys, so the sheet's move actions are the way there. */
const touchOnly = () => typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;

/** Options for one category: organise (lift), move to top / up / down, restore the original order. */
export function CategoryOrderSheet<T extends string>({ order, label }: { order: CategoryOrder<T>; label: (id: T) => string }) {
  const t = useT();
  const id = order.menuFor;
  const i = id ? order.ordered.indexOf(id) : -1;
  const close = () => order.setMenuFor(null);
  const run = (fn: () => void) => () => { fn(); close(); };
  return (
    <Sheet open={!!id} title={t('catOrder.title')} closeLabel={t('common.close')} onClose={close}>
      {id && (
        <div className="live-row-actions category-order-actions">
          <p className="category-order-actions__name">{label(id)}</p>
          <Button variant="secondary" data-autofocus={i > 0 ? '' : undefined} disabled={i <= 0} onClick={run(() => order.toTop(id))}>{t('catOrder.toTop')}</Button>
          <Button variant="secondary" disabled={i <= 0} onClick={run(() => order.move(id, -1))}>{t('catOrder.up')}</Button>
          <Button variant="secondary" disabled={i < 0 || i >= order.ordered.length - 1} onClick={run(() => order.move(id, 1))}>{t('catOrder.down')}</Button>
          {!touchOnly() && <Button variant="secondary" onClick={run(() => order.setEditing(id))}>{t('catOrder.organize')}</Button>}
          <Button variant="secondary" icon="refresh" disabled={!order.custom} onClick={run(order.reset)}>{t('catOrder.reset')}</Button>
        </div>
      )}
    </Sheet>
  );
}
