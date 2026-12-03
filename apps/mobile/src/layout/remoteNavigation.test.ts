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
});
