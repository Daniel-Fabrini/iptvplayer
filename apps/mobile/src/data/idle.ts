import { useEffect, useState } from 'react';
import { hasSharedMemo, sharedValue, sharedValueSteps, type SharedValue } from './memo';

/**
 * Background work in small slices, never in one long task: work done ahead (gathering the catalogue at start-up,
 * the Movies and Series rails before their first visit) must never hold up the remote. `step` does a little work
 * (a few milliseconds) and says when it is finished; slices run in idle time (requestIdleCallback, within its
 * deadline) and stop for a moment after any key, touch or pointer input, so a press is answered first.
 */

/** No slice starts this soon after an input. */
export const INPUT_PAUSE_MS = 800;

let lastInput = Number.NEGATIVE_INFINITY;
let listening = false;
function listenForInput(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const note = () => { lastInput = performance.now(); };
  for (const type of ['keydown', 'pointerdown', 'touchstart', 'wheel']) window.addEventListener(type, note, { capture: true, passive: true });
}

export interface SliceOptions {
  /** Stops the work (the promise resolves false). */
  signal?: AbortSignal;
  /** Longest slice in ms (default 8: well inside a frame and an idle period). */
  sliceMs?: number;
  /**
   * false: slices follow each other through the task queue instead of waiting for idle time (a screen nobody
   * interacts with yet, such as the splash: done sooner, still in small slices that let it paint).
   */
  idle?: boolean;
  /** false: no pause after an input (the splash, where a key press has nothing to answer). */
  pauseOnInput?: boolean;
}

/**
 * Runs `fn` as the next task: a message on a channel, not setTimeout, whose chained calls the browser delays by 4 ms
 * each (dozens of slices in a row would lose a few hundred ms); setTimeout where there is no MessageChannel.
 */
const queued: (() => void)[] = [];
let channel: MessageChannel | undefined;
function nextTask(fn: () => void): void {
  if (typeof MessageChannel === 'undefined') { setTimeout(fn, 0); return; }
  if (!channel) { channel = new MessageChannel(); channel.port1.onmessage = () => queued.shift()?.(); }
  queued.push(fn);
  channel.port2.postMessage(0);
}

type IdleWindow = Window & { requestIdleCallback?: (cb: (d: { timeRemaining(): number; didTimeout: boolean }) => void, o?: { timeout: number }) => number };

/** Runs `step` until it returns true, in slices (see the module notes). Resolves true once finished, false if aborted. */
export function runInSlices(step: () => boolean, opts: SliceOptions = {}): Promise<boolean> {
  listenForInput();
  const sliceMs = opts.sliceMs ?? 8;
  const since = () => (opts.pauseOnInput === false ? Number.POSITIVE_INFINITY : performance.now() - lastInput);
  const ric = opts.idle !== false && typeof window !== 'undefined' ? (window as IdleWindow).requestIdleCallback : undefined;
  return new Promise((resolve) => {
    const schedule = () => {
      if (opts.signal?.aborted) { resolve(false); return; }
      const wait = INPUT_PAUSE_MS - since();
      if (wait > 0) { setTimeout(schedule, wait); return; }
      if (ric) ric((d) => run(d.didTimeout ? sliceMs : Math.min(sliceMs, d.timeRemaining())), { timeout: 2000 });
      else nextTask(() => run(sliceMs));
    };
    const run = (budget: number) => {
      if (opts.signal?.aborted) { resolve(false); return; }
      if (since() < INPUT_PAUSE_MS) { schedule(); return; }
      const start = performance.now();
      const end = start + Math.max(1, budget);
      let finished = false;
      do {
        if (step()) { finished = true; break; }
      } while (performance.now() < end);
      // A slice far over its budget is recorded (User Timing "nexus:long-slice"): visible in DevTools / perf runs.
      if (performance.now() - start > 30) { try { performance.measure('nexus:long-slice', { start, end: performance.now() }); } catch { /* no User Timing */ } }
      if (finished) resolve(true); else schedule();
    };
    schedule();
  });
}

/** Runs a generator (work that yields between small pieces) in slices; resolves with its result, or undefined if aborted. */
export async function runStepsInSlices<T>(steps: Generator<unknown, T, void>, opts: SliceOptions = {}): Promise<T | undefined> {
  let result: { value: T } | undefined;
  const done = await runInSlices(() => {
    const r = steps.next();
    if (r.done) { result = { value: r.value }; return true; }
    return false;
  }, opts);
  return done ? result?.value : undefined;
}

/**
 * A value kept across visits (data/memo), computed in idle slices when it is not kept yet: the screen renders without
 * it first (`ready` false) and again once it is there. For what is below the fold and needs a pass over the whole
 * catalogue (Home's recommendation rails). `ready` is true at once without a value to compute.
 */
export function useSlicedValue<T>(d: SharedValue<T> | undefined): { ready: boolean; value?: T } {
  const [, bump] = useState(0);
  const kept = !!d && hasSharedMemo(d.slot, d.deps);
  useEffect(() => {
    if (!d || hasSharedMemo(d.slot, d.deps)) return;
    const ctl = new AbortController();
    void runStepsInSlices(sharedValueSteps(d), { signal: ctl.signal }).then(() => { if (!ctl.signal.aborted) bump((n) => n + 1); });
    return () => ctl.abort();
  }, [d]);
  if (!d) return { ready: true };
  return kept ? { ready: true, value: sharedValue(d) } : { ready: false };
}
