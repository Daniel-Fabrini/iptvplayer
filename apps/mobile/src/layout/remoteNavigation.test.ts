import { installRemoteNavigation } from './remoteNavigation';

/** jsdom has no layout: give elements explicit rectangles. */
function place(el: Element, x: number, y: number, w = 100, h = 50) {
  (el as HTMLElement).getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
}
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('remote navigation', () => {
  let main: HTMLElement;
  let uninstall: () => void;
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="m"><div class="sticky-top"><button id="search">S</button></div>
        <div class="poster-grid">${Array.from({ length: 7 }, (_, i) => `<button class="nx-card" id="p${i}">${i}</button>`).join('')}</div>
      </main>
      <nav class="nx-tabbar"><a href="#/home" id="tab">Home</a></nav>`;
    main = document.getElementById('m')!;
    place(main, 0, 0, 300, 500);
    place(document.querySelector('.sticky-top')!, 0, 0, 300, 60);
    place(document.getElementById('search')!, 0, 10, 300, 40);
    for (let i = 0; i < 7; i++) place(document.getElementById(`p${i}`)!, (i % 3) * 100, 70 + Math.floor(i / 3) * 120, 100, 110);
    place(document.getElementById('tab')!, 0, 510, 100, 40);
    uninstall = installRemoteNavigation(main);
  });
  afterEach(() => uninstall());

  it('first arrow press focuses the first visible control of the screen, not the tab bar (Android shell / TV)', () => {
    key('ArrowDown');
    expect(document.activeElement).toBe(document.body); // desktop browser: arrows keep scrolling the page
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    try {
      key('ArrowDown');
      expect(document.activeElement?.id).toBe('search');
    } finally { delete window.NexusAndroid; }
  });

  it('moves through a poster grid by rows and columns, including a partial last row', () => {
    document.getElementById('p1')!.focus();
    key('ArrowDown'); expect(document.activeElement?.id).toBe('p4');
    key('ArrowDown'); expect(document.activeElement?.id).toBe('p6'); // partial row: last item
    key('ArrowUp'); expect(document.activeElement?.id).toBe('p3');
    key('ArrowRight'); expect(document.activeElement?.id).toBe('p4');
    key('ArrowRight'); key('ArrowRight'); expect(document.activeElement?.id).toBe('p5'); // stops at the row edge
  });

  it('Up from the tab bar returns to the last focused control of the screen', () => {
    document.getElementById('p4')!.focus();
    document.getElementById('tab')!.focus();
    key('ArrowUp');
    expect(document.activeElement?.id).toBe('p4');
  });

  it('does not interfere with typing or modified keys', () => {
    document.getElementById('p0')!.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
    expect(document.activeElement?.id).toBe('p0');
    key('Enter');
    expect(document.activeElement?.id).toBe('p0');
  });

  it('Down from the TV top navigation enters the screen', () => {
    document.body.insertAdjacentHTML('afterbegin', '<header class="nx-tv-topbar"><a href="#/live" id="top">Live TV</a></header>');
    place(document.getElementById('top')!, 0, -60, 100, 40);
    document.getElementById('top')!.focus();
    key('ArrowDown');
    expect(document.activeElement?.id).toBe('search');
  });

  it('a text field never traps the remote: Up/Down leave it, Left/Right only at the caret ends', () => {
    const sticky = document.querySelector('.sticky-top')!;
    sticky.innerHTML = '<input id="q" type="search" value="abc"><button id="guide">Guide</button>';
    place(document.getElementById('q')!, 0, 10, 200, 40);
    place(document.getElementById('guide')!, 210, 10, 90, 40);
    const q = document.getElementById('q') as HTMLInputElement;
    q.focus(); q.setSelectionRange(1, 1);
    key('ArrowRight'); expect(document.activeElement).toBe(q); // caret moves inside the text
    key('ArrowLeft'); expect(document.activeElement).toBe(q);
    q.setSelectionRange(3, 3);
    key('ArrowRight'); expect(document.activeElement?.id).toBe('guide');
    q.focus();
    key('ArrowDown'); expect(document.activeElement?.id).toBe('p0'); // nearest below, not the far tab bar
    q.focus();
    key('ArrowUp'); expect(document.activeElement).toBe(q); // nothing above: stays (default handling)
  });

  it('leaving a text field inside a dialog stays inside the dialog', () => {
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="d"><input id="pin" type="password"><button id="ok">OK</button></div>');
    place(document.getElementById('pin')!, 0, 200, 100, 40);
    place(document.getElementById('ok')!, 0, 260, 100, 40);
    document.getElementById('pin')!.focus();
    key('ArrowDown'); expect(document.activeElement?.id).toBe('ok');
    document.getElementById('pin')!.focus();
    key('ArrowUp'); expect(document.activeElement?.id).toBe('pin'); // the screen behind the dialog is not a target
  });

  it('a closed <details> exposes only its summary: hidden fields never swallow Down (Add source submit reachable)', () => {
    main.insertAdjacentHTML('beforeend', `<form>
      <details id="more"><summary id="sum">More</summary><input id="guide"><input id="country"></details>
      <label><input type="checkbox" id="declare"></label>
      <button type="submit" id="submit">Add</button></form>`);
    place(document.getElementById('sum')!, 0, 300, 300, 22);
    place(document.getElementById('guide')!, 0, 330, 300, 40); // Chromium still lays out closed details content
    place(document.getElementById('country')!, 0, 380, 300, 40);
    place(document.getElementById('declare')!, 0, 340, 300, 22);
    place(document.getElementById('submit')!, 0, 372, 300, 50);
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    try {
      document.getElementById('declare')!.focus();
      key('ArrowDown'); expect(document.activeElement?.id).toBe('submit');
      key('ArrowUp'); expect(document.activeElement?.id).toBe('declare');
      key('ArrowUp'); expect(document.activeElement?.id).toBe('sum'); // summary is a stop of its own
      (document.getElementById('more') as HTMLDetailsElement).open = true;
      document.getElementById('sum')!.focus();
      key('ArrowDown'); expect(document.activeElement?.id).toBe('guide');
    } finally { delete window.NexusAndroid; }
  });
});

/** The 12 remote-control scenarios of docs/tv-navigation.md, on a Home-like layout with a TV top navigation. */
describe('spatial navigation architecture (remote active)', () => {
  let main: HTMLElement;
  let uninstall: () => void;
  const press = (k: string) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return e;
  };
  const id = () => document.activeElement?.id;
  beforeEach(() => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    location.hash = '#/home';
    document.body.innerHTML = `
      <header class="nx-tv-topbar" data-nav-zone="topbar"><a href="#/home" id="t0" class="is-active" aria-current="page">Home</a><a href="#/live" id="t1">Live</a><a href="#/cinema" id="t2">Cinema</a></header>
      <main id="m" data-nav-zone="main">
        <section><button id="play" data-nav-primary>Play</button><button id="fav">Fav</button></section>
        <p id="text">Favourite channels: none yet (no controls here)</p>
        <div class="nx-rail" data-nav-zone="rail" id="rail">${[0, 1, 2, 3, 4].map((i) => `<button id="r${i}">${i}</button>`).join('')}</div>
        <div class="poster-grid" data-nav-zone="grid">${[0, 1, 2, 3, 4, 5].map((i) => `<button class="nx-card" id="g${i}">${i}</button>`).join('')}</div>
      </main>`;
    main = document.getElementById('m')!;
    place(main, 0, 60, 1000, 480);
    place(document.getElementById('t0')!, 200, 10, 80, 40);
    place(document.getElementById('t1')!, 300, 10, 80, 40);
    place(document.getElementById('t2')!, 400, 10, 80, 40);
    place(document.querySelector('.nx-tv-topbar')!, 0, 0, 1000, 60);
    place(document.getElementById('play')!, 20, 300, 150, 50);
    place(document.getElementById('fav')!, 190, 300, 150, 50);
    place(document.getElementById('rail')!, 0, 700, 1000, 160);
    for (let i = 0; i < 5; i++) place(document.getElementById(`r${i}`)!, 20 + i * 220, 700, 200, 150);
    for (let i = 0; i < 6; i++) place(document.getElementById(`g${i}`)!, 20 + (i % 3) * 220, 900 + Math.floor(i / 3) * 200, 200, 180);
    uninstall = installRemoteNavigation(main);
  });
  afterEach(() => { uninstall(); delete window.NexusAndroid; });

  it('1. Down moves focus to the next control instead of scrolling the page', () => {
    document.getElementById('play')!.focus();
    const e = press('ArrowDown');
    expect(e.defaultPrevented).toBe(true); // the WebView never scrolls on its own
    expect(id()).toBe('r0'); // skips the text-only section
  });

  it('2. Up returns to where it came from', () => {
    document.getElementById('play')!.focus();
    press('ArrowDown'); press('ArrowUp');
    expect(id()).toBe('play');
  });

  it('3. Left/Right inside a rail stay in the rail and never reach the top navigation or change the route', () => {
    document.getElementById('r0')!.focus();
    press('ArrowRight'); press('ArrowRight');
    expect(id()).toBe('r2');
    press('ArrowLeft'); press('ArrowLeft'); press('ArrowLeft'); press('ArrowLeft');
    expect(id()).toBe('r0'); // stops at the rail's start
    expect(location.hash).toBe('#/home');
    document.getElementById('fav')!.focus();
    press('ArrowRight');
    expect(id()).toBe('fav'); // nothing to the right on that line: stays, the top navigation is not a target
  });

  it('4. the top navigation moves with Left/Right only when it has focus; Down enters content, Up from the first row returns', () => {
    document.getElementById('t0')!.focus();
    press('ArrowRight'); expect(id()).toBe('t1');
    press('ArrowDown'); expect(id()).toBe('play'); // primary control of the screen
    press('ArrowRight'); expect(id()).toBe('fav');
    press('ArrowUp'); expect(id()).toBe('t0'); // the active tab
    press('ArrowDown'); expect(id()).toBe('fav'); // remembered last control
  });

  it('5. a grid keeps the column on Up/Down', () => {
    document.getElementById('g1')!.focus();
    press('ArrowDown'); expect(id()).toBe('g4');
    press('ArrowUp'); expect(id()).toBe('g1');
  });

  it('6. Enter activates the focused element (and role=button elements without native activation)', () => {
    main.insertAdjacentHTML('beforeend', '<div role="button" tabindex="0" id="pseudo">x</div>');
    place(document.getElementById('pseudo')!, 20, 1400, 100, 40);
    const clicked = vi.fn();
    document.getElementById('pseudo')!.addEventListener('click', clicked);
    document.getElementById('pseudo')!.focus();
    const e = press('Enter');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('7. closing a dialog (Back) restores focus to the control that opened it', async () => {
    document.getElementById('fav')!.focus();
    document.body.insertAdjacentHTML('beforeend', '<dialog id="dlg" open><button id="d1">A</button><button id="d2">B</button></dialog>');
    place(document.getElementById('d1')!, 300, 200, 100, 40);
    place(document.getElementById('d2')!, 300, 260, 100, 40);
    press('ArrowDown'); // focus enters the dialog
    expect(id()).toBe('d1');
    press('ArrowDown'); expect(id()).toBe('d2');
    press('ArrowDown'); expect(id()).toBe('d2'); // trapped
    const dlg = document.getElementById('dlg') as HTMLDialogElement;
    (document.activeElement as HTMLElement).blur();
    dlg.removeAttribute('open');
    dlg.dispatchEvent(new Event('close'));
    await Promise.resolve();
    expect(id()).toBe('fav');
  });

  it('8. focus persists per screen: leaving to the top navigation and coming back restores it', () => {
    document.getElementById('r3')!.focus();
    document.getElementById('t2')!.focus();
    press('ArrowDown');
    expect(id()).toBe('r3');
  });

  it('9. scrolls only when the focused element is not fully visible', () => {
    main.scrollTop = 0;
    document.getElementById('t0')!.focus();
    press('ArrowDown'); // play is visible
    expect(main.scrollTop).toBe(0);
    press('ArrowDown'); // the rail (700..850) is below main's bottom (540)
    expect(main.scrollTop).toBeGreaterThan(0);
    const after = main.scrollTop;
    for (let i = 0; i < 5; i++) place(document.getElementById(`r${i}`)!, 20 + i * 220, 300, 200, 150); // jsdom: lay out the scrolled page
    press('ArrowRight'); // same row, already vertically visible
    expect(main.scrollTop).toBe(after);
  });

  it('10. a local handler claims a key with preventDefault and the global controller stands back (single handler)', () => {
    const grid = document.getElementById('rail')!;
    grid.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') e.preventDefault(); });
    document.getElementById('r0')!.focus();
    press('ArrowRight');
    expect(id()).toBe('r0');
    press('ArrowDown');
    expect(id()).toBe('g0');
  });

  it('11. every main screen region has reachable controls from the top navigation', () => {
    const seen = new Set<string>();
    document.getElementById('t0')!.focus();
    for (let i = 0; i < 12; i++) { press(i % 3 === 2 ? 'ArrowRight' : 'ArrowDown'); seen.add(id()!); }
    expect(seen.has('play')).toBe(true);
    expect([...seen].some((x) => x.startsWith('r'))).toBe(true);
    expect([...seen].some((x) => x.startsWith('g'))).toBe(true);
  });

  it('12. navigation keeps working after a dialog is opened and closed', () => {
    document.body.insertAdjacentHTML('beforeend', '<dialog id="dlg" open><button id="d1">A</button></dialog>');
    place(document.getElementById('d1')!, 300, 200, 100, 40);
    document.getElementById('d1')!.focus();
    document.getElementById('dlg')!.remove();
    document.getElementById('play')!.focus();
    press('ArrowDown'); expect(id()).toBe('r0');
    press('ArrowRight'); expect(id()).toBe('r1');
  });

  it('range inputs and selects keep Left/Right for their value', () => {
    main.insertAdjacentHTML('beforeend', '<input type="range" id="vol"><select id="sel"><option>a</option></select>');
    place(document.getElementById('vol')!, 20, 1400, 200, 30);
    document.getElementById('vol')!.focus();
    expect(press('ArrowRight').defaultPrevented).toBe(false);
    expect(press('ArrowDown').defaultPrevented).toBe(true);
    document.getElementById('sel')!.focus();
    expect(press('ArrowRight').defaultPrevented).toBe(true); // remote: a closed select does not trap the D-pad
  });
});

describe('remote navigation: controls that cannot take focus', () => {
  it('skips controls inside a disabled fieldset (no trap: Down reaches the control below them)', () => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    document.body.innerHTML = `
      <main id="m"><button id="back">Back</button>
        <fieldset disabled><button id="opt1">Option</button><button id="opt2">Option 2</button></fieldset>
        <button id="after">After</button>
      </main>`;
    const main = document.getElementById('m')!;
    place(main, 0, 0, 300, 600);
    place(document.getElementById('back')!, 0, 0, 100, 40);
    place(document.getElementById('opt1')!, 0, 60, 100, 40);
    place(document.getElementById('opt2')!, 0, 120, 100, 40);
    place(document.getElementById('after')!, 0, 200, 100, 40);
    const uninstall = installRemoteNavigation(main);
    try {
      document.getElementById('back')!.focus();
      key('ArrowDown');
      expect(document.activeElement?.id).toBe('after');
    } finally { uninstall(); delete window.NexusAndroid; }
  });
});

describe('remote navigation: Home hero and rails (entry blocks)', () => {
  let uninstall: () => void;
  beforeEach(() => {
    window.NexusAndroid = { play: () => true, version: () => 'test' };
    document.body.innerHTML = `
      <header class="nx-tv-topbar" data-nav-zone="topbar"><a href="#/home" id="tab" aria-current="page">For you</a><a href="#/live" id="tab2">Live</a></header>
      <main id="m">
        <section id="hero" data-nav-entry data-nav-scroll-top>
          <button id="play" data-nav-primary data-nav-entry-target>Play</button><button id="fav">Favourite</button><button id="info">Details</button>
          <div id="dots" data-nav-entry><button id="d0">1</button><button id="d1" data-nav-entry-target aria-current="true">2</button><button id="d2">3</button></div>
        </section>
        <section data-nav-section><div class="nx-rail" data-nav-zone="rail" id="rail">${Array.from({ length: 6 }, (_, i) => `<button class="nx-card" id="c${i}">${i}</button>`).join('')}</div></section>
      </main>`;
    const main = document.getElementById('m')!;
    place(document.querySelector('header')!, 0, 0, 1000, 60);
    place(document.getElementById('tab')!, 300, 10, 100, 40);
    place(document.getElementById('tab2')!, 400, 10, 100, 40);
    place(main, 0, 60, 1000, 480);
    place(document.getElementById('hero')!, 0, 60, 1000, 300);
    place(document.getElementById('play')!, 30, 290, 140, 48);
    place(document.getElementById('fav')!, 180, 290, 140, 48);
    place(document.getElementById('info')!, 330, 290, 140, 48);
    place(document.getElementById('dots')!, 860, 290, 120, 48);
    for (let i = 0; i < 3; i++) place(document.getElementById(`d${i}`)!, 860 + i * 40, 294, 36, 40);
    place(document.getElementById('rail')!, 0, 400, 1000, 140);
    for (let i = 0; i < 6; i++) place(document.getElementById(`c${i}`)!, 30 + i * 170, 410, 150, 120);
    uninstall = installRemoteNavigation(main);
  });
  afterEach(() => { uninstall(); delete window.NexusAndroid; });

  it('Up from any card of the first rail lands on Play, never on the nearest indicator', () => {
    document.getElementById('c5')!.focus(); // right under the indicators
    key('ArrowUp');
    expect(document.activeElement?.id).toBe('play');
  });

  it('Down from the hero enters the rail; Up from the hero reaches the header\'s current tab', () => {
    document.getElementById('fav')!.focus();
    key('ArrowDown');
    expect(document.activeElement?.closest('#rail')).not.toBeNull();
    document.getElementById('play')!.focus();
    key('ArrowUp');
    expect(document.activeElement?.id).toBe('tab');
  });

  it('Left/Right on the actions never change the slide; Right from the last action lands on the current indicator', () => {
    document.getElementById('play')!.focus();
    key('ArrowRight'); expect(document.activeElement?.id).toBe('fav');
    key('ArrowRight'); expect(document.activeElement?.id).toBe('info');
    key('ArrowRight'); expect(document.activeElement?.id).toBe('d1'); // the current one, not the first
    key('ArrowRight'); expect(document.activeElement?.id).toBe('d2');
    key('ArrowLeft'); key('ArrowLeft'); expect(document.activeElement?.id).toBe('d0');
    key('ArrowLeft'); expect(document.activeElement?.id).toBe('info');
  });
});
