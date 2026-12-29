/**
 * Remote-control (D-pad) navigation: ONE document-level arrow-key controller for the whole shell.
 * See docs/tv-navigation.md for the full design.
 *
 * Why: Android WebView's built-in spatial navigation scrolls the page like a web page when no control
 * is close enough in the arrow's direction (sections without controls, e.g. an empty "Favourite
 * channels" row), and it happily jumps from content into the top navigation on Left/Right. Once the
 * remote is in use we therefore take every arrow press (preventDefault, so the WebView never scrolls
 * or moves focus on its own) and pick the target ourselves:
 *
 *  - Zones (`data-nav-zone`, or the built-in class equivalents):
 *      topbar  (.nx-tv-topbar)        the app header: Left/Right move across every control (tabs, search,
 *                                     Settings, profile); Down enters the screen; Up does nothing.
 *      tabbar  (.nx-tabbar)           phone/tablet bottom bar or side rail (legacy behaviour kept).
 *      rail    (.nx-rail)             Left/Right stay inside the rail (stop at its ends); Up/Down leave it.
 *      grid    (.poster-grid, .vlist) item by item, keeping the column; Up above row 1 leaves it.
 *      sidebar ([data-nav-zone="sidebar"]) filters beside a collection: Up/Down walk them, Right enters it.
 *      aside   ([data-nav-zone="aside"]) a panel of actions beside a collection (Live TV preview): Right from
 *              a row enters it (entry / primary control), Left / Right at its edge return to the row the
 *              viewer left, Up / Down move inside it and then leave it vertically (never into the list).
 *      dialog  (dialog[open], [role=dialog], [aria-modal]) focus is trapped inside.
 *      main    everything else: nearest control in the arrow's direction. Left/Right never leave the
 *              screen for the top navigation; Up from the first row goes to the top navigation.
 *  - Local handlers claim a key by calling `preventDefault()` in their own keydown handler (React
 *    handlers run before this document listener). This is the only escape hatch: e.g. the TV guide grid.
 *    Back works the same way for a part of a screen marked `data-nav-back`: see `remoteBack` (the search's results).
 *  - Text fields are never trapped: Up/Down leave them, Left/Right only with the caret at that end.
 *    Range inputs keep Left/Right (they change the value); a select keeps arrows only without a remote.
 *  - Focus moves with `preventScroll`, then the element is revealed only if it is not fully visible
 *    (nearest edge, instant, below the sticky header, with a small margin); rails scroll sideways; a panel
 *    that scrolls on its own inside the screen (the TV channel list) scrolls itself, keeping half a row
 *    of what follows in view. A screen that opts in with `data-nav-snap` (the Movies / Series details pages)
 *    is never cut in half under the app header: the top edge stops between its blocks (see `clearTop`).
 *  - Active only when a remote is likely (Android shell or `pointer: none`) or once focus is already on
 *    a control of the shell (keyboard user). A phone's touch scrolling is never affected.
 */

// `:disabled`, not `[disabled]`: controls inside a disabled <fieldset> (e.g. Player settings in a browser)
// cannot take focus either; as candidates they swallowed Down and the remote seemed stuck.
const FOCUSABLE = 'a[href], details > summary, button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const DIALOG = 'dialog[open], [role="dialog"], [aria-modal="true"]';
const RAIL = '[data-nav-zone="rail"], .nx-rail';
/** Collections navigated item by item: the virtualised channel list and the poster grid. */
const COLLECTIONS = '[data-nav-zone="grid"], .vlist, .poster-grid';
/** A vertical list of filters beside a collection (Cinema / Series genres, Live TV categories). */
const SIDEBAR = '[data-nav-zone="sidebar"]';
/** A panel of actions beside a collection (Live TV preview hero): entered from a row, left back to that row. */
const ASIDE = '[data-nav-zone="aside"]';
/** A collection entered from outside (Up / Down from a toolbar) lands on the item the viewer left, when it is in view. */
const REMEMBER = '[data-nav-remember]';
/** Secondary controls of a rail item (e.g. "remove from Continue watching"): never the landing point of a vertical move. */
const SECONDARY = '[data-nav-secondary]';
/** A block revealed as a whole when one of its controls gets focus (Home: section title + rail). */
const SECTION = '[data-nav-section]';
const TOPBAR = '[data-nav-zone="topbar"], .nx-tv-topbar';
const MARGIN = 16;
/** A passive block made one focus stop so the remote can reach it (cast row): Left/Right scroll it. */
const SCROLL_STOP = '[data-nav-scroll-stop]';
/**
 * A block entered through one control (`data-nav-entry`, its entry control `data-nav-entry-target`): moving
 * into it from outside lands there, whatever control is geometrically nearest. Home's hero: Up from the
 * first rail lands on Play (not on an indicator); its indicator row (nested) is entered on the current one.
 */
const ENTRY = '[data-nav-entry]';
/**
 * A page whose blocks the top edge of the screen must never cut in half (the details pages): its children are the
 * blocks; a child that is itself `data-nav-snap` stands for its own children (the episode rows). See `clearTop`.
 */
const SNAP = '[data-nav-snap]';

/** Vertically scrollable ancestors of `from`, up to and including `scope`. */
function scrollablesIn(from: HTMLElement, scope: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let el: HTMLElement | null = from; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll' || el === scope) out.push(el);
    }
    if (el === scope) break;
  }
  return out;
}

/** Scrolls the panel holding `from` by ~70% of its height when more content lies that way. */
function scrollPanel(from: HTMLElement, scope: HTMLElement, dir: 1 | -1): boolean {
  for (const el of scrollablesIn(from, scope)) {
    const max = el.scrollHeight - el.clientHeight;
    if (dir > 0 ? el.scrollTop >= max - 1 : el.scrollTop <= 0) continue;
    el.scrollTop = Math.max(0, Math.min(max, el.scrollTop + dir * Math.round(el.clientHeight * 0.7)));
    return true;
  }
  return false;
}

