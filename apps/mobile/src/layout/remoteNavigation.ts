/**
 * D-pad / remote-control support on top of the engine's spatial navigation (Android WebView enables
 * it on devices without a touchscreen, i.e. Android TV). It fills three gaps found in testing:
 *  1. Nothing focused yet: the first arrow press lands on the first visible control of the screen,
 *     not on the tab bar.
 *  2. Tab bar → Up: spatial navigation does not enter a scrolled list from outside it; focus returns
 *     to the last focused control of the screen (or the lowest visible one).
 *  3. Inside a channel list or a poster grid, arrows move item by item (row by row, column by column)
 *     and keep the item clear of the sticky header. Otherwise items under the header are skipped,
 *     and on a 960×540 TV screen no poster fits fully below the Cinema header at all.
 *  4. TV top navigation → Down: like the tab bar, focus goes into the screen (it is outside `main`).
 *  5. Text fields never trap the remote: Up / Down always leave the field, and Left / Right leave it
 *     once the caret is at the start / end, to the nearest control in that direction (inside an open
 *     dialog, only its controls). Typing itself (OK opens the keyboard, Enter / Next from the keyboard)
 *     is left to the system.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function visibleFocusables(main: HTMLElement): HTMLElement[] {
  const box = main.getBoundingClientRect();
  return [...main.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > box.top && r.top < box.bottom;
  });
}

/** Android shell or a device with no pointer (TV): arrows are for focus, not page scrolling. */
const remoteLikely = () => !!window.NexusAndroid || (typeof matchMedia === 'function' && matchMedia('(pointer: none)').matches);

export function installRemoteNavigation(main: HTMLElement, tabbarSelector = '.nx-tabbar', topbarSelector = '.nx-tv-topbar'): () => void {
  let last: HTMLElement | null = null;

  const onFocusIn = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    if (!main.contains(el)) return;
    last = el;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!ARROWS.has(e.key) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement as HTMLElement | null;
    const nothing = !active || active === document.body || active === document.documentElement;
    const inTabbar = !!active?.closest(tabbarSelector);
    let target: HTMLElement | undefined;
    const moved = active ? moveInCollection(main, active, e.key) : false;
    if (moved) { e.preventDefault(); return; }
    if (nothing && remoteLikely()) {
      target = visibleFocusables(main)[0];
    } else if (active?.closest(topbarSelector) && e.key === 'ArrowDown') {
      const visible = visibleFocusables(main);
      target = last && visible.includes(last) ? last : visible[0];
    } else if (active && leavesTextField(active, e.key)) {
      target = nearestInDirection(active, e.key);
    } else if (inTabbar && e.key === (isRail(active!.closest<HTMLElement>(tabbarSelector)!) ? 'ArrowRight' : 'ArrowUp')) {
      target = last && last.isConnected && main.contains(last) ? last : visibleFocusables(main).at(-1);
    }
    if (!target) return;
    e.preventDefault();
    target.focus({ preventScroll: false });
  };

  main.addEventListener('focusin', onFocusIn);
  document.addEventListener('keydown', onKeyDown);
  return () => {
    main.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('keydown', onKeyDown);
  };
}

/** True when the tab bar is laid out as a vertical rail (large screens): the content is to its right. */
function isRail(tabbar: HTMLElement): boolean {
  return getComputedStyle(tabbar).gridAutoFlow.startsWith('row');
}

/** Collections navigated item by item: the virtualised channel list and the poster grid. */
const COLLECTIONS = '.vlist, .poster-grid, .md-list';

function moveInCollection(main: HTMLElement, active: HTMLElement, key: string): boolean {
  const collection = active.closest<HTMLElement>(COLLECTIONS);
  if (!collection || !main.contains(collection)) return false;
  const items = [...collection.children] as HTMLElement[];
  const index = items.findIndex((it) => it.contains(active));
  if (index < 0) return false;
  // Columns = items sharing the first item's row (1 for the channel list).
  const top0 = items[0]!.getBoundingClientRect().top;
  const cols = Math.max(1, items.filter((it) => Math.abs(it.getBoundingClientRect().top - top0) < 2).length);
  let next = -1;
  if (key === 'ArrowUp') next = index - cols;
  else if (key === 'ArrowDown') next = index + cols;
  else if (cols > 1 && key === 'ArrowLeft' && index % cols > 0) next = index - 1;
  else if (cols > 1 && key === 'ArrowRight' && index % cols < cols - 1) next = index + 1;
  else return false; // e.g. Right on a channel row → its favourite button, handled by spatial navigation
  if (next < 0) return false; // above the first row: leave the collection (spatial navigation)
  if (next >= items.length) {
    if (key !== 'ArrowDown' || Math.floor(index / cols) === Math.floor((items.length - 1) / cols)) return false;
    next = items.length - 1; // partial last row
  }
  const item = items[next]!;
  const same = [...active.classList].map((c) => `.${CSS.escape(c)}`).join('');
  const target = (same && (item.matches(same) ? item : item.querySelector<HTMLElement>(same))) || (item.matches(FOCUSABLE) ? item : item.querySelector<HTMLElement>(FOCUSABLE));
  if (!target) return false;
  target.focus({ preventScroll: true });
  revealRow(main, item);
  return true;
}

/** Scrolls `main` so `row` is visible below the screen's sticky header (top-aligned when it is taller than the space). */
export function revealRow(main: HTMLElement, row: HTMLElement): void {
  const box = main.getBoundingClientRect();
  const header = main.querySelector<HTMLElement>('.sticky-top');
  const top = Math.max(box.top, header ? header.getBoundingClientRect().bottom : box.top);
  const r = row.getBoundingClientRect();
  if (r.top < top || r.height > box.bottom - top) main.scrollTop -= top - r.top;
  else if (r.bottom > box.bottom) main.scrollTop += r.bottom - box.bottom;
}

const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);

/** Up/Down always leave a one-line text field; Left/Right only with the caret at that end. */
function leavesTextField(el: HTMLElement, key: string): boolean {
  if (!(el instanceof HTMLInputElement) || !TEXT_TYPES.has(el.type)) return false;
  if (key === 'ArrowUp' || key === 'ArrowDown') return true;
  let start: number | null = null;
  let end: number | null = null;
  try { start = el.selectionStart; end = el.selectionEnd; } catch { /* types without a caret API */ }
  if (start === null || end === null) return true;
  return key === 'ArrowLeft' ? start === 0 && end === 0 : start === el.value.length && end === el.value.length;
}

/** The closest visible control in the arrow's direction (gap along the axis + twice the sideways offset). */
function nearestInDirection(from: HTMLElement, key: string): HTMLElement | undefined {
  const scope: ParentNode = from.closest('[role="dialog"], [aria-modal="true"]') ?? document;
  const a = from.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const el of scope.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el === from || from.contains(el) || el.contains(from)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const xGap = Math.max(0, r.left - a.right, a.left - r.right);
    const yGap = Math.max(0, r.top - a.bottom, a.top - r.bottom);
    let score: number;
    if (key === 'ArrowDown' && r.top >= a.bottom - 1) score = r.top - a.bottom + 2 * xGap;
    else if (key === 'ArrowUp' && r.bottom <= a.top + 1) score = a.top - r.bottom + 2 * xGap;
    else if (key === 'ArrowRight' && r.left >= a.right - 1 && yGap === 0) score = r.left - a.right;
    else if (key === 'ArrowLeft' && r.right <= a.left + 1 && yGap === 0) score = a.left - r.right;
    else continue;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}
