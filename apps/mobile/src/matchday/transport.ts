import type { FootballDataOptions } from '@nexus/core';
import { nativeBridge, type NexusAndroidBridge } from '../native/bridge';
import { relayApiRoot, type MatchdaySettings } from './settings';

export const SPORTS_PROXY_PATH = '/__nexus/sports';
export const FOOTBALL_DATA_ROOT = 'https://api.football-data.org/v4';

/**
 * The `get` transport for FootballDataProvider: the Android shell's proxy (token added natively from
 * the Keystore) or the relay. Undefined when no source is usable (no shell for "device", no relay URL).
 */
export function sportsTransport(
  settings: MatchdaySettings,
  bridge: NexusAndroidBridge | undefined = nativeBridge(),
  f: typeof fetch = (...a) => globalThis.fetch(...a),
): FootballDataOptions['get'] | undefined {
  if (settings.source === 'device') {
    if (!bridge) return undefined;
    return (path, signal) => f(`${SPORTS_PROXY_PATH}?url=${encodeURIComponent(FOOTBALL_DATA_ROOT + path)}`, { signal, cache: 'no-store' });
  }
  if (settings.source === 'relay' && settings.relayUrl) {
    const root = relayApiRoot(settings.relayUrl);
    return (path, signal) => f(root + path, { signal, cache: 'no-store', credentials: 'omit' });
  }
  return undefined;
}
