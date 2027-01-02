/**
 * Derived catalogue data that outlives the screens. Every tab switch unmounts the screen it leaves, and its useMemo
 * values go with it: with tens of thousands of films, rebuilding the titles, indexes and rails on every visit made
 * switching tabs slow on TV boxes (device test, LG TV). The caches here keep results while their inputs are the same
 * objects — catalogue snapshots and store states are never changed in place (a change is a new object), so the same
 * inputs always give the same result, whichever screen or visit asks.
 */

/** A `perList` function, with what work done ahead needs: whether a list has its value, and storing one. */
export interface PerList<L extends object, R> {
  (list: L): R;
  has(list: L): boolean;
  /** Stores the value computed elsewhere (in slices, data/idle) unless one is there already; returns the one kept. */
  set(list: L, value: R): R;
}

/** `f(list)` computed once per list object (dropped with the list). */
export function perList<L extends object, R>(f: (list: L) => R): PerList<L, R> {
  const cache = new WeakMap<L, R>();
  const get = (list: L): R => {
    if (cache.has(list)) return cache.get(list) as R;
    const r = f(list);
    cache.set(list, r);
    return r;
  };
  return Object.assign(get, {
    has: (list: L) => cache.has(list),
    set: (list: L, value: R) => { if (!cache.has(list)) cache.set(list, value); return cache.get(list) as R; },
  });
}

import { runSteps, SLICE } from './steps';

const slots = new Map<string, { deps: readonly unknown[]; value: unknown }>();

/**
 * useMemo that survives the screen: the value last computed in `slot` while `deps` hold the same values (Object.is).
 * `deps` must list everything `compute` reads (unlike a screen's own useMemo, a stale value would outlive the visit).
 * One value per slot: name slots after the screen and what they hold ("movie:rails").
 */
export function sharedMemo<T>(slot: string, deps: readonly unknown[], compute: () => T): T {
  if (hasSharedMemo(slot, deps)) return slots.get(slot)!.value as T;
  const value = compute();
  slots.set(slot, { deps, value });
  return value;
}

/** True when `slot` holds a value for these `deps` (work done ahead skips it). */
export function hasSharedMemo(slot: string, deps: readonly unknown[]): boolean {
  const hit = slots.get(slot);
  return !!hit && hit.deps.length === deps.length && hit.deps.every((d, i) => Object.is(d, deps[i]));
}

/** A value kept across visits (`sharedMemo`): its slot, everything it reads, and its computation, stepped (data/steps). */
export interface SharedValue<T> { slot: string; deps: readonly unknown[]; steps: (slice: number) => Generator<void, T, void> }
/** The value now (a screen rendering): computed at once when it is not kept yet. */
export const sharedValue = <T>(d: SharedValue<T>): T => sharedMemo(d.slot, d.deps, () => runSteps(d.steps(0)));
/** Computes and keeps the value, pausing every SLICE titles (data/idle runs it in slices); nothing to do when kept. */
export function* sharedValueSteps<T>(d: SharedValue<T>): Generator<void, void, void> {
  if (hasSharedMemo(d.slot, d.deps)) return;
  const value = yield* d.steps(SLICE);
  sharedMemo(d.slot, d.deps, () => value);
}

/** Test helper: forgets every shared value. */
export function _clearSharedMemo(): void { slots.clear(); }
