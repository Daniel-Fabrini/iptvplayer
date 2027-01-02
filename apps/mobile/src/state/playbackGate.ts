/**
 * Background work (automatic list / guide refresh) stays out of the way while a stream is starting:
 * the player marks each start, and the refresh scheduler waits until the window has passed.
 */
export const PLAYBACK_START_WINDOW_MS = 20_000;

let busyUntil = 0;

export const playbackGate = {
  /** A stream is being opened (in-app player or native player hand-off). */
  markStart(now = Date.now(), windowMs = PLAYBACK_START_WINDOW_MS) { busyUntil = Math.max(busyUntil, now + windowMs); },
  /** True while a playback start is in progress. */
  busy(now = Date.now()) { return now < busyUntil; },
  /** Remaining time of the window (0 when free). */
  remaining(now = Date.now()) { return Math.max(0, busyUntil - now); },
  reset() { busyUntil = 0; },
};

/** Resolves when the browser is idle (requestIdleCallback, bounded by `timeoutMs`), else on the next macrotask. */
export function whenIdle(timeoutMs = 2000): Promise<void> {
  return new Promise((resolve) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') ric(() => resolve(), { timeout: timeoutMs });
    else setTimeout(resolve, 0);
  });
}