type Key = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

function sized(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function focusables(scope: ParentNode): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => sized(el) && !el.closest('[inert], [hidden], [aria-hidden="true"]') && !inClosedDetails(el));
}

/**
 * Controls inside a closed `<details>` (e.g. "Guia de TV e país (opcional)") still report a layout box in
 * Chromium (content-visibility: hidden) but cannot take focus: as candidates they swallowed Down and the
 * controls below them (the form's submit button) became unreachable. Only the summary of a closed details counts.
 */
function inClosedDetails(el: HTMLElement): boolean {
  for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) {
    if (!d.open && !(el.tagName === 'SUMMARY' && el.parentElement === d)) return true;
  }
  return false;
}

function visibleFocusables(main: HTMLElement): HTMLElement[] {
  const box = main.getBoundingClientRect();
  return focusables(main).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > box.top && r.top < box.bottom;
  });
}

/** Android shell or a device with no pointer (TV): arrows are for focus, not page scrolling. */
/**
 * A remote (TV) is likely: the Android shell, or `pointer: none` — but never on a touch screen. The shell's bridge is in
 * the phone app too, and some Android WebViews report `pointer: none` on phones (same rule as Live TV's compact rows):
 * treating a phone as a TV gave it the TV search keyboard, auto-focus on every screen and a hero that never turned
 * (device test).
 */
export const remoteLikely = () => {
  if (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0) return false;
  return !!window.NexusAndroid || (typeof matchMedia === 'function' && matchMedia('(pointer: none)').matches);
};

/** The top-most open dialog / sheet, if any: navigation is trapped inside it. */
function openDialog(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(DIALOG)].filter((d) => !(d instanceof HTMLDialogElement) || d.open);
  return all.at(-1) ?? null;
}

export interface RemoteNavigationOptions { tabbar?: string; topbar?: string }

let currentMain: HTMLElement | null = null;
/** The control focused by `remoteRouteChanged` itself, so a late-rendered primary control can still take over. */
let autoFocused: HTMLElement | null = null;
/** Last focused item per rail: coming back to a rail lands where the viewer left it. */
const railMemory = new WeakMap<HTMLElement, HTMLElement>();
/** Last focused item per collection (grid / list): Right from its sidebar returns there. */
const collectionMemory = new WeakMap<HTMLElement, HTMLElement>();
let lastInMain: HTMLElement | null = null;
const savedByRoute = new Map<string, number>();
let visit: { route: string; index: number | undefined } = { route: '', index: undefined };

/**
 * Called by the shell after every route change (after render). Saves nothing itself: the position of
 * the last focused control is saved per route in `focusin`. With a remote, focus lands on the restored
 * control (Back) or the screen's primary control (`data-nav-primary`, else the first visible control),
 * unless the viewer is in the top navigation (they move with Left/Right and enter with Down).
 */
export function remoteRouteChanged(route: string, restore: boolean): void {
  const main = currentMain;
  if (!main || !remoteLikely()) return;
  // Snapshot what to restore on the first call for this route (later retries must not see positions saved meanwhile).
  if (visit.route !== route) visit = { route, index: restore ? savedByRoute.get(route) : undefined };
  restore = visit.index !== undefined; // the first load is a POP too, with nothing to restore
  const active = document.activeElement as HTMLElement | null;
  const inMain = !!active && active !== document.body && main.contains(active);
  const inTopbar = !!active?.closest('[data-nav-zone="topbar"], .nx-tv-topbar');
  if (inTopbar || openDialog()) return;
  if (inMain) {
    // Only a control we focused ourselves may be replaced, by the screen's primary control once it renders.
    const p = main.querySelector<HTMLElement>('[data-nav-primary]');
    if (restore || active !== autoFocused || !p || p === active || !sized(p)) return;
    autoFocused = p; p.focus({ preventScroll: true }); reveal(main, p);
    return;
  }
  const target = (restore && byIndex(main, visit.index)) || primary(main);
  if (target) { autoFocused = target; target.focus({ preventScroll: true }); reveal(main, target); }
}

function routeKey(): string { return location.hash || location.pathname; }

function byIndex(main: HTMLElement, i: number | undefined): HTMLElement | undefined {
  return i === undefined ? undefined : focusables(main)[i];
}

function primary(main: HTMLElement): HTMLElement | undefined {
  const p = main.querySelector<HTMLElement>('[data-nav-primary]');
  return p && sized(p) && p.matches(FOCUSABLE) ? p : visibleFocusables(main)[0];
}

