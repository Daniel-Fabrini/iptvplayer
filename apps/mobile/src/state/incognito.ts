import { useSyncExternalStore } from 'react';
import { parental } from './parentalPin';

/**
 * Incognito mode (Module 7): for the rest of this app session PIPO records no viewing activity — no watch
 * progress / "continue watching", no automatic watched marks, no recently watched channels, no channel health
 * history, no zapping times, no per-series track memory, no recent searches and no cached cast-photo lookups.
 *
 * The gate lives in the persistence layer: every writer of viewing activity asks `isIncognito()` and drops the
 * write (no localStorage / IndexedDB key, and nothing kept in its in-memory copy either), so nothing can be
 * flushed later. The few things kept in memory while it is on (the search screen's query so Back from a title
 * returns to it, the player's "last channel" button, cached cast photos) register `onIncognitoEnd` and are
 * discarded when it ends.
 *
 * - Session only: the flag itself is never stored, so a restart always starts with incognito off.
 * - Bound to the adult profile that turned it on: switching profile (or a profile change by any other path)
 *   ends it. A child profile can never turn it on (a child must not hide its history from a parent).
 * - Explicit actions still work and are kept: favourites, lists, reminders, follows, marking a title watched /
 *   unwatched by hand, removing a title from "continue watching". Playback itself is never affected.
 */

/** The profile incognito was turned on for; null when off. Memory only (never persisted). */
let activeFor: string | null = null;
const listeners = new Set<() => void>();
const endHooks = new Set<() => void>();

function emit(): void { listeners.forEach((l) => l()); }

function runEndHooks(): void {
  for (const hook of [...endHooks]) {
    try { hook(); } catch (e) { console.warn('[nexus/incognito] an end hook failed', e); }
  }
}

/** Ends incognito now: the flag goes off and everything kept in memory meanwhile is discarded. */
export function endIncognito(): void {
  if (activeFor === null) return;
  activeFor = null;
  runEndHooks();
  emit();
}

/**
 * True while incognito is on for the active profile. Asked by every writer of viewing activity before it
 * writes. When the active profile is no longer the one that turned it on (a switch by any path), incognito
 * ends here: the flag is cleared at once (so it can never come back by switching back) and the memory
 * clean-up runs right after (never inside a React render).
 */
export function isIncognito(): boolean {
  if (activeFor === null) return false;
  const p = parental();
  if (p.profilesUnreadable || p.profile.kind !== 'adult' || p.profile.id !== activeFor) {
    activeFor = null;
    queueMicrotask(() => { runEndHooks(); emit(); });
    return false;
  }
  return true;
}

/** Incognito can be turned on: an adult profile is active and the profiles can be read (never a child profile). */
export function canUseIncognito(): boolean {
  const p = parental();
  return !p.profilesUnreadable && p.profile.kind === 'adult';
}

/** Turns incognito on (for the active adult profile) or off. Returns false when it may not be turned on. */
export function setIncognito(on: boolean): boolean {
  if (!on) { endIncognito(); return true; }
  if (!canUseIncognito()) return false;
  const id = parental().profile.id;
  if (activeFor === id) return true;
  if (activeFor !== null) endIncognito();
  activeFor = id;
  emit();
  return true;
}

/** Registers a clean-up for things kept in memory while incognito was on. Returns the unregister function. */
export function onIncognitoEnd(hook: () => void): () => void {
  endHooks.add(hook);
  return () => { endHooks.delete(hook); };
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Re-renders on every change; the value also follows the active profile (see `isIncognito`). */
export function useIncognito(): boolean { return useSyncExternalStore(subscribe, isIncognito, isIncognito); }

/** Tests: what a fresh app start sees (incognito off, nothing pending). */
export function _resetIncognito(): void { activeFor = null; runEndHooks(); emit(); }
