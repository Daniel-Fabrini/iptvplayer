import { isIncognito } from './incognito';
import { organize } from './organize';

/** Remembers the version chosen for a channel (never while incognito: it would tell what was watched). */
export function rememberVariant(groupId: string, key: string): void {
  if (isIncognito() || !groupId || !key) return;
  if (organize.get().preferredVariant[groupId] === key) return;
  organize.setPreferredVariant(groupId, key);
}

/**
 * A version chosen in the native player (shell → window.__nexusVariantChoice): {group, channel}. False when invalid.
 * The player itself already switched; this only remembers the choice for next time.
 */
export function receiveVariantChoice(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  const { group, channel } = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  if (typeof group !== 'string' || typeof channel !== 'string' || !group || !channel || group.length > 1024 || channel.length > 2048) return false;
  rememberVariant(group, channel);
  return true;
}