export function installRemoteNavigation(main: HTMLElement, tabbarSelector = '.nx-tabbar', topbarSelector = TOPBAR): () => void {
  currentMain = main;
  lastInMain = null;
  savedByRoute.clear();
  let opener: HTMLElement | null = null;

  const onFocusIn = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    lockTextField(el);
    if (!el.closest(DIALOG)) opener = el;
    if (!main.contains(el)) return;
    lastInMain = el;
    const rail = el.closest<HTMLElement>(RAIL);
    if (rail) railMemory.set(rail, primaryOf(rail, el));
    const collection = el.closest<HTMLElement>(COLLECTIONS);
    if (collection) collectionMemory.set(collection, el);
    const i = focusables(main).indexOf(el);
    if (i >= 0) savedByRoute.set(routeKey(), i);
  };

  // A text field left while it was locked by us gets its own read-only state back.
  const onFocusOut = (e: FocusEvent) => unlockTextField(e.target as HTMLElement);

  // Closing a dialog / sheet (Back, Escape, a button) returns focus to the control that opened it.
  const onClose = () => {
    queueMicrotask(() => {
      const active = document.activeElement;
      if ((!active || active === document.body) && opener?.isConnected && !openDialog()) opener.focus({ preventScroll: true });
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const active = document.activeElement as HTMLElement | null;
    const nothing = !active || active === document.body || active === document.documentElement;
    const topbar = active?.closest<HTMLElement>(topbarSelector) ?? null;
    const tabbar = active?.closest<HTMLElement>(tabbarSelector) ?? null;
    const dialog = openDialog();
    const engaged = remoteLikely() || (!nothing && (main.contains(active) || !!topbar || !!tabbar || !!dialog?.contains(active)));

    // OK on a text field reached with the remote: only now may the keyboard open.
    if (e.key === 'Enter' && active && isTextField(active) && active.dataset.navLocked) {
      e.preventDefault(); armTextField(active); return;
    }
    if (e.key === 'Enter' && engaged && active && !nothing && !isNativeActivatable(active) && /^(button|link|tab|option|menuitem|radio|checkbox|switch)$/.test(active.getAttribute('role') ?? '')) {
      e.preventDefault(); active.click(); return;
    }
    if (!ARROWS.has(e.key) || !engaged) return;
    const key = e.key as Key;

    if (active && isTextField(active)) {
      if (!leavesTextField(active, key)) return; // the caret moves inside the text
      e.preventDefault();
      const t = nearestInDirection(active, key, active.closest<HTMLElement>(DIALOG) ?? dialog ?? (main.contains(active) ? main : document.body));
      if (t) move(main, t);
      return;
    }
    if (active && valueControl(active, key)) return; // range / select: Left/Right change the value

    e.preventDefault(); // from here on the WebView never scrolls or moves focus by itself
    let target: HTMLElement | undefined;

    if (dialog) {
      if (nothing || !dialog.contains(active)) target = focusables(dialog)[0];
      else if (active!.matches(SCROLL_STOP) && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        // A focusable passive row (cast): Left/Right scroll it sideways, never leave it.
        const strip = active!.querySelector<HTMLElement>('ul, ol') ?? active!;
        const by = Math.max(120, strip.clientWidth * 0.7) * (key === 'ArrowLeft' ? -1 : 1);
        if (typeof strip.scrollBy === 'function') strip.scrollBy({ left: by }); else strip.scrollLeft += by;
        return;
      } else {
        target = nearestInDirection(active!, key, dialog);
        // Nothing focusable that way but more content: scroll the sheet, so no content is ever unreachable.
        if (!target && (key === 'ArrowDown' || key === 'ArrowUp')) scrollPanel(active!, dialog, key === 'ArrowDown' ? 1 : -1);
      }
    } else if (nothing) {
      target = (lastInMain?.isConnected ? lastInMain : undefined) ?? primary(main);
    } else if (topbar) {
      if (key === 'ArrowDown') target = enterMain(main);
      else if (key === 'ArrowLeft' || key === 'ArrowRight') target = stepInRow(focusables(topbar), active!, key);
    } else if (tabbar) {
      const rail = isRail(tabbar);
      const into = rail ? 'ArrowRight' : 'ArrowUp';
      if (key === into) target = lastInMain?.isConnected && main.contains(lastInMain) ? lastInMain : visibleFocusables(main).at(-1);
      else target = nearestInDirection(active!, key, tabbar);
    } else if (main.contains(active)) {
      const sidebar = active!.closest<HTMLElement>(SIDEBAR);
      if (sidebar && main.contains(sidebar)) {
        // Up/Down walk the filters (Up past the first one leaves upwards); Right enters the collection
        // beside it where the viewer left it; Left has nothing to go to.
        if (key === 'ArrowRight') target = collectionBeside(main, sidebar);
        else if (key !== 'ArrowLeft') target = stepInRow(focusables(sidebar), active!, key === 'ArrowUp' ? 'ArrowLeft' : 'ArrowRight');
        if (target) { move(main, target); return; }
        if (key !== 'ArrowUp') return;
        // Up from the first filter: straight to the top navigation's active tab. The sidebar is sticky,
        // so with the list beside it scrolled, geometry would find the rows scrolled up above it and
        // walk back up through the whole list (and its header) one item at a time.
        const top = topTab(topbarSelector);
        if (top) { move(main, top); return; }
      }
      const aside = active!.closest<HTMLElement>(ASIDE);
      if (aside && main.contains(aside)) {
        target = moveInAside(main, aside, active!, key, topbarSelector);
        if (target) move(main, target);
        return;
      }
      if (moveInCollection(main, active!, key)) return;
      const collection = active!.closest<HTMLElement>(COLLECTIONS);
      if (collection && main.contains(collection) && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        // Edge of a row: another control of the same item (a channel's star), else Left goes to the
        // active filter of the sidebar beside it and Right into the panel of actions beside it (Live TV
        // preview); never to another row.
        const item = itemOf(collection, active!);
        target = item ? nearestInDirection(active!, key, item) : undefined;
        if (!target && key === 'ArrowLeft') target = sidebarBeside(main, collection);
        if (!target && key === 'ArrowRight') target = asideBeside(main, collection);
        if (target) move(main, target);
        return;
      }
      const railEl = active!.closest<HTMLElement>(RAIL);
      if (railEl && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        target = stepInRow(focusables(railEl), active!, key); // stops at the rail's ends
      } else {
        target = nearestInDirection(active!, key, main, railEl ?? collection ?? undefined);
        if (!target && key === 'ArrowUp') {
          target = topTab(topbarSelector);
          if (!target) main.scrollTop = 0;
        } else if (!target && key === 'ArrowDown') {
          if (!scrollPanel(active!, main, 1)) main.scrollTop = main.scrollHeight; // reveal trailing text (disclaimers) below the last control
        } else if (!target && !inViewport(main, active!)) {
          // Left / Right with nothing that way while the control is parked out of view (Down scrolled the trailing text
          // past it): show it again, so only that Down ever leaves the focus where the viewer cannot see it.
          reveal(main, active!);
        }
      }
    } else {
      target = nearestInDirection(active!, key, document.body);
    }
    if (target) move(main, target);
  };

  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('mousedown', onPointer, true);
  document.addEventListener('touchstart', onPointer, true);
  document.addEventListener('close', onClose, true);
  document.addEventListener('keydown', onKeyDown);
  return () => {
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('mousedown', onPointer, true);
    document.removeEventListener('touchstart', onPointer, true);
    document.removeEventListener('close', onClose, true);
    document.removeEventListener('keydown', onKeyDown);
    if (currentMain === main) currentMain = null;
  };
}

/**
 * Keyboard only on explicit OK: with a remote, a text field that receives focus (arrow keys, a sheet
 * opening) is made read-only, so Android TV does not open the on-screen keyboard. OK (Enter) arms it:
 * read-only is lifted and focus is re-applied, which opens the keyboard. Leaving the field locks it again.
 */
let arming: HTMLElement | null = null;
/** Time of the last touch / click: a field focused by a tap is typed into right away (phones, mouse). */
let lastPointer = 0;
let pointerTarget: Element | null = null;
function onPointer(e: Event): void {
  lastPointer = Date.now();
  pointerTarget = e.target instanceof Element ? e.target : null;
  const el = e.target as HTMLElement | null;
  if (el && isTextField(el)) unlockTextField(el);
}
const tapped = (el: HTMLElement) => Date.now() - lastPointer < 800 && !!pointerTarget && (pointerTarget === el || pointerTarget.contains(el) || el.contains(pointerTarget));
function lockTextField(el: HTMLElement): void {
  if (el === arming || tapped(el) || !isTextField(el) || !remoteLikely() || el.readOnly || el.disabled) return;
  el.readOnly = true;
  el.dataset.navLocked = '1';
}
function unlockTextField(el: HTMLElement): void {
  if (!isTextField(el) || !el.dataset.navLocked) return;
  el.readOnly = false;
  delete el.dataset.navLocked;
}
export function armTextField(el: HTMLInputElement | HTMLTextAreaElement): void {
  unlockTextField(el);
  arming = el;
  el.blur();
  el.focus({ preventScroll: true });
  try { const n = el.value.length; el.setSelectionRange(n, n); } catch { /* types without a caret */ }
  arming = null;
}

function isNativeActivatable(el: HTMLElement): boolean {
  return el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
}

/** Down from the top navigation: the last control used on this screen, else its primary control. */
function enterMain(main: HTMLElement): HTMLElement | undefined {
  if (lastInMain?.isConnected && main.contains(lastInMain) && sized(lastInMain)) return lastInMain;
  return byIndex(main, savedByRoute.get(routeKey())) ?? primary(main);
}

/** The top navigation's active tab (else its first control), when a top navigation is laid out. */
function topTab(topbarSelector: string): HTMLElement | undefined {
  const top = document.querySelector<HTMLElement>(topbarSelector);
  if (!top || !sized(top)) return undefined;
  // The current tab when it is laid out (the compact phone header hides the tabs but shows search / profile).
  const current = top.querySelector<HTMLElement>('[aria-current="page"], .is-active');
  return current && sized(current) ? current : focusables(top)[0];
}

/** The item (direct child) of a collection that holds `el`. */
function itemOf(collection: HTMLElement, el: HTMLElement): HTMLElement | undefined {
  return ([...collection.children] as HTMLElement[]).find((it) => it.contains(el));
}

/** The main control of the rail item holding `el` (its first focusable that is not a secondary action). */
function primaryOf(rail: HTMLElement, el: HTMLElement): HTMLElement {
  if (!el.matches(SECONDARY)) return el;
  const item = itemOf(rail, el);
  return (item && focusables(item).find((x) => !x.matches(SECONDARY))) ?? el;
}

/** Wholly visible vertically: inside `main` and inside every panel between them that scrolls on its own. */
function inViewport(main: HTMLElement, el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const within = (box: DOMRect) => r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
  for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
    if (isScroller(p) && !within(p.getBoundingClientRect())) return false;
  }
  return within(main.getBoundingClientRect());
}

