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
});
