import { installRemoteNavigation } from './remoteNavigation';

/**
 * `data-nav-snap` (the Movies / Series details pages): the top edge of the screen, right under the app header, never
 * cuts one of the page's blocks in half. jsdom has no layout: every element gets a rectangle in page coordinates that
 * moves with `main.scrollTop` (main is 480 px tall, under a 60 px header).
 */
const HEADER = 60, VIEW = 480, ROW = 100, ROWS = 8;
const $ = (id: string) => document.getElementById(id)!;
const focused = () => document.activeElement?.id;
const press = (k: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

/** Page blocks (page y, height): title, actions, "Episodes" title + seasons, eight episode rows, photos. */
const BLOCKS: [string, number, number][] = [
  ['title', 20, 80], ['actions', 120, 50], ['head', 200, 80],
  ...Array.from({ length: ROWS }, (_, i) => [`row${i}`, 300 + i * ROW, ROW] as [string, number, number]),
  ['photos', 1130, 170],
];

function build(snap: boolean, pageHeight = 1340) {
  const s = snap ? ' data-nav-snap=""' : '';
  document.body.innerHTML = `
    <header class="nx-tv-topbar" data-nav-zone="topbar"><a href="#/series" id="tab">Series</a></header>
    <main id="m" data-nav-zone="main">
      <article id="page"${s}>
        <div id="art" style="position: absolute"></div>
        <div id="top"${s}>
          <h1 id="title">Title</h1>
          <div id="actions" data-nav-scroll-top=""><button id="play" data-nav-primary="">Play</button></div>
        </div>
        <section id="episodes"${s}>
          <div id="head" data-nav-section=""><h2>Episodes</h2>
            <div class="nx-rail" data-nav-zone="rail" data-nav-entry="" id="pills"><button id="s1" data-nav-entry-target="">Season 1</button></div>
          </div>
          <ol id="list" data-nav-zone="grid"${s}>${Array.from({ length: ROWS }, (_, i) => `<li id="row${i}"><button class="ep" id="ep${i}">E${i + 1}</button></li>`).join('')}</ol>
        </section>
        <section id="photos" data-nav-section=""><div class="nx-rail" data-nav-zone="rail" id="photo-rail"><button id="ph0">Photo</button></div></section>
      </article>
    </main>`;
  const main = $('m');
  let scroll = 0;
  const extra = () => parseFloat($('page').style.paddingBottom || '0') || 0; // room the page may add at its end
  Object.defineProperty(main, 'clientHeight', { configurable: true, get: () => VIEW });
  Object.defineProperty(main, 'scrollHeight', { configurable: true, get: () => pageHeight + extra() });
  Object.defineProperty(main, 'scrollTop', { configurable: true, get: () => scroll, set: (v: number) => { scroll = Math.max(0, Math.min(main.scrollHeight - VIEW, v)); } });
  const fixed = (el: Element, x: number, y: number, w: number, h: number) => {
    (el as HTMLElement).getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
  };
  const place = (id: string, x: number, pageY: number, w: number, h: number) => {
    $(id).getBoundingClientRect = () => {
      const y = HEADER + pageY - scroll;
      return { x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) } as DOMRect;
    };
  };
  fixed(main, 0, HEADER, 1000, VIEW);
  fixed($('tab'), 400, 10, 100, 40);
  place('art', 0, 0, 1000, VIEW);
  for (const [id, y, h] of BLOCKS) place(id, 0, y, 1000, h);
  place('play', 20, 120, 150, 50);
  place('pills', 0, 240, 1000, 40); place('s1', 20, 240, 120, 40);
  place('list', 0, 300, 1000, ROWS * ROW);
  for (let i = 0; i < ROWS; i++) place(`ep${i}`, 20, 302 + i * ROW, 600, ROW - 4);
  place('photo-rail', 0, 1170, 1000, 120); place('ph0', 20, 1170, 300, 120);
  return main;
}