/** Right from a sidebar: the collection to its right, on the item the viewer left (else its first visible item). */
function collectionBeside(main: HTMLElement, sidebar: HTMLElement): HTMLElement | undefined {
  return collectionToward(main, sidebar, 'ArrowRight');
}

/**
 * The collection on the `key` side of `from` (a sidebar or an aside panel), on the item the viewer left there
 * (else its first visible item); without one, the nearest control that way.
 */
function collectionToward(main: HTMLElement, from: HTMLElement, key: 'ArrowLeft' | 'ArrowRight'): HTMLElement | undefined {
  const f = from.getBoundingClientRect();
  const beside = [...main.querySelectorAll<HTMLElement>(COLLECTIONS)].filter((c) => {
    if (!sized(c)) return false;
    const r = c.getBoundingClientRect();
    return key === 'ArrowRight' ? r.left >= f.right - 1 : r.right <= f.left + 1;
  });
  // The closest one on that side.
  const collection = key === 'ArrowRight' ? beside[0] : beside.at(-1);
  if (!collection) return nearestInDirection(document.activeElement as HTMLElement, key, main);
  const remembered = collectionMemory.get(collection);
  if (remembered?.isConnected && collection.contains(remembered) && sized(remembered)) return remembered;
  const items = focusables(collection);
  return items.find((x) => inViewport(main, x)) ?? items[0];
}

