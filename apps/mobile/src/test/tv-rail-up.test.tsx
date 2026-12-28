import { screen, waitFor } from '@testing-library/react';
import { renderApp } from './renderApp';
import { resetVodViewMemory } from '../screens/VodLibrary';
import { moviesView } from '../screens/movies/moviesView';

/**
 * Regression (LG TV, 1920×1080): on Live TV, Cinema and Series, after scrolling far down the list, Left into
 * the category column and Up there must reach the top tab bar from the column's first item, without walking
 * back up through the list. The header (search / sort / filters) above the list is no trap either.
 *
 * jsdom has no layout, so a TV layout is laid out by hand: top bar, a sticky header row, a sticky category
 * column, and a list scrolled far down (its earlier rows sit above the header and the column, off screen).
 */
const ZERO = { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
const box = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

function tvLayout(this: Element): DOMRect {
  const el = this as HTMLElement;
  const rect = layout(el);
  return { ...rect, toJSON: () => ({}) } as DOMRect;
}

/** Rail scroll offset (the category column scrolled down, its first items out of view). */
let railOffset = 0;

function layout(el: HTMLElement) {
  if (el.matches('.nx-tv-topbar')) return box(0, 0, 1920, 60);
  const topbar = el.closest('.nx-tv-topbar');
  if (topbar) {
    const links = [...topbar.querySelectorAll('a')];
    const i = links.indexOf(el as HTMLAnchorElement);
    return i < 0 ? ZERO : box(20 + i * 160, 10, 150, 40);
  }
  const main = el.closest('main');
  if (!main) return ZERO;
  if (el === main) return box(0, 60, 1920, 1020);
  if (el.closest('.nx-tabbar, .live-mobile-categories, .vod-mobile-genres, [hidden], dialog')) return ZERO;
  const sidebar = el.closest<HTMLElement>('[data-nav-zone="sidebar"]');
  if (sidebar) {
    if (el === sidebar) return box(0, 130, 250, 950);
    const items = [...sidebar.querySelectorAll<HTMLElement>('button')];
    const i = items.indexOf(el);
    return i < 0 ? ZERO : box(10, 150 + i * 55 - railOffset, 230, 48);
  }
  const collection = el.closest<HTMLElement>('.vlist, .poster-grid');
  if (collection) {
    if (el === collection) return box(270, 130, 1200, 950);
    const rows = [...collection.querySelectorAll<HTMLElement>('.nx-channel__main, .nx-card')];
    const row = rows.findIndex((r) => r === el || r.parentElement?.contains(el) || el.contains(r));
    if (row < 0) return ZERO;
    // Scrolled far down: the last row sits near the bottom, earlier rows above (under the header, off screen).
    const y = 980 - (rows.length - 1 - row) * 100;
    const main_ = rows[row]!;
    if (main_ === el || el.contains(main_)) return box(270, y, 1000, 90);
    const extras = [...main_.parentElement!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x !== main_);
    return box(1280 + extras.indexOf(el) * 60, y + 20, 52, 52);
  }
  // Header controls (search, sort, filters): one sticky row above the column and the list.
  const layoutEl = main.querySelector('.live-layout, .vod-layout');
  if (!el.matches(FOCUSABLE) || (layoutEl && !(layoutEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING))) return ZERO;
  const header = [...main.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => !layoutEl || layoutEl.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING);
  return box(270 + header.indexOf(el) * 140, 70, 130, 44);
}

const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const focusedTab = () => document.activeElement?.closest('.nx-tv-topbar') ? document.activeElement : null;

describe('TV: Up from the category column reaches the top tabs (list scrolled far down)', () => {
  let original: typeof Element.prototype.getBoundingClientRect;
  beforeEach(() => {
    resetVodViewMemory();
    railOffset = 0;
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = tvLayout;
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = original;
    delete window.NexusAndroid;
  });

  const cases = [
    { name: 'Live TV', path: '/live', tab: 'Live', row: '.vlist .nx-channel__main' },
    { name: 'Cinema', path: '/cinema', tab: 'Movies', row: '.poster-grid .nx-card', grid: true },
    { name: 'Series', path: '/series', tab: 'Series', row: '.poster-grid .nx-card' },
  ];

  for (const c of cases) {
    it(`${c.name}: deep in the list → Left → Up from the first category → active top tab`, async () => {
      if (c.grid) moviesView.set({ browseAll: true }); // Movies: the column is beside the poster grid
      renderApp(c.path);
      await waitFor(() => expect(document.querySelectorAll(c.row).length).toBeGreaterThan(2), { timeout: 4000 });
      await screen.findByRole('complementary');
      const rows = [...document.querySelectorAll<HTMLElement>(c.row)];
      rows.at(-1)!.focus();
      key('ArrowLeft');
      const sidebar = document.activeElement!.closest('[data-nav-zone="sidebar"]')!;
      expect(sidebar).not.toBeNull();
      expect(document.activeElement).toBe(sidebar.querySelector('button')); // the active filter ("All") is the first item
      key('ArrowUp');
      expect(focusedTab()).not.toBeNull();
      expect(document.activeElement!.getAttribute('aria-current')).toBe('page');
      expect(document.activeElement!.textContent).toContain(c.tab);
    });

    it(`${c.name}: category column scrolled, Up walks the filters then leaves to the top tab`, async () => {
      if (c.grid) moviesView.set({ browseAll: true });
      renderApp(c.path);
      await waitFor(() => expect(document.querySelectorAll(c.row).length).toBeGreaterThan(2), { timeout: 4000 });
      railOffset = 120; // the first two filters are scrolled out above the column
      const rows = [...document.querySelectorAll<HTMLElement>(c.row)];
      rows.at(-1)!.focus();
      key('ArrowLeft');
      key('ArrowDown'); key('ArrowDown');
      const items = [...document.activeElement!.closest('[data-nav-zone="sidebar"]')!.querySelectorAll('button')];
      expect(items.indexOf(document.activeElement as HTMLButtonElement)).toBe(2);
      key('ArrowUp'); key('ArrowUp');
      expect(document.activeElement).toBe(items[0]);
      key('ArrowUp');
      expect(focusedTab()?.textContent).toContain(c.tab);
    });

    it(`${c.name}: the header above the scrolled list is no trap (Up goes to the top tab, not back into the list)`, async () => {
      if (c.grid) moviesView.set({ browseAll: true });
      renderApp(c.path);
      await waitFor(() => expect(document.querySelectorAll(c.row).length).toBeGreaterThan(2), { timeout: 4000 });
      const search = screen.getAllByRole('button', { name: /search/i }).find((b) => !b.closest('.nx-tv-topbar'))!;
      search.focus();
      key('ArrowUp');
      expect(focusedTab()?.textContent).toContain(c.tab);
    });
  }
});
