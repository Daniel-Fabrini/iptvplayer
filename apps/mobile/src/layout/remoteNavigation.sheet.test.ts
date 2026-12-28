import { installRemoteNavigation } from './remoteNavigation';

function place(el: Element | null, x: number, y: number, w = 100, h = 50) {
  (el as HTMLElement).getBoundingClientRect = () => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
}
function scrollBox(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
  el.style.overflowY = 'auto';
}
const $ = (id: string) => document.getElementById(id)!;
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const focused = () => document.activeElement?.id;

describe('remote navigation in a detail sheet (cast row, scroll fallback)', () => {
  let uninstall: (() => void) | undefined;
  beforeEach(() => { window.NexusAndroid = { play: () => true, version: () => 'test' }; });
  afterEach(() => { uninstall?.(); uninstall = undefined; delete window.NexusAndroid; document.body.innerHTML = ''; });

  function sheet(withCast: boolean) {
    document.body.innerHTML = `<main id="m"></main>
      <div role="dialog" id="d"><div id="body">
        <button id="close">X</button>
        <div data-nav-scroll-top=""><button id="play">Assistir</button><button id="back">Voltar</button></div>
        ${withCast ? '<section id="cast" role="group" tabindex="0" data-nav-scroll-stop="" aria-label="Elenco"><ul id="strip"><li>A</li></ul></section>' : ''}
      </div></div>`;
    place($('m'), 0, 0, 1920, 1080);
    place($('close'), 1800, 0, 60, 60); place($('play'), 100, 500, 200, 60); place($('back'), 320, 500, 200, 60);
    if (withCast) { place($('cast'), 100, 1000, 1200, 200); $('cast').scrollIntoView = () => {}; }
    scrollBox($('body'), 2000, 1000);
    uninstall = installRemoteNavigation($('m'));
  }

  it('Down from the last action focuses the cast row; Left/Right scroll it; Up returns to the actions and scrolls to the top', () => {
    sheet(true);
    $('play').focus();
    key('ArrowDown'); expect(focused()).toBe('cast');
    const strip = $('strip'); Object.defineProperty(strip, 'clientWidth', { value: 1000 });
    key('ArrowRight'); expect(focused()).toBe('cast'); expect(strip.scrollLeft).toBe(700);
    $('body').scrollTop = 600;
    key('ArrowUp'); expect(focused()).toBe('play'); expect($('body').scrollTop).toBe(0);
  });

  it('Down with nothing focusable below scrolls the sheet by ~70%; Up with nothing above scrolls it back', () => {
    sheet(false);
    $('play').focus();
    key('ArrowDown'); expect(focused()).toBe('play'); expect($('body').scrollTop).toBe(700);
    place($('close'), 1800, 600, 60, 60); // close is now beside, not above
    place($('play'), 100, 0, 200, 60); place($('back'), 320, 0, 200, 60);
    $('back').focus(); $('body').scrollTop = 700;
    key('ArrowUp'); expect($('body').scrollTop).toBe(0);
  });
});