/** Right from the last control of a collection's row: the panel of actions to its right (its entry / primary control). */
function asideBeside(main: HTMLElement, collection: HTMLElement): HTMLElement | undefined {
  const c = collection.getBoundingClientRect();
  const aside = [...main.querySelectorAll<HTMLElement>(ASIDE)].find((x) => sized(x) && x.getBoundingClientRect().left >= c.right - 1);
  if (!aside) return undefined;
  const entry = aside.querySelector<HTMLElement>('[data-nav-entry-target], [data-nav-primary]');
  return entry && entry.matches(FOCUSABLE) && sized(entry) ? entry : focusables(aside)[0];
}

/**
 * Inside an aside panel: the nearest control of the panel that way; at its left / right edge, back to the
 * collection beside it (the row the viewer left); at its top / bottom, the nearest control above / below the
 * panel (a toolbar), never a row of the list beside it; Up with nothing above: the top navigation.
 */
function moveInAside(main: HTMLElement, aside: HTMLElement, active: HTMLElement, key: Key, topbarSelector: string): HTMLElement | undefined {
  const inside = nearestInDirection(active, key, aside);
  if (inside) return inside;
  if (key === 'ArrowLeft' || key === 'ArrowRight') return collectionToward(main, aside, key);
  return nearestInDirection(active, key, main, aside) ?? (key === 'ArrowUp' ? topTab(topbarSelector) : undefined);
}

/** Left from the first column of a collection: the active filter of the sidebar to its left (else its first filter). */
function sidebarBeside(main: HTMLElement, collection: HTMLElement): HTMLElement | undefined {
  const c = collection.getBoundingClientRect();
  const sidebar = [...main.querySelectorAll<HTMLElement>(SIDEBAR)].find((x) => sized(x) && x.getBoundingClientRect().right <= c.left + 1);
  if (!sidebar) return undefined;
  const items = focusables(sidebar);
  return items.find((x) => x.matches('[aria-pressed="true"], [aria-current], .is-active')) ?? items[0];
}

/**
 * Android Back with nothing to close (see native/bridge.ts handleSystemBack): from deep inside one of
 * the top-level screens, the first Back moves focus to that screen's tab in the top navigation (the
 * position is kept: Down returns to it). Back pressed in the top navigation, on a sub-screen, or at
 * the top of a screen keeps its usual meaning (history back / leave the app). Returns true when handled.
 */
export function remoteBack(): boolean {
  const main = currentMain;
  if (!main || !remoteLikely() || openDialog()) return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !main.contains(active)) return false;
  // A part of a screen marked `data-nav-back` may take Back for its own step first (the search: from the results
  // back to the on-screen keyboard): it listens for `nexus:back` on the focused control and cancels it.
  if (active.closest('[data-nav-back]')) {
    const step = new Event('nexus:back', { bubbles: true, cancelable: true });
    active.dispatchEvent(step);
    if (step.defaultPrevented) return true;
  }
  const top = document.querySelector<HTMLElement>(TOPBAR);
  if (!top || !sized(top)) return false;
  const tab = top.querySelector<HTMLElement>('[aria-current="page"]');
  if (!tab || !sized(tab) || tab.getAttribute('href') !== (location.hash || '#/')) return false; // a sub-screen: history back
  if (main.scrollTop <= 4 && firstRow(main).includes(active)) return false;
  lastInMain = active;
  tab.focus({ preventScroll: true });
  return true;
}

/** The focusable controls on the first visible line of `main`. */
function firstRow(main: HTMLElement): HTMLElement[] {
  const items = visibleFocusables(main);
  if (!items.length) return [];
  const top = Math.min(...items.map((x) => x.getBoundingClientRect().top));
  return items.filter((x) => x.getBoundingClientRect().top - top < 8);
}

/** Previous / next element of an ordered row (tabs, rail items); undefined at the ends. */
function stepInRow(items: HTMLElement[], active: HTMLElement, key: Key): HTMLElement | undefined {
  const i = items.findIndex((x) => x === active || x.contains(active));
  if (i < 0) return undefined;
  if (key === 'ArrowLeft') return items[i - 1];
  if (key === 'ArrowRight') return items[i + 1];
  return undefined;
}

/** The entry control of the outermost entry block that holds `target` but not `from` (see ENTRY). */
function entryTarget(target: HTMLElement, from: Element | null): HTMLElement | undefined {
  let block: HTMLElement | undefined;
  for (let el = target.closest<HTMLElement>(ENTRY); el; el = el.parentElement?.closest<HTMLElement>(ENTRY) ?? null) {
    if (from && el.contains(from)) break;
    block = el;
  }
  if (!block) return undefined;
  const targets = [...block.querySelectorAll<HTMLElement>('[data-nav-entry-target]')];
  const entry = targets.find((x) => x.closest(ENTRY) === block) ?? targets[0]; // its own target before a nested block's
  return entry && entry.matches(FOCUSABLE) && sized(entry) ? entry : undefined;
}