/** Blocks the top edge of main cuts in half (part above it, part below). */
function cutAtTop(): string[] {
  return BLOCKS.map(([id]) => id).filter((id) => { const r = $(id).getBoundingClientRect(); return r.top < HEADER - 0.5 && r.bottom > HEADER + 0.5; });
}
const fullyShown = (id: string) => { const r = $(id).getBoundingClientRect(); return r.top >= HEADER - 0.5 && r.bottom <= HEADER + VIEW + 0.5; };

describe('remote navigation: data-nav-snap pages keep their blocks clear of the app header', () => {
  let uninstall: (() => void) | undefined;
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { uninstall?.(); uninstall = undefined; delete window.NexusAndroid; document.body.innerHTML = ''; });

  it('Down from the actions to the photos: no block is ever cut under the header, focus always shown whole', () => {
    const main = build(true);
    uninstall = installRemoteNavigation(main);
    $('play').focus();
    const path: string[] = [];
    for (let i = 0; i < ROWS + 2; i++) {
      press('ArrowDown');
      path.push(focused()!);
      expect(cutAtTop()).toEqual([]);
      expect(fullyShown(focused()!)).toBe(true);
    }
    expect(path).toEqual(['s1', ...Array.from({ length: ROWS }, (_, i) => `ep${i}`), 'ph0']);
  });

  it('the "Episodes" title and the seasons stay whole while the first rows have focus, then scroll away entirely', () => {
    const main = build(true);
    uninstall = installRemoteNavigation(main);
    $('play').focus();
    press('ArrowDown'); press('ArrowDown'); // seasons, first episode
    expect(focused()).toBe('ep0');
    expect(fullyShown('head')).toBe(true);
    press('ArrowDown'); press('ArrowDown'); press('ArrowDown'); press('ArrowDown'); // deeper: E5
    expect(focused()).toBe('ep4');
    expect($('head').getBoundingClientRect().bottom).toBeLessThanOrEqual(HEADER); // above the edge, not sliced
    expect(cutAtTop()).toEqual([]);
  });

  it('Up keeps the block above the focused one in view: back on the first episode the title and seasons are whole again', () => {
    const main = build(true);
    uninstall = installRemoteNavigation(main);
    $('ep5').focus();
    main.scrollTop = 700; // E5 and E6 at the top (page 700..900)
    for (let i = 4; i >= 0; i--) {
      press('ArrowUp');
      expect(focused()).toBe(`ep${i}`);
      expect(cutAtTop()).toEqual([]);
      // Never against the header: what is above the focused row (the row before it, or the title) is shown whole.
      expect(fullyShown(i > 0 ? `row${i - 1}` : 'head')).toBe(true);
    }
    press('ArrowUp');
    expect(focused()).toBe('s1');
    expect(fullyShown('head')).toBe(true);
    expect(cutAtTop()).toEqual([]);
  });

  it('a page too short for its last block to come up whole gains the missing room at its end', () => {
    const main = build(true);
    uninstall = installRemoteNavigation(main);
    $('ep7').focus();
    main.scrollTop = 660; // the last row at the bottom of the screen
    press('ArrowDown');
    expect(focused()).toBe('ph0');
    expect(cutAtTop()).toEqual([]);
    expect(fullyShown('photos')).toBe(true);
    expect(main.scrollTop).toBe(900); // the row above the photos (page 800..900) scrolled away whole
    expect($('page').style.paddingBottom).toBe('40px'); // 1340 + 40 - 480 = 900
  });

  it('without data-nav-snap the reveal is unchanged: the smallest scroll, even if it cuts a block', () => {
    const main = build(false);
    uninstall = installRemoteNavigation(main);
    $('ep2').focus();
    main.scrollTop = 0;
    press('ArrowDown'); // E4 (page 600..700): its bottom brought to the bottom edge
    expect(focused()).toBe('ep3');
    expect(main.scrollTop).toBe(700 - VIEW);
    expect(cutAtTop()).toEqual(['head']);
    expect($('page').style.paddingBottom).toBe('');
  });
});
