import { installRemoteNavigation } from './remoteNavigation';

/**
 * Down with nothing focusable below scrolls the trailing text into view (About's credits): focus stays on the last
 * control, which may scroll out of view. Left / Right (nothing that way) then show that control again, so only the Down
 * that reveals the text ever leaves the focus where the viewer cannot see it. jsdom has no layout: rectangles in page
 * coordinates move with `main.scrollTop` (main is 480 px tall, under a 60 px header).
 */
const HEADER = 60, VIEW = 480, PAGE = 1500;
const $ = (id: string) => document.getElementById(id)!;
const press = (k: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

function build() {
  document.body.innerHTML = `
    <header class="nx-tv-topbar" data-nav-zone="topbar"><a href="#/settings" id="tab">Settings</a></header>
    <main id="m" data-nav-zone="main">
      <button id="back">Back</button>
      <p id="text">Long text</p>
      <button id="row">Open my sources</button>
      <p id="credits">Credits and licence text</p>
    </main>`;
  const main = $('m');
  let scroll = 0;
  Object.defineProperty(main, 'clientHeight', { configurable: true, get: () => VIEW });
  Object.defineProperty(main, 'scrollHeight', { configurable: true, get: () => PAGE });
  Object.defineProperty(main, 'scrollTop', { configurable: true, get: () => scroll, set: (v: number) => { scroll = Math.max(0, Math.min(PAGE - VIEW, v)); } });
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
  main.getBoundingClientRect = () => rect(0, HEADER, 1000, VIEW);
  $('tab').getBoundingClientRect = () => rect(400, 10, 100, 40);
  const place = (id: string, pageY: number, h: number) => { $(id).getBoundingClientRect = () => rect(20, HEADER + pageY - scroll, 700, h); };
  place('back', 10, 40); place('text', 60, 300); place('row', 400, 50); place('credits', 470, 1000);
  return main;
}
const shown = (id: string) => { const r = $(id).getBoundingClientRect(); return r.top >= HEADER - 0.5 && r.bottom <= HEADER + VIEW + 0.5; };

describe('remote navigation: a control parked out of view by trailing text', () => {
  let uninstall: (() => void) | undefined;
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { uninstall?.(); uninstall = undefined; delete window.NexusAndroid; document.body.innerHTML = ''; });

  it('Down scrolls the trailing text past the last control; Right / Left show the control again; Up still moves up', () => {
    const main = build();
    uninstall = installRemoteNavigation(main);
    $('row').focus();
    for (let i = 0; i < 4; i++) press('ArrowDown');
    expect(main.scrollTop).toBe(PAGE - VIEW); // the end of the page: every line of text was reachable
    expect(document.activeElement?.id).toBe('row');
    expect(shown('row')).toBe(false);
    press('ArrowRight');
    expect(document.activeElement?.id).toBe('row');
    expect(shown('row')).toBe(true);
    for (let i = 0; i < 4; i++) press('ArrowDown');
    expect(shown('row')).toBe(false);
    press('ArrowLeft');
    expect(shown('row')).toBe(true);
    press('ArrowUp');
    expect(document.activeElement?.id).toBe('back');
  });

  it('Left / Right on a control in view change nothing', () => {
    const main = build();
    uninstall = installRemoteNavigation(main);
    $('row').focus();
    main.scrollTop = 100;
    press('ArrowRight'); press('ArrowLeft');
    expect(main.scrollTop).toBe(100);
    expect(document.activeElement?.id).toBe('row');
  });
});
