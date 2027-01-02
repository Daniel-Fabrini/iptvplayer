import { prewarmStream, type NativePreviewRequest, type NexusAndroidBridge } from '../../native/bridge';
import { isIncognito } from '../../state/incognito';

/**
 * Live TV channel preview (docs/tv-navigation.md, "Pré-visualização"): a preview (with sound, mutable) of one channel without
 * leaving the list. The video is a native Media3 player that the Android shell places over the WebView at the
 * rect this page reports (PreviewPlayer.kt); in a browser there is no video, only the channel's logo and guide.
 *
 * - Phone ("tap"): the first tap on a card previews it, a second tap on the same card (or on the preview)
 *   opens the full-screen player.
 * - TV ("focus"): the preview starts once focus has rested on a channel for FOCUS_DELAY_MS; fast scrolling
 *   loads nothing. OK opens the full-screen player at once.
 *
 * Only one preview exists. It is stopped BEFORE the full-screen player opens (providers that allow a single
 * connection), when leaving the screen, and when the setting is off. Locked channels never preview.
 */

export const FOCUS_DELAY_MS = 1000;

export type PreviewInteraction = 'tap' | 'focus';
/** idle: nothing chosen yet (TV: focus not settled); fallback: no native video here (browser). */
export type PreviewStatus = 'idle' | 'loading' | 'playing' | 'error' | 'stopped' | 'locked' | 'fallback';

export interface PreviewChannel {
  key: string;
  name: string;
  url: string;
  /** Needs the parental PIN: never previewed. */
  locked: boolean;
}

export interface PreviewSnapshot<C extends PreviewChannel = PreviewChannel> {
  channel: C | null;
  status: PreviewStatus;
  /** Native error key (denied, notFound, unsupported, network, server, offline, other). Never a raw code. */
  error?: string;
  muted: boolean;
}

/** True when the Android shell can show a native preview. */
export function previewSupported(bridge: NexusAndroidBridge | undefined): boolean {
  try { return !!bridge?.previewStart && bridge.previewSupported?.() === true; } catch { return false; }
}

type Timer = ReturnType<typeof setTimeout>;

export interface PreviewControllerOptions<C extends PreviewChannel> {
  bridge?: NexusAndroidBridge;
  enabled: boolean;
  /** Builds the native request (headers, programme…) for a channel. */
  request: (c: C, muted: boolean) => NativePreviewRequest;
  /** Opens the full-screen player (the normal play path: PIN, zapping list…). */
  openFullscreen: (c: C) => void;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
}

export class PreviewController<C extends PreviewChannel = PreviewChannel> {
  // With sound by default; the viewer can mute it (previewMute). The shell releases it in the background.
  private snap: PreviewSnapshot<C> = { channel: null, status: 'idle', muted: false };
  private listeners = new Set<() => void>();
  private timer: Timer | undefined;
  /** A native preview may be running (previewStop needed). */
  private running = false;
  private readonly native: boolean;

  constructor(private opts: PreviewControllerOptions<C>) {
    this.native = previewSupported(opts.bridge);
  }

  get = (): PreviewSnapshot<C> => this.snap;
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  get enabled(): boolean { return this.opts.enabled; }
  get hasNative(): boolean { return this.native; }

  private set(patch: Partial<PreviewSnapshot<C>>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Phone: first tap previews, a second tap on the same channel opens it. Disabled → opens at once. */
  tap(c: C): 'preview' | 'fullscreen' {
    this.prewarm(c);
    if (!this.opts.enabled || this.snap.channel?.key === c.key) { this.open(c); return 'fullscreen'; }
    this.select(c);
    return 'preview';
  }

  /** TV: focus rested on a channel. Shows its guide now; the video only after FOCUS_DELAY_MS without moving. */
  focus(c: C): void {
    // The servers' names are looked up at once (DNS only, never a stream connection), before the preview or OK.
    this.prewarm(c);
    if (!this.opts.enabled || this.snap.channel?.key === c.key) return;
    this.cancelTimer();
    this.stopNative();
    this.set({ channel: c, status: 'idle', error: undefined });
    const set = this.opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = set(() => { this.timer = undefined; if (this.snap.channel?.key === c.key) this.select(c); }, FOCUS_DELAY_MS);
  }

  /** Starts the preview of a channel now (also "retry" after an error or a pause). */
  select(c: C): void {
    if (!this.opts.enabled) return;
    this.cancelTimer();
    if (c.locked) { this.stopNative(); this.set({ channel: c, status: 'locked', error: undefined }); return; }
    if (!this.native) { this.set({ channel: c, status: 'fallback', error: undefined }); return; }
    let ok = false;
    const request: NativePreviewRequest = { ...this.opts.request(c, this.snap.muted), ...(isIncognito() ? { incognito: true } : {}) };
    try { ok = this.opts.bridge!.previewStart!(JSON.stringify(request)); } catch { ok = false; }
    this.running = ok;
    this.set({ channel: c, status: ok ? 'loading' : 'error', error: ok ? undefined : 'unsupported' });
  }

  /** Full screen for the previewed channel (or `c`): the preview is released first. */
  open(c: C | null = this.snap.channel): void {
    if (!c) return;
    // The same channel: hand the native player over (no second load); any other: release it.
    if (c.key === this.snap.channel?.key) this.handoffNative();
    this.stop();
    this.opts.openFullscreen(c);
  }

  toggleMute(): void {
    const muted = !this.snap.muted;
    if (this.running) { try { this.opts.bridge?.previewMute?.(muted); } catch { /* older shell */ } }
    this.set({ muted });
  }

  /** Releases the preview and forgets the channel. */
  stop(): void {
    this.cancelTimer();
    this.stopNative();
    if (this.snap.channel || this.snap.status !== 'idle') this.set({ channel: null, status: 'idle', error: undefined });
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.opts.enabled) return;
    this.opts = { ...this.opts, enabled };
    if (!enabled) this.stop();
    else this.listeners.forEach((l) => l());
  }