function move(main: HTMLElement, target: HTMLElement): void {
  const from = document.activeElement;
  target = entryTarget(target, from) ?? target;
  // Entering a rail from outside: its remembered item, else its first fully visible item (not whatever is nearest).
  // A rail that is itself an entry block (Series' season pills: the season shown) is entered on its entry control.
  const rail = target.closest<HTMLElement>(RAIL);
  if (rail && !(from && rail.contains(from)) && !(rail.matches(ENTRY) && target.matches('[data-nav-entry-target]') && rail.contains(target))) {
    const b = rail.getBoundingClientRect();
    const items = focusables(rail).filter((x) => !x.matches(SECONDARY));
    const inView = (x: HTMLElement) => { const r = x.getBoundingClientRect(); return r.left >= b.left - 1 && r.right <= b.right + 1; };
    const remembered = railMemory.get(rail);
    target = (remembered?.isConnected && items.includes(remembered) && inView(remembered) ? remembered : items.find(inView)) ?? target;
  }
  // Entering a collection that remembers (Live TV list) from outside: the item the viewer left, when in view.
  const collection = target.closest<HTMLElement>(COLLECTIONS);
  if (collection && collection.closest(REMEMBER) && !(from && collection.contains(from))) {
    const remembered = collectionMemory.get(collection);
    if (remembered?.isConnected && collection.contains(remembered) && sized(remembered) && inViewport(main, remembered)) target = remembered;
  }
  target.focus({ preventScroll: true });
  reveal(main, target);
}

/**
 * Reveals a newly focused element only when it is not fully visible: horizontal rails scroll
 * sideways, `main` scrolls vertically below its sticky header, both by the smallest amount (+ margin).
 */
export function reveal(main: HTMLElement, el: HTMLElement): void {
  const rail = el.closest<HTMLElement>(RAIL);
  if (rail) {
    const b = rail.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.left < b.left) rail.scrollLeft = snapped(rail, rail.scrollLeft - (b.left - r.left + MARGIN), -1);
    else if (r.right > b.right) rail.scrollLeft = snapped(rail, rail.scrollLeft + r.right - b.right + MARGIN, 1);
  }
  // A sidebar scrolls on its own (it stays in place while the collection beside it scrolls). What counts is
  // the part of it actually on screen: a sticky sidebar that starts below the page header (Cinema's title /
  // search) reaches past the bottom of the screen until the page scrolls, so its own box is not the limit.
  // The focused item is shown fully, with about one item of margin, in the same keypress.
  const sidebar = el.closest<HTMLElement>(SIDEBAR);
  if (sidebar) {
    const b = sidebar.getBoundingClientRect();
    const box = main.getBoundingClientRect();
    const vh = window.innerHeight || box.bottom;
    const clipTop = Math.max(b.top, box.top, 0), clipBottom = Math.min(b.bottom, box.bottom, vh);
    const r = el.getBoundingClientRect();
    const m = Math.min(r.height + MARGIN / 2, Math.max(MARGIN, (clipBottom - clipTop - r.height) / 2));
    let need = 0;
    if (r.bottom + m > clipBottom) need = r.bottom + m - clipBottom;
    else if (r.top - m < clipTop) need = r.top - m - clipTop;
    if (need) {
      const before = sidebar.scrollTop;
      sidebar.scrollTop = before + need;
      const rest = need - (sidebar.scrollTop - before);
      // The sidebar cannot scroll further (or does not overflow): scroll the page so it moves up into view.
      if (rest > 0.5 && b.bottom > box.bottom - 1) main.scrollTop += Math.min(rest, b.top - box.top);
    }
  }
  if (sidebar && getComputedStyle(sidebar).position === 'sticky') return; // it never scrolls away with the page
  // Dialogs / sheets (rendered inside a screen) scroll their own body: keep the control visible there.
  const dlg = el.closest<HTMLElement>(DIALOG);
  if (dlg) {
    // The sheet's top controls (close button, first action row): show the whole header (poster, title, synopsis).
    if (el.closest('[data-nav-scroll-top]') || focusables(dlg)[0] === el) {
      for (const s of scrollablesIn(el, dlg)) s.scrollTop = 0;
      return;
    }
    // A passive row (cast) aligns its top, so it and what follows it are shown as far as possible.
    el.scrollIntoView?.({ block: el.matches(SCROLL_STOP) ? 'start' : 'nearest', inline: 'nearest' });
    return;
  }
  if (!main.contains(el)) return;
  // A panel that scrolls on its own (the TV channel list): it scrolls to show the item (a whole row).
  const inner = innerScroller(el, main);
  if (inner) {
    const coll = el.closest<HTMLElement>(COLLECTIONS);
    revealIn(inner, (coll && inner.contains(coll) && itemOf(coll, el)) || el);
  }
  // The top of a screen (Home's hero, `data-nav-scroll-top`) and its first control: show the whole top,
  // not just the control (otherwise the hero's artwork and title stay scrolled away above the button).
  if (el.closest('[data-nav-scroll-top]') || focusables(main)[0] === el) { main.scrollTop = 0; return; }
  const box = main.getBoundingClientRect();
  const header = main.querySelector<HTMLElement>('.sticky-top');
  const top = Math.max(box.top, header && !header.contains(el) ? header.getBoundingClientRect().bottom : box.top);
  // A control of a section (Home: title + rail) reveals the whole section when it fits, so a rail is never
  // shown without its title and its cards never sit against the top edge (focus ring + scale included).
  const section = el.closest<HTMLElement>(SECTION);
  const block = section && main.contains(section) && section.getBoundingClientRect().height <= box.bottom - top - 2 * MARGIN ? section : el;
  const r = block.getBoundingClientRect();
  let next = main.scrollTop;
  if (r.top < top + MARGIN) next -= top - r.top + MARGIN;
  else if (r.bottom > box.bottom - MARGIN) next += Math.min(r.bottom - box.bottom + MARGIN, r.top - top - MARGIN);
  if (next !== main.scrollTop) main.scrollTop = clearTop(main, block, top, next);
}

/** The blocks of a `data-nav-snap` page, top to bottom (out-of-flow layers such as its artwork are not blocks). */
function snapBlocks(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const child of root.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.matches(SNAP)) { out.push(...snapBlocks(child)); continue; }
    const position = getComputedStyle(child).position;
    if (position !== 'absolute' && position !== 'fixed') out.push(child);
  }
  return out;
}

