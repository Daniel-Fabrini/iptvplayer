import { describe, expect, it, vi } from 'vitest';
import type { NexusAndroidBridge } from '../../native/bridge';
import { FOCUS_DELAY_MS, PreviewController, previewRect, previewSupported, rectReporter, type PreviewChannel } from './preview';
import { endIncognito, setIncognito } from '../../state/incognito';
import { previewInteractionFor } from '../LiveTv';

const ch = (key: string, locked = false): PreviewChannel => ({ key, name: key.toUpperCase(), url: `http://x/${key}.ts`, locked });

function nativeBridge() {
  return {
    play: vi.fn(() => true), version: () => 't',
    previewSupported: () => true,
    previewStart: vi.fn((_json: string) => true),
    previewRect: vi.fn((..._a: unknown[]) => true),
    previewMute: vi.fn((_m: boolean) => true),
    previewStop: vi.fn(() => true),
  } satisfies NexusAndroidBridge;
}

function make(opts: { bridge?: NexusAndroidBridge; enabled?: boolean } = {}) {
  const openFullscreen = vi.fn();
  const ctl = new PreviewController({
    bridge: opts.bridge, enabled: opts.enabled ?? true, openFullscreen,
    request: (c, muted) => ({ key: c.key, title: c.name, url: c.url, muted }),
  });
  return { ctl, openFullscreen };
}

describe('preview support', () => {
  it('needs the shell methods', () => {
    expect(previewSupported(undefined)).toBe(false);
    expect(previewSupported({ play: () => true, version: () => 'old' })).toBe(false);
    expect(previewSupported(nativeBridge())).toBe(true);
    expect(previewSupported({ ...nativeBridge(), previewSupported: () => { throw new Error('x'); } })).toBe(false);
  });
});

describe('phone: tap / second tap', () => {
  it('first tap previews with sound, a second tap on the same card stops the preview BEFORE opening full screen', () => {
    const bridge = nativeBridge();
    const { ctl, openFullscreen } = make({ bridge });
    expect(ctl.tap(ch('a'))).toBe('preview');
    expect(bridge.previewStart).toHaveBeenCalledTimes(1);
    expect(JSON.parse(bridge.previewStart.mock.calls[0]![0])).toMatchObject({ key: 'a', muted: false });
    expect(ctl.get()).toMatchObject({ status: 'loading', channel: { key: 'a' } });
    // Another card replaces the preview.
    expect(ctl.tap(ch('b'))).toBe('preview');
    expect(ctl.get().channel?.key).toBe('b');
    const order: string[] = [];
    bridge.previewStop.mockImplementation(() => { order.push('stop'); return true; });
    openFullscreen.mockImplementation(() => order.push('open'));
    expect(ctl.tap(ch('b'))).toBe('fullscreen');
    expect(order).toEqual(['stop', 'open']);
    expect(openFullscreen).toHaveBeenCalledWith(expect.objectContaining({ key: 'b' }));
    expect(ctl.get()).toMatchObject({ channel: null, status: 'idle' });
  });

  it('tapping the preview (native "open" event) promotes it; events for another channel are ignored', () => {
    const bridge = nativeBridge();
    const { ctl, openFullscreen } = make({ bridge });
    ctl.tap(ch('a'));
    expect(ctl.receive(JSON.stringify({ key: 'zzz', event: 'open' }))).toBe(false);
    expect(ctl.receive(JSON.stringify({ key: 'a', event: 'open' }))).toBe(true);
    expect(bridge.previewStop).toHaveBeenCalled();
    expect(openFullscreen).toHaveBeenCalledTimes(1);
  });

  it('mute toggles the native player', () => {
    const bridge = nativeBridge();
    const { ctl } = make({ bridge });
    ctl.tap(ch('a'));
    ctl.toggleMute();
    expect(bridge.previewMute).toHaveBeenCalledWith(true);
    expect(ctl.get().muted).toBe(true);
    ctl.tap(ch('b'));
    expect(JSON.parse(bridge.previewStart.mock.calls[1]![0]).muted).toBe(true);
  });

  it('opening the previewed channel hands the native player over instead of stopping it (newer shells)', () => {
    const bridge = { ...nativeBridge(), previewHandoff: vi.fn(() => true) };
    const { ctl, openFullscreen } = make({ bridge });
    ctl.tap(ch('a'));
    expect(ctl.tap(ch('a'))).toBe('fullscreen');
    expect(bridge.previewHandoff).toHaveBeenCalledTimes(1);
    expect(bridge.previewStop).not.toHaveBeenCalled();
    expect(openFullscreen).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }));
    expect(ctl.get()).toMatchObject({ channel: null, status: 'idle' });
  });

  it('opening another channel than the previewed one releases the preview', () => {
    const bridge = { ...nativeBridge(), previewHandoff: vi.fn(() => true) };
    const { ctl } = make({ bridge });
    ctl.tap(ch('a'));
    ctl.open(ch('b'));
    expect(bridge.previewHandoff).not.toHaveBeenCalled();
    expect(bridge.previewStop).toHaveBeenCalledTimes(1);
  });
});