  /** window.__nexusPreview from the shell. Events for another channel (a late answer) are ignored. */
  receive(json: string): boolean {
    let o: unknown;
    try { o = JSON.parse(json); } catch { return false; }
    const { key, state, error, event } = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
    if (typeof key !== 'string' || key !== this.snap.channel?.key) return false;
    if (event === 'open') { this.open(); return true; }
    const active = this.snap.status === 'loading' || this.snap.status === 'playing';
    if (state === 'loading' && active) this.set({ status: 'loading' });
    else if (state === 'playing' && active) this.set({ status: 'playing' });
    else if (state === 'error' && active) { this.running = false; this.set({ status: 'error', error: typeof error === 'string' ? error.slice(0, 32) : 'other' }); }
    // Released by the shell (app in the background): show "resume" instead of a frozen box.
    else if (state === 'idle' && active) { this.running = false; this.set({ status: 'stopped' }); }
    else return false;
    return true;
  }

  dispose(): void { this.stop(); this.listeners.clear(); }

  private prewarm(c: C) {
    if (this.native && !c.locked) prewarmStream(c.key, c.url, this.opts.bridge);
  }

  private cancelTimer() {
    if (this.timer !== undefined) (this.opts.clearTimer ?? clearTimeout)(this.timer);
    this.timer = undefined;
  }

  private handoffNative() {
    if (!this.running) return;
    const b = this.opts.bridge;
    if (!b?.previewHandoff) return;
    let ok = false;
    try { ok = b.previewHandoff(); } catch { ok = false; }
    if (ok) this.running = false;
  }

  private stopNative() {
    if (!this.running) return;
    this.running = false;
    try { this.opts.bridge?.previewStop?.(); } catch { /* older shell */ }
  }
}

export interface PreviewRect { x: number; y: number; w: number; h: number; visible: boolean }

/**
 * Where the native preview goes, in WebView pixels. Hidden when the box is not laid out, is entirely
 * outside the viewport, the page is hidden, or any dialog (sheet, menu, PIN…) is open: the native view is
 * drawn above the page and would cover it.
 */
export function previewRect(el: Element | null, doc: Document = document, win: Window = window): PreviewRect {
  const hidden = { x: 0, y: 0, w: 0, h: 0, visible: false };
  if (!el || !el.isConnected) return hidden;
  const r = el.getBoundingClientRect();
  const dpr = win.devicePixelRatio || 1;
  const rect = { x: r.left * dpr, y: r.top * dpr, w: r.width * dpr, h: r.height * dpr };
  const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < win.innerHeight && r.left < win.innerWidth;
  const covered = !!doc.querySelector('dialog[open]') || doc.visibilityState === 'hidden';
  // The native view is drawn above the whole page: if the box reaches under the app header or the bottom tab bar,
  // the video would cover them, so it is hidden until the box is clear of both.
  const overlaps = (sel: string) => {
    const bar = doc.querySelector(sel);
    if (!bar) return false;
    const b = bar.getBoundingClientRect();
    return b.height > 0 && b.width > 0 && r.top < b.bottom - 1 && r.bottom > b.top + 1 && r.left < b.right && r.right > b.left;
  };
  const underBars = overlaps('header.app-header') || overlaps('.nx-tabbar');
  return { ...rect, visible: onScreen && !covered && !underBars };
}

/** Reports the rect to the shell at most once per animation frame, and only when it changed. */
export function rectReporter(bridge: NexusAndroidBridge | undefined, measure: () => PreviewRect,
  raf: (fn: () => void) => number = (fn) => requestAnimationFrame(fn), caf: (id: number) => void = (id) => cancelAnimationFrame(id)) {
  let pending: number | undefined;
  let last = '';
  const send = (r: PreviewRect) => {
    const sig = `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)},${r.visible}`;
    if (sig === last) return;
    last = sig;
    try { bridge?.previewRect?.(r.x, r.y, r.w, r.h, r.visible); } catch { /* older shell */ }
  };
  return {
    schedule() {
      if (pending !== undefined) return;
      pending = raf(() => { pending = undefined; send(measure()); });
    },
    /** Hides the native view now (leaving the screen). */
    hide() {
      if (pending !== undefined) caf(pending);
      pending = undefined;
      send({ x: 0, y: 0, w: 0, h: 0, visible: false });
    },
  };
}