/**
 * Pages that opt in with `data-nav-snap` (the Movies and Series details pages): the top edge of the screen, right
 * under the app header, never cuts one of their blocks in half (a heading, a row of buttons, an episode, a rail).
 * `next` is the offset the reveal chose for `block` (`up`: revealed upwards); it moves to the nearest boundary between
 * blocks that still shows `block` whole, with no less room below it than the reveal gave:
 *  - going up, the block just above comes into view whole too (the "Episodes" title and the seasons above the first
 *    episode, the actions above the cast); otherwise the block cut by the edge is shown whole;
 *  - going down (or when it does not fit), the block cut by the edge scrolls away entirely. A page too short for
 *    that gains the missing room at its end (its last rail can come up whole).
 * Elsewhere (no `data-nav-snap`) `next` is returned unchanged.
 */
function clearTop(main: HTMLElement, block: HTMLElement, top: number, next: number, up = next < main.scrollTop): number {
  let root: HTMLElement | null = null;
  for (let p = block.closest<HTMLElement>(SNAP); p && p !== main && main.contains(p); p = p.parentElement?.closest<HTMLElement>(SNAP) ?? null) root = p;
  if (!root) return next;
  const cur = main.scrollTop;
  const max = main.scrollHeight - main.clientHeight;
  next = Math.max(0, Math.min(max, next));
  const bottom = main.getBoundingClientRect().bottom;
  const f = block.getBoundingClientRect();
  // Every rectangle below is read once, at the current offset; at offset s it is shifted up by (s - cur).
  const room = Math.max(0, Math.min(MARGIN, bottom - (f.bottom - (next - cur))));
  const whole = (s: number) => f.top - (s - cur) >= top - 0.5 && f.bottom - (s - cur) <= bottom - room + 0.5;
  const blocks = snapBlocks(root).map((el) => ({ el, r: el.getBoundingClientRect() })).filter((b) => b.r.height > 0);
  // The offset that shows block i whole with a little air above it (up to MARGIN, never into the block before it).
  const showAt = (i: number) => {
    const lead = i > 0 ? Math.max(0, Math.min(MARGIN, blocks[i]!.r.top - blocks[i - 1]!.r.bottom)) : MARGIN;
    return Math.max(0, cur + blocks[i]!.r.top - lead - top);
  };
  if (up) {
    let above = -1;
    blocks.forEach((b, i) => { if (b.r.bottom <= f.top + 0.5 && !b.el.contains(block) && !block.contains(b.el)) above = i; });
    if (above >= 0 && showAt(above) < next - 0.5 && whole(showAt(above))) return showAt(above);
  }
  const edge = top + (next - cur);
  const cut = blocks.findIndex((b) => b.r.top < edge - 0.5 && b.r.bottom > edge + 0.5);
  if (cut < 0) return next;
  if (whole(showAt(cut))) return showAt(cut);
  const hide = cur + blocks[cut]!.r.bottom - top;
  if (!whole(hide)) return next;
  if (hide > max) {
    const pad = parseFloat(getComputedStyle(root).paddingBottom) || 0;
    root.style.paddingBottom = `${pad + Math.ceil(hide - max)}px`;
  }
  return hide;
}

/**
 * A scroll offset for a rail that snaps its items (scroll-snap, for touch): the nearest snap position at or
 * beyond `target` in the direction of travel. Setting the bare minimum offset let the browser snap straight
 * back to the previous item, so a card at the right edge of a rail stayed cut off whatever the remote did.
 */
function snapped(rail: HTMLElement, target: number, dir: 1 | -1): number {
  const max = rail.scrollWidth - rail.clientWidth;
  const style = getComputedStyle(rail);
  if (!style.scrollSnapType || style.scrollSnapType === 'none' || max <= 0) return target;
  const pad = parseFloat(style.scrollPaddingLeft) || 0;
  const left = rail.getBoundingClientRect().left;
  const points = ([...rail.children] as HTMLElement[])
    .map((c) => Math.min(max, Math.max(0, rail.scrollLeft + c.getBoundingClientRect().left - left - pad)));
  if (dir > 0) return Math.min(max, ...points.filter((p) => p >= target - 0.5));
  return Math.max(0, ...points.filter((p) => p <= target + 0.5));
}

/** True when the tab bar is laid out as a vertical rail (large screens): the content is to its right. */
function isRail(tabbar: HTMLElement): boolean {
  return getComputedStyle(tabbar).gridAutoFlow.startsWith('row');
}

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
  else return false; // e.g. Right on a channel row → its favourite button (geometry)
  if (next < 0) return false; // above the first row: leave the collection (geometry)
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
  // The list scrolls on its own (TV Live): only its panel moves, the screen around it stays.
  const inner = innerScroller(row, main);
  if (inner) { revealIn(inner, row); return; }
  const box = main.getBoundingClientRect();
  const header = main.querySelector<HTMLElement>('.sticky-top');
  const top = Math.max(box.top, header ? header.getBoundingClientRect().bottom : box.top);
  const r = row.getBoundingClientRect();
  // On a `data-nav-snap` page a row within MARGIN of the top edge counts as not shown: going up, the block above it
  // comes into view whole too (the row before it; the "Episodes" title and the seasons above the first episode).
  const up = !!row.closest(SNAP) && r.height <= box.bottom - top - MARGIN && r.top <= top + MARGIN + 0.5;
  let next = main.scrollTop;
  if (up) next -= Math.max(0, top + MARGIN - r.top);
  else if (r.top < top || r.height > box.bottom - top) next -= top - r.top;
  else if (r.bottom > box.bottom) next += r.bottom - box.bottom;
  if (next !== main.scrollTop || up) main.scrollTop = clearTop(main, row, top, next, up);
}

