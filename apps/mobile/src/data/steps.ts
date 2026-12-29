/**
 * Stepped computations: a pass over the whole catalogue written once as a generator that pauses (yields) every
 * `slice` titles, so it can run either at once (`runSteps`, what screens do while rendering) or spread over idle
 * moments (data/idle `runStepsInSlices`, what is computed ahead of a screen's first visit). Same code, same result.
 */

/** Titles handled between two pauses when a computation runs in slices (about 1–3 ms each on a TV box). */
export const SLICE = 400;

/** Runs a stepped computation to its end at once. */
export function runSteps<T>(steps: Generator<unknown, T, void>): T {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/** A pause counter: `tick()` is true every `slice` calls (never when `slice` is 0). */
export function pacer(slice: number): { tick(): boolean } {
  let n = 0;
  return { tick: () => (slice > 0 && ++n >= slice ? ((n = 0), true) : false) };
}

/** `list.filter(keep)`, pausing every `slice` items. */
export function* filterSteps<T>(list: readonly T[], keep: (x: T) => boolean, slice: number): Generator<void, T[], void> {
  const pause = pacer(slice);
  const out: T[] = [];
  for (const x of list) {
    if (pause.tick()) yield;
    if (keep(x)) out.push(x);
  }
  return out;
}
