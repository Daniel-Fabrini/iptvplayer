import { useSyncExternalStore } from 'react';
import { isIncognito, onIncognitoEnd } from './incognito';
import { onProfileChange } from './profileScope';
import { organize, useOrganize } from './organize';

/**
 * Versions kept for this app session only (an "auto" choice event from the native player; the automatic switch that sent
 * them was removed after a device test, so only events queued by an older build can still arrive). A choice made in
 * "Quality" is remembered (organize.preferredVariant) and replaces it. Nothing is kept while incognito.
 */
let session: Record<string, string> = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const clearSession = () => { if (Object.keys(session).length) { session = {}; emit(); } };
// Registered on first use: this module is reached through import cycles (bridge ↔ parental), before incognito.ts
// and profileScope.ts may have finished initialising.
let hooked = false;
function hookOnce() {
  if (hooked) return;
  hooked = true;
  onIncognitoEnd(clearSession);
  onProfileChange(clearSession);
}

export const sessionVariants = {
  get: (): Readonly<Record<string, string>> => session,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  /** Tests. */
  reset: clearSession,
};

/** The version that opened by itself after the chosen one did not start (this session only). */
export function rememberVariantForSession(groupId: string, key: string): void {
  if (isIncognito() || !groupId || !key || session[groupId] === key) return;
  hookOnce();
  session = { ...session, [groupId]: key };
  emit();
}

/** Remembers the version chosen for a channel (never while incognito: it would tell what was watched). */
export function rememberVariant(groupId: string, key: string): void {
  if (isIncognito() || !groupId || !key) return;
  if (session[groupId]) { const { [groupId]: _gone, ...rest } = session; session = rest; emit(); }
  if (organize.get().preferredVariant[groupId] === key) return;
  organize.setPreferredVariant(groupId, key);
}

let mergedFor: { saved: Readonly<Record<string, string>>; session: Readonly<Record<string, string>>; merged: Record<string, string> } | null = null;
/** The version each channel opens in: this session's automatic one, else the remembered choice. */
export function preferredVariants(saved: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  if (!Object.keys(session).length) return saved;
  if (mergedFor && mergedFor.saved === saved && mergedFor.session === session) return mergedFor.merged;
  mergedFor = { saved, session, merged: { ...saved, ...session } };
  return mergedFor.merged;
}

export function usePreferredVariants(): Readonly<Record<string, string>> {
  const saved = useOrganize().preferredVariant;
  const s = useSyncExternalStore(sessionVariants.subscribe, sessionVariants.get, sessionVariants.get);
  void s;
  return preferredVariants(saved);
}

/**
 * A version chosen in the native player (shell → window.__nexusVariantChoice): {group, channel, auto?}. False when
 * invalid. The player itself already switched; this only remembers it — for good when the viewer chose it in
 * "Quality", for this session when it opened by itself after the chosen one did not start (`auto`).
 */
export function receiveVariantChoice(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  const { group, channel, auto } = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  if (typeof group !== 'string' || typeof channel !== 'string' || !group || !channel || group.length > 1024 || channel.length > 2048) return false;
  if (auto === true) rememberVariantForSession(group, channel); else rememberVariant(group, channel);
  return true;
}