describe('native states', () => {
  it('loading → playing → error, and a release by the shell shows "stopped"; malformed input is refused', () => {
    const bridge = nativeBridge();
    const { ctl } = make({ bridge });
    ctl.tap(ch('a'));
    expect(ctl.receive(JSON.stringify({ key: 'a', state: 'playing' }))).toBe(true);
    expect(ctl.get().status).toBe('playing');
    expect(ctl.receive(JSON.stringify({ key: 'a', state: 'error', error: 'denied' }))).toBe(true);
    expect(ctl.get()).toMatchObject({ status: 'error', error: 'denied' });
    ctl.select(ch('a'));
    // An older shell may still send a raw diagnostic: it never reaches the snapshot (no Media3 code names in the UI).
    ctl.receive(JSON.stringify({ key: 'a', state: 'error', error: 'server', detail: 'ERROR_CODE_IO_BAD_HTTP_STATUS 503' }));
    expect(ctl.get()).toMatchObject({ status: 'error', error: 'server' });
    expect(JSON.stringify(ctl.get())).not.toContain('ERROR_CODE');
    // Retry.
    ctl.select(ch('a'));
    expect(ctl.get().status).toBe('loading');
    ctl.receive(JSON.stringify({ key: 'a', state: 'idle' }));
    expect(ctl.get().status).toBe('stopped');
    expect(ctl.receive('{oops')).toBe(false);
    expect(ctl.receive('null')).toBe(false);
  });

  it('a refused start is an error, not a spinner forever', () => {
    const bridge = nativeBridge();
    bridge.previewStart.mockReturnValue(false);
    const { ctl } = make({ bridge });
    ctl.tap(ch('a'));
    expect(ctl.get()).toMatchObject({ status: 'error', error: 'unsupported' });
    ctl.stop();
    expect(bridge.previewStop).not.toHaveBeenCalled();
  });
});

describe('locked channels and fallback', () => {
  it('never previews a locked channel; the second tap opens it (the player asks for the PIN)', () => {
    const bridge = nativeBridge();
    const { ctl, openFullscreen } = make({ bridge });
    ctl.tap(ch('kids', true));
    expect(bridge.previewStart).not.toHaveBeenCalled();
    expect(ctl.get().status).toBe('locked');
    ctl.tap(ch('kids', true));
    expect(openFullscreen).toHaveBeenCalledTimes(1);
  });

  it('without the native preview (browser) it shows the placeholder only', () => {
    const { ctl } = make({ bridge: { play: () => true, version: () => 'old' } });
    ctl.tap(ch('a'));
    expect(ctl.get().status).toBe('fallback');
    expect(ctl.hasNative).toBe(false);
  });
});

describe('setting off', () => {
  it('a tap opens full screen at once and focus does nothing; switching off stops a running preview', () => {
    const bridge = nativeBridge();
    const { ctl, openFullscreen } = make({ bridge, enabled: false });
    expect(ctl.tap(ch('a'))).toBe('fullscreen');
    expect(openFullscreen).toHaveBeenCalledTimes(1);
    ctl.focus(ch('a'));
    expect(ctl.get().channel).toBeNull();
    ctl.setEnabled(true);
    ctl.tap(ch('b'));
    ctl.setEnabled(false);
    expect(bridge.previewStop).toHaveBeenCalledTimes(1);
    expect(ctl.get()).toMatchObject({ channel: null, status: 'idle' });
  });
});

