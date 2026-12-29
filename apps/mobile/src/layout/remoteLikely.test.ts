import { remoteLikely } from './remoteNavigation';

/**
 * Device test (test APK 3): inside the Android app the shell's bridge made phones "remote likely" — the TV search
 * keyboard on a phone, auto-focus on every screen, a hero that never turned. A touch screen is never a TV now.
 */
describe('remoteLikely', () => {
  const touch = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints');
  const media = window.matchMedia;
  const setTouch = (n: number) => Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => n });
  const setPointerNone = (on: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: on && q.includes('pointer: none'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  };
  afterEach(() => {
    delete (window as { NexusAndroid?: unknown }).NexusAndroid;
    window.matchMedia = media;
    if (touch) Object.defineProperty(navigator, 'maxTouchPoints', touch); else delete (navigator as { maxTouchPoints?: number }).maxTouchPoints;
  });

  it('a TV: the Android shell without a touch screen, or a WebView reporting pointer: none', () => {
    setTouch(0); setPointerNone(false);
    (window as { NexusAndroid?: unknown }).NexusAndroid = {};
    expect(remoteLikely()).toBe(true);
    delete (window as { NexusAndroid?: unknown }).NexusAndroid;
    setPointerNone(true);
    expect(remoteLikely()).toBe(true);
  });

  it('never a touch screen: the phone app (bridge present) or a phone WebView reporting pointer: none', () => {
    setTouch(5);
    (window as { NexusAndroid?: unknown }).NexusAndroid = {};
    setPointerNone(true);
    expect(remoteLikely()).toBe(false);
  });

  it('a desktop browser (no bridge, a mouse): not a remote', () => {
    setTouch(0); setPointerNone(false);
    expect(remoteLikely()).toBe(false);
  });
});