function isScroller(el: HTMLElement): boolean {
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  const oy = getComputedStyle(el).overflowY;
  return oy === 'auto' || oy === 'scroll';
}

/**
 * The nearest panel between `el` and `main` that scrolls vertically on its own (the TV channel list), if any.
 * Rails (sideways) and sidebars (revealed by their own rule) do not count.
 */
function innerScroller(el: HTMLElement, main: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
    if (p.matches(RAIL) || p.matches(SIDEBAR) || p.matches(DIALOG)) return null;
    if (isScroller(p)) return p;
  }
  return null;
}

/**
 * Scrolls `scroller` by the least amount that shows `el` whole, with up to half of its height of what comes
 * next still in view (the viewer sees there is more; the focus ring never touches the edge).
 */
function revealIn(scroller: HTMLElement, el: HTMLElement): void {
  const b = scroller.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const m = Math.max(0, Math.min(r.height / 2, (b.height - r.height) / 2));
  if (r.top - m < b.top) scroller.scrollTop -= b.top - (r.top - m);
  else if (r.bottom + m > b.bottom) scroller.scrollTop += r.bottom + m - b.bottom;
}

const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);

function isTextField(el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement {
  return (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)) || el instanceof HTMLTextAreaElement;
}

/** Controls whose value Left/Right (range) or all arrows (select) change natively. */
function valueControl(el: HTMLElement, key: Key): boolean {
  if (el instanceof HTMLSelectElement) return !remoteLikely(); // remote: OK opens the picker, arrows move on
  return el instanceof HTMLInputElement && el.type === 'range' && (key === 'ArrowLeft' || key === 'ArrowRight');
}

/** Up/Down always leave a one-line text field (a textarea only from its first / last line); Left/Right only with the caret at that end. */
function leavesTextField(el: HTMLInputElement | HTMLTextAreaElement, key: Key): boolean {
  let start: number | null = null;
  let end: number | null = null;
  try { start = el.selectionStart; end = el.selectionEnd; } catch { /* types without a caret API */ }
  if (start === null || end === null) return true;
  if (el instanceof HTMLTextAreaElement) {
    if (key === 'ArrowUp' || key === 'ArrowLeft') return start === 0 && end === 0;
    return start === el.value.length && end === el.value.length;
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') return true;
  return key === 'ArrowLeft' ? start === 0 && end === 0 : start === el.value.length && end === el.value.length;
}

/**
 * The closest control in the arrow's direction within `scope` (gap along the axis + twice the sideways
 * offset). Left/Right only consider controls on the same line. When leaving a rail / grid vertically,
 * controls beside it and items of other rails scrolled out of view sideways are skipped.
 */
/** True when two boxes are on the same line: either's vertical centre lies within the other's band. */
export function sameLine(a: { top: number; bottom: number }, b: { top: number; bottom: number }): boolean {
  const ca = (a.top + a.bottom) / 2;
  const cb = (b.top + b.bottom) / 2;
  return (cb > a.top && cb < a.bottom) || (ca > b.top && ca < b.bottom);
}

function nearestInDirection(from: HTMLElement, key: Key, scope: HTMLElement, leavingRail?: HTMLElement): HTMLElement | undefined {
  const a = from.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const el of focusables(scope)) {
    if (el === from || from.contains(el) || el.contains(from)) continue;
    if (leavingRail?.contains(el) && (key === 'ArrowUp' || key === 'ArrowDown')) continue; // Left/Right: e.g. a channel row's favourite button
    const r = el.getBoundingClientRect();
    if (leavingRail && (key === 'ArrowUp' || key === 'ArrowDown')) {
      // Leaving a rail / grid vertically: only controls above / below it, never a sidebar beside it.
      const z = leavingRail.getBoundingClientRect();
      if (r.right <= z.left || r.left >= z.right) continue;
    }
    // Up from a sticky header (search / filters above a list): rows of a collection that follows it in the
    // document are only "above" because they scrolled up under it; never walk back into them.
    if (key === 'ArrowUp' && !leavingRail && el.closest(COLLECTIONS) && from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) continue;
    const otherRail = el.closest<HTMLElement>(RAIL);
    if (otherRail && (key === 'ArrowUp' || key === 'ArrowDown')) {
      const b = otherRail.getBoundingClientRect();
      if (r.right > b.right + 1 || r.left < b.left - 1) continue;
    }
    const xGap = Math.max(0, r.left - a.right, a.left - r.right);
    let score: number;
    // "Beyond" the focused control in the arrow's direction, judged with centres and a little tolerance:
    // a focused card grown by `scale()` overlaps its neighbours by a few pixels and must still reach them.
    const acx = (a.left + a.right) / 2, acy = (a.top + a.bottom) / 2, rcx = (r.left + r.right) / 2, rcy = (r.top + r.bottom) / 2;
    if (key === 'ArrowDown' && rcy > a.bottom - 1 && r.top > acy) score = Math.max(0, r.top - a.bottom) + 2 * xGap;
    else if (key === 'ArrowUp' && rcy < a.top + 1 && r.bottom < acy) score = Math.max(0, a.top - r.bottom) + 2 * xGap;
    else if ((key === 'ArrowRight' && rcx > a.right - 1 && r.left > acx) || (key === 'ArrowLeft' && rcx < a.left + 1 && r.right < acx)) {
      // Left/Right stay on the same line: the candidate must share the focused control's line (its
      // vertical centre inside the other's band), whatever their heights. Centres are unaffected by a
      // focus `scale()`, so a grown focused card does not reach into the row above.
      if (!sameLine(a, r)) continue;
      score = xGap + 4 * Math.abs((r.top + r.bottom) / 2 - (a.top + a.bottom) / 2);
    } else continue;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}
