import { installRemoteNavigation } from './remoteNavigation';

/**
 * Live TV on a TV (Module 2): toolbar · categories (sidebar) · channel list that scrolls on its own · preview
 * hero (aside panel of actions). jsdom has no layout, so every element gets an explicit rectangle; rows follow
 * the list's own scroll offset.
 */
const ROW_H = 70;
const LIST_TOP = 130, LIST_H = 400;
let listScroll = 0;

function rect(x: number, y: number, w: number, h: number) {
  return { x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) } as DOMRect;
}
function place(el: Element, x: number, y: number, w: number, h: number) {
  (el as HTMLElement).getBoundingClientRect = () => rect(x, y, w, h);
}
const $ = (id: string) => document.getElementById(id)!;
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const focused = () => document.activeElement?.id;

describe('remote navigation: Live TV list, preview hero (aside) and toolbar', () => {
  let uninstall: () => void;
  beforeEach(() => {
    listScroll = 0;
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    const rows = Array.from({ length: 12 }, (_, i) => `<div class="vlist__row" id="r${i}"><div><button class="nx-channel__main" id="c${i}">Channel ${i}</button></div></div>`).join('');
    document.body.innerHTML = `
      <header class="nx-tv-topbar" data-nav-zone="topbar"><a href="#/home" id="home">Home</a><a href="#/live" id="tab" aria-current="page">Live</a></header>
      <main id="m">
        <div class="live-toolbar">
          <button id="search">Search</button><button id="country">Country</button>
          <button id="guide">TV guide</button><button id="bell">Reminders</button><button id="filters">Filters</button>
        </div>
        <aside data-nav-zone="sidebar" id="side"><button id="all" aria-pressed="true" class="is-active">All</button><button id="favs" aria-pressed="false">Favourites</button></aside>
        <section class="live-list" id="list" data-nav-remember style="overflow-y: auto"><div class="vlist" role="list" id="vlist">${rows}</div></section>
        <aside data-nav-zone="aside" id="hero">
          <button id="watch" data-nav-entry-target>Watch now</button><button id="fav">Favourite</button><button id="more">More</button>
          <button id="next">Next programme</button><button id="later">Later programme</button>
        </aside>
      </main>`;
    place(document.querySelector('header')!, 0, 0, 960, 60);
    place($('home'), 300, 10, 100, 40); place($('tab'), 410, 10, 100, 40);
    place($('m'), 0, 60, 960, 480);
    place($('search'), 230, 72, 110, 40); place($('country'), 350, 72, 130, 40);
    place($('guide'), 640, 72, 120, 40); place($('bell'), 770, 72, 40, 40); place($('filters'), 820, 72, 40, 40);
    place($('side'), 20, LIST_TOP, 190, LIST_H); place($('all'), 24, 134, 180, 40); place($('favs'), 24, 180, 180, 40);
    place($('list'), 220, LIST_TOP, 380, LIST_H);
    const list = $('list');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 12 * ROW_H });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => LIST_H });
    Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => listScroll, set: (v: number) => { listScroll = Math.max(0, Math.min(12 * ROW_H - LIST_H, v)); } });
    place($('vlist'), 220, LIST_TOP, 380, 12 * ROW_H);
    for (let i = 0; i < 12; i++) {
      for (const el of [$(`r${i}`), $(`c${i}`)]) (el as HTMLElement).getBoundingClientRect = () => rect(220, LIST_TOP + i * ROW_H - listScroll, 380, ROW_H);
    }
    place($('hero'), 620, LIST_TOP, 320, LIST_H);
    place($('watch'), 630, 330, 130, 40); place($('fav'), 770, 330, 44, 40); place($('more'), 822, 330, 44, 40);
    place($('next'), 630, 400, 300, 34); place($('later'), 630, 440, 300, 34);
    uninstall = installRemoteNavigation($('m'));
  });
  afterEach(() => { uninstall(); delete window.NexusAndroid; document.body.innerHTML = ''; });

  it('Right from a row enters the hero on "Watch now"; Left from the hero returns to that row, not the one beside it', () => {
    $('c1').focus();
    key('ArrowRight');
    expect(focused()).toBe('watch');
    key('ArrowRight'); expect(focused()).toBe('fav');
    key('ArrowRight'); expect(focused()).toBe('more');
    key('ArrowRight'); expect(focused()).toBe('more'); // the panel's edge: nothing beyond it
    key('ArrowLeft'); key('ArrowLeft'); expect(focused()).toBe('watch');
    key('ArrowLeft');
    expect(focused()).toBe('c1'); // geometry alone would pick c2/c3 (on the same line as the actions)
  });

  it('Up / Down move inside the hero, then Up leaves it for the toolbar above it (never a row of the list), then the tab', () => {
    $('c2').focus();
    key('ArrowRight'); expect(focused()).toBe('watch');
    key('ArrowDown'); expect(focused()).toBe('next');
    key('ArrowDown'); expect(focused()).toBe('later');
    key('ArrowDown'); expect(focused()).toBe('later');
    key('ArrowUp'); key('ArrowUp'); expect(focused()).toBe('watch');
    key('ArrowUp');
    expect(['guide', 'bell', 'filters']).toContain(focused());
    key('ArrowUp');
    expect(focused()).toBe('tab');
  });

  it('Down through the list scrolls the list panel only, keeping the focused row whole and half a row of what follows', () => {
    $('c0').focus();
    for (let i = 0; i < 6; i++) key('ArrowDown');
    expect(focused()).toBe('c6');
    const r = $('c6').getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(LIST_TOP);
    expect(r.bottom + ROW_H / 2).toBeLessThanOrEqual(LIST_TOP + LIST_H + 0.5);
    expect(listScroll).toBeGreaterThan(0);
    expect($('m').scrollTop).toBe(0);
    for (let i = 0; i < 6; i++) key('ArrowUp');
    expect(focused()).toBe('c0');
    expect(listScroll).toBe(0);
  });

  it('Up from the first row reaches the toolbar above the list; Down from the toolbar returns to the row the viewer left', () => {
    $('c0').focus();
    key('ArrowDown'); key('ArrowDown'); // c2
    key('ArrowUp'); key('ArrowUp'); key('ArrowUp');
    expect(['search', 'country']).toContain(focused());
    $('c3').focus();
    $('search').focus();
    key('ArrowDown');
    expect(focused()).toBe('c3'); // not the first row under the button
  });

  it('Left from a row reaches the active category; Right from the category returns to the same row', () => {
    $('c4').focus();
    key('ArrowLeft');
    expect(focused()).toBe('all');
    key('ArrowRight');
    expect(focused()).toBe('c4');
  });
});
