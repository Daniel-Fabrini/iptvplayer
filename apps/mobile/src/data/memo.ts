/**
 * Derived catalogue data that outlives the screens. Every tab switch unmounts the screen it leaves, and its useMemo
 * values go with it: with tens of thousands of films, rebuilding the titles, indexes and rails on every visit made
 * switching tabs slow on TV boxes (device test, LG TV). The caches here keep results while their inputs are the same
 * objects — catalogue snapshots and store states are never changed in place (a change is a new object), so the same
 * inputs always give the same result, whichever screen or visit asks.
 */

/** `f(list)` computed once per list object (dropped with the list). */
export function perList<L extends object, R>(f: (list: L) => R): (list: L) => R {
  const cache = new WeakMap<L, R>();
  return (list) => {
    if (cache.has(list)) return cache.get(list) as R;
    const r = f(list);
    cache.set(list, r);
    return r;
  };
}

const slots = new Map<string, { deps: readonly unknown[]; value: unknown }>();

/**
 * useMemo that survives the screen: the value last computed in `slot` while `deps` hold the same values (Object.is).
 * `deps` must list everything `compute` reads (unlike a screen's own useMemo, a stale value would outlive the visit).
 * One value per slot: name slots after the screen and what they hold ("movie:rails").
 */
export function sharedMemo<T>(slot: string, deps: readonly unknown[], compute: () => T): T {
  const hit = slots.get(slot);
  if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => Object.is(d, deps[i]))) return hit.value as T;
  const value = compute();
  slots.set(slot, { deps, value });
  return value;
}

/** Test helper: forgets every shared value. */
export function _clearSharedMemo(): void { slots.clear(); }