describe('TV: focus debounce', () => {
  it('loads nothing while focus moves fast; starts once focus rests FOCUS_DELAY_MS', () => {
    vi.useFakeTimers();
    try {
      const bridge = nativeBridge();
      const { ctl } = make({ bridge });
      for (const k of ['a', 'b', 'c', 'd']) { ctl.focus(ch(k)); vi.advanceTimersByTime(200); }
      expect(bridge.previewStart).not.toHaveBeenCalled();
      // The pane already shows the focused channel's guide.
      expect(ctl.get()).toMatchObject({ channel: { key: 'd' }, status: 'idle' });
      vi.advanceTimersByTime(FOCUS_DELAY_MS);
      expect(bridge.previewStart).toHaveBeenCalledTimes(1);
      expect(JSON.parse(bridge.previewStart.mock.calls[0]![0]).key).toBe('d');
      // Refocusing the same channel does not restart it; moving away stops it at once.
      ctl.focus(ch('d'));
      expect(bridge.previewStart).toHaveBeenCalledTimes(1);
      ctl.focus(ch('e'));
      expect(bridge.previewStop).toHaveBeenCalledTimes(1);
      // Leaving the screen before the delay: nothing starts.
      ctl.stop();
      vi.advanceTimersByTime(FOCUS_DELAY_MS * 2);
      expect(bridge.previewStart).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('OK opens full screen instantly, cancelling a pending preview', () => {
    vi.useFakeTimers();
    try {
      const bridge = nativeBridge();
      const { ctl, openFullscreen } = make({ bridge });
      ctl.focus(ch('a'));
      ctl.open(ch('a'));
      expect(openFullscreen).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(FOCUS_DELAY_MS * 2);
      expect(bridge.previewStart).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('interaction: remote / keyboard follows focus, touch taps', () => {
    expect(previewInteractionFor(true, 0)).toBe('focus');
    expect(previewInteractionFor(false, 0)).toBe('focus');
    expect(previewInteractionFor(false, 5)).toBe('tap');
    expect(previewInteractionFor(true, 5)).toBe('focus');
  });
});

describe('rect reporting', () => {
  const box = (r: Partial<DOMRect>) => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {}, ...r }) as DOMRect;
    return el;
  };
  const win = { devicePixelRatio: 2.25, innerWidth: 412, innerHeight: 915 } as Window;

  it('reports CSS rect × devicePixelRatio, hidden when offscreen, detached or under a dialog', () => {
    const el = box({ left: 16, top: 10, width: 380, height: 213.75, right: 396, bottom: 223.75 });
    expect(previewRect(el, document, win)).toEqual({ x: 36, y: 22.5, w: 855, h: 480.9375, visible: true });
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.appendChild(dialog);
    expect(previewRect(el, document, win).visible).toBe(false);
    dialog.remove();
    const above = box({ left: 16, top: -300, width: 380, height: 213, right: 396, bottom: -87 });
    expect(previewRect(above, document, win).visible).toBe(false);
    expect(previewRect(null, document, win).visible).toBe(false);
    el.remove();
    expect(previewRect(el, document, win).visible).toBe(false);
  });

  it('device test: hidden while the box reaches under the app header or the bottom tab bar (the video would cover them)', () => {
    const header = document.createElement('header');
    header.className = 'app-header';
    header.getBoundingClientRect = () => ({ left: 0, top: 0, width: 412, height: 60, right: 412, bottom: 60, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const tabbar = document.createElement('nav');
    tabbar.className = 'nx-tabbar';
    tabbar.getBoundingClientRect = () => ({ left: 0, top: 835, width: 412, height: 80, right: 412, bottom: 915, x: 0, y: 835, toJSON() {} }) as DOMRect;
    document.body.append(header, tabbar);
    try {
      expect(previewRect(box({ left: 16, top: 70, width: 380, height: 214, right: 396, bottom: 284 }), document, win).visible).toBe(true); // clear of both
      expect(previewRect(box({ left: 16, top: 30, width: 380, height: 214, right: 396, bottom: 244 }), document, win).visible).toBe(false); // under the header
      expect(previewRect(box({ left: 16, top: 700, width: 380, height: 214, right: 396, bottom: 914 }), document, win).visible).toBe(false); // under the tab bar
    } finally { header.remove(); tabbar.remove(); }
  });

  it('sends at most once per frame and only on change; hide() reports invisible', () => {
    const bridge = nativeBridge();
    const frames: (() => void)[] = [];
    let r = { x: 1, y: 2, w: 300, h: 169, visible: true };
    const rep = rectReporter(bridge, () => r, (fn) => { frames.push(fn); return frames.length; }, () => {});
    rep.schedule(); rep.schedule(); rep.schedule();
    expect(frames).toHaveLength(1);
    frames.shift()!();
    expect(bridge.previewRect).toHaveBeenCalledTimes(1);
    expect(bridge.previewRect).toHaveBeenLastCalledWith(1, 2, 300, 169, true);
    rep.schedule(); frames.shift()!();
    expect(bridge.previewRect).toHaveBeenCalledTimes(1); // unchanged
    r = { ...r, y: 40 };
    rep.schedule(); frames.shift()!();
    expect(bridge.previewRect).toHaveBeenCalledTimes(2);
    rep.hide();
    expect(bridge.previewRect).toHaveBeenLastCalledWith(0, 0, 0, 0, false);
  });
});

describe('faster starts', () => {
  it('focus and tap have the channel\'s server name looked up at once (DNS only), never for a locked channel', () => {
    const prewarm = vi.fn((_key: string, _url: string) => true);
    const bridge = { ...nativeBridge(), prewarm };
    const { ctl } = make({ bridge });
    ctl.focus(ch('a'));
    expect(prewarm).toHaveBeenCalledWith('a', 'http://x/a.ts');
    expect(bridge.previewStart).not.toHaveBeenCalled(); // the preview itself still waits for the focus to rest
    ctl.tap(ch('b'));
    expect(prewarm).toHaveBeenLastCalledWith('b', 'http://x/b.ts');
    prewarm.mockClear();
    ctl.focus(ch('c', true));
    expect(prewarm).not.toHaveBeenCalled();
    ctl.dispose();
  });

  it('an incognito preview tells the shell to remember nothing', () => {
    const bridge = nativeBridge();
    const { ctl } = make({ bridge });
    expect(setIncognito(true)).toBe(true);
    try {
      ctl.select(ch('a'));
      expect(JSON.parse(bridge.previewStart.mock.calls[0]![0])).toMatchObject({ key: 'a', incognito: true });
    } finally { endIncognito(); ctl.dispose(); }
    const { ctl: ctl2 } = make({ bridge });
    ctl2.select(ch('b'));
    expect(JSON.parse(bridge.previewStart.mock.calls[1]![0]).incognito).toBeUndefined();
    ctl2.dispose();
  });
});
