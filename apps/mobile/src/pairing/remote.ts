/**
 * FUTURE phone remote (prepared, not wired to any screen yet; see docs/qr-onboarding.md §Future remote).
 * A paired phone keeps a per-device key and sends sealed envelopes (same AEAD scheme as onboarding,
 * crypto.ts) to POST /r/<deviceId>. Nothing in the app creates PairedDevice records today.
 */
export interface PairedDevice { deviceId: string; name: string; pairedAt: number; revoked: boolean }

export const REMOTE_TYPES = ['dpad', 'ok', 'back', 'home', 'playpause', 'channel', 'search', 'text'] as const;
export type RemoteType = (typeof REMOTE_TYPES)[number];

export type RemoteMessage =
  | { type: 'dpad'; dir: 'up' | 'down' | 'left' | 'right' }
  | { type: 'ok' | 'back' | 'home' | 'playpause' }
  | { type: 'channel'; delta: 1 | -1 }
  | { type: 'search' | 'text'; text: string };

/** Validates a decrypted envelope body; undefined for anything unexpected. */
export function parseRemoteMessage(v: unknown): RemoteMessage | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  switch (o.type) {
    case 'dpad': return o.dir === 'up' || o.dir === 'down' || o.dir === 'left' || o.dir === 'right' ? { type: 'dpad', dir: o.dir } : undefined;
    case 'ok': case 'back': case 'home': case 'playpause': return { type: o.type };
    case 'channel': return o.delta === 1 || o.delta === -1 ? { type: 'channel', delta: o.delta } : undefined;
    case 'search': case 'text': return typeof o.text === 'string' && o.text.length <= 256 ? { type: o.type, text: o.text } : undefined;
    default: return undefined;
  }
}
