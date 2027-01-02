import { installRemoteNavigation, sameLine } from './remoteNavigation';
import { handleSystemBack } from '../native/bridge';

/** jsdom has no layout: give elements explicit rectangles. */
function place(el: Element | null, x: number, y: number, w = 100, h = 50) {
  (el as HTMLElement).getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
}
const $ = (id: string) => document.getElementById(id)!;
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const focused = () => document.activeElement?.id;

describe('remote navigation, TV audit 3', () => {
  let uninstall: (() => void) | undefined;
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { uninstall?.(); uninstall = undefined; delete window.NexusAndroid; document.body.innerHTML = ''; location.hash = ''; });

  it('sameLine: centres decide, so a scaled focused card does not reach into the row above', () => {
    expect(sameLine({ top: 200, bottom: 300 }, { top: 0, bottom: 190 })).toBe(false);
    // Focused card scaled by 1.08: its box grows 4 px above and below, overlapping the row above.
    expect(sameLine({ top: 196, bottom: 304 }, { top: 0, bottom: 198 })).toBe(false);
    expect(sameLine({ top: 196, bottom: 304 }, { top: 210, bottom: 260 })).toBe(true); // shorter card on the same row
  });

  describe('Left/Right never leave the row (free layout, cards of different heights)', () => {
    beforeEach(() => {
      document.body.innerHTML = `<main id="m">
        <button id="a1">A1</button><button id="a2">A2</button><button id="a3">A3</button>
        <button id="b1">B1</button><button id="b2">B2</button><button id="b3">B3</button></main>`;
      place($('m'), 0, 0, 900, 540);
      // Row A: tall posters (0..200). Row B: mixed heights, the focused B2 scaled (box reaches y=196).
      place($('a1'), 0, 0, 150, 200); place($('a2'), 160, 0, 150, 200); place($('a3'), 320, 0, 150, 200);
      place($('b1'), 0, 210, 150, 90); place($('b2'), 154, 196, 158, 128); place($('b3'), 320, 220, 240, 60);
      uninstall = installRemoteNavigation($('m'));
    });

    it('Right then Left returns to the same card, never the row above', () => {
      $('b1').focus();
      key('ArrowRight'); expect(focused()).toBe('b2');
      key('ArrowLeft'); expect(focused()).toBe('b1');
      key('ArrowRight'); key('ArrowRight'); expect(focused()).toBe('b3');
      key('ArrowRight'); expect(focused()).toBe('b3'); // row edge: nothing happens
      key('ArrowLeft'); key('ArrowLeft'); key('ArrowLeft'); expect(focused()).toBe('b1');
    });

    it('Up/Down change rows', () => {
      $('b2').focus();
      key('ArrowUp'); expect(focused()).toBe('a2');
      key('ArrowDown'); expect(focused()).toBe('b2');
    });
  });

  describe('genre sidebar beside a poster grid', () => {
    beforeEach(() => {
      document.body.innerHTML = `<main id="m">
        <button id="search">Search</button>
        <aside data-nav-zone="sidebar" id="side">
          <button id="g0" aria-pressed="false">All</button><button id="g1" aria-pressed="true" class="is-active">Drama</button><button id="g2" aria-pressed="false">Crime</button>
        </aside>
        <div class="poster-grid" id="grid">${Array.from({ length: 8 }, (_, i) => `<div><button class="nx-card" id="p${i}">${i}</button></div>`).join('')}</div>
      </main>`;
      place($('m'), 0, 0, 900, 540);
      place($('search'), 0, 0, 120, 40);
      place($('side'), 0, 60, 220, 400);
      [0, 1, 2].forEach((i) => place($(`g${i}`), 10, 70 + i * 120, 200, 40)); // spread: each sits beside a different row
      place($('grid'), 240, 60, 640, 600);
      const items = [...$('grid').children];
      items.forEach((it, i) => { place(it, 240 + (i % 4) * 160, 60 + Math.floor(i / 4) * 200, 150, 190); place(it.firstElementChild, 240 + (i % 4) * 160, 60 + Math.floor(i / 4) * 200, 150, 190); });
      uninstall = installRemoteNavigation($('m'));
    });

    it('Left from the first column goes to the active genre (not the nearest one), Right returns to the same card', () => {
      $('p4').focus(); // second row, first column
      key('ArrowLeft'); expect(focused()).toBe('g1');
      key('ArrowRight'); expect(focused()).toBe('p4');
    });

    it('Right at the last column and Left in the sidebar do nothing; Up/Down walk the genres', () => {
      $('p3').focus();
      key('ArrowRight'); expect(focused()).toBe('p3');
      $('g0').focus();
      key('ArrowLeft'); expect(focused()).toBe('g0');
      key('ArrowDown'); expect(focused()).toBe('g1');
      key('ArrowDown'); expect(focused()).toBe('g2');
      key('ArrowDown'); expect(focused()).toBe('g2');
      key('ArrowUp'); key('ArrowUp'); expect(focused()).toBe('g0');
      key('ArrowUp'); expect(focused()).toBe('search');
    });

    it('Right from the sidebar without a remembered card lands on the first visible card', () => {
      $('g2').focus();
      key('ArrowRight'); expect(focused()).toBe('p0');
    });

    it('a filter change keeps focus on the genre; Right then lands in the new list', () => {
      $('p5').focus();
      key('ArrowLeft'); key('ArrowLeft'); // p4 → g1
      expect(focused()).toBe('g1');
      $('p4').parentElement!.remove(); // the new genre no longer has the remembered card
      $('g1').click();
      expect(focused()).toBe('g1');
      key('ArrowRight'); expect(focused()).toBe('p0');
    });
  });

  describe('Home rails with a secondary "remove" button', () => {
    beforeEach(() => {
      document.body.innerHTML = `<main id="m">
        <section data-nav-section id="s1"><h2>Continue</h2><div class="nx-rail" data-nav-zone="rail" id="r1">
          <div role="listitem" id="i0"><button id="c0">0</button><button id="x0" data-nav-secondary>×</button></div>
          <div role="listitem" id="i1"><button id="c1">1</button><button id="x1" data-nav-secondary>×</button></div>
          <div role="listitem" id="i2"><button id="c2">2</button><button id="x2" data-nav-secondary>×</button></div>
        </div></section>
        <section data-nav-section id="s2"><h2>Movies</h2><div class="nx-rail" data-nav-zone="rail" id="r2">
          <div role="listitem"><button id="m0">M0</button></div><div role="listitem"><button id="m1">M1</button></div>
        </div></section></main>`;
      place($('m'), 0, 0, 900, 540);
      place($('s1'), 0, 0, 900, 240); place($('r1'), 0, 40, 900, 200);
      // Card 0 scrolled half out on the left: its × is still inside the rail's box.
      place($('c0'), -80, 40, 150, 200); place($('x0'), 30, 46, 32, 32);
      place($('c1'), 90, 40, 150, 200); place($('x1'), 200, 46, 32, 32);
      place($('c2'), 260, 40, 150, 200); place($('x2'), 370, 46, 32, 32);
      place($('s2'), 0, 260, 900, 240); place($('r2'), 0, 300, 900, 200);
      place($('m0'), 0, 300, 150, 200); place($('m1'), 170, 300, 150, 200);
      uninstall = installRemoteNavigation($('m'));
    });

    it('Up from the rail below lands on a card, never on a × button', () => {
      $('m0').focus();
      key('ArrowUp'); expect(focused()).toBe('c1');
    });

    it('a rail remembers the card, not its × button', () => {
      $('c1').focus();
      key('ArrowRight'); expect(focused()).toBe('x1'); // still reachable with the remote
      key('ArrowDown'); expect(focused()).toBe('m0');
      key('ArrowUp'); expect(focused()).toBe('c1');
    });
  });

  describe('Back from deep in a screen goes to its top tab first', () => {
    beforeEach(() => {
      document.body.innerHTML = `<header class="nx-tv-topbar"><a href="#/home" id="t0">Home</a><a href="#/cinema" id="t1" aria-current="page" class="is-active">Cinema</a></header>
        <main id="m"><button id="top">Search</button>${Array.from({ length: 6 }, (_, i) => `<button id="b${i}">${i}</button>`).join('')}</main>`;
      place(document.querySelector('.nx-tv-topbar'), 0, 0, 900, 60);
      place($('t0'), 100, 10, 80, 40); place($('t1'), 200, 10, 80, 40);
      place($('m'), 0, 60, 900, 480);
      place($('top'), 0, 70, 120, 40);
      for (let i = 0; i < 6; i++) place($(`b${i}`), 0, 130 + i * 80, 120, 60);
      location.hash = '#/cinema';
      uninstall = installRemoteNavigation($('m'));
    });

    it('first Back focuses the active tab, Down returns to the same control, Back in the tab bar is a normal Back', () => {
      $('b4').focus();
      expect(handleSystemBack()).toBe(true);
      expect(focused()).toBe('t1');
      expect(handleSystemBack()).toBe(false); // second Back: history / leave the app
      key('ArrowDown'); expect(focused()).toBe('b4');
    });

    it('at the top of the screen, and on sub-screens, Back keeps its usual meaning', () => {
      $('top').focus();
      expect(handleSystemBack()).toBe(false);
      location.hash = '#/cinema/sub';
      $('b4').focus();
      expect(handleSystemBack()).toBe(false);
    });

    it('an open panel closes first', () => {
      $('m').insertAdjacentHTML('beforeend', '<dialog id="d" open><button id="dx">×</button></dialog>');
      place($('dx'), 300, 200, 40, 40);
      let cancelled = false;
      $('d').addEventListener('cancel', () => { cancelled = true; });
      $('dx').focus();
      expect(handleSystemBack()).toBe(true);
      expect(cancelled).toBe(true);
      expect(focused()).not.toBe('t1');
    });
  });

  it('a section is revealed whole: the rail title is not left under the top edge', () => {
    document.body.innerHTML = `<main id="m"><button id="first">hero</button><section data-nav-section id="s"><h2>Movies</h2><div class="nx-rail" data-nav-zone="rail"><div><button id="c">c</button></div></div></section><button id="above">a</button></main>`;
    const main = $('m');
    let top = 0;
    Object.defineProperty(main, 'scrollTop', { get: () => top, set: (v: number) => { top = v; }, configurable: true });
    place(main, 0, 60, 900, 480);
    place($('s'), 0, 20, 900, 260); // section top 40 px above main's top edge
    place(document.querySelector('.nx-rail'), 0, 60, 900, 220);
    place($('c'), 0, 66, 150, 200);
    place($('above'), 0, 600, 100, 40);
    place($('first'), 0, -400, 100, 40);
    main.scrollTop = 500;
    uninstall = installRemoteNavigation(main);
    $('above').focus();
    key('ArrowUp');
    expect(focused()).toBe('c');
    expect(main.scrollTop).toBe(500 - (60 - 20) - 16); // section top + margin below the header
  });
});
