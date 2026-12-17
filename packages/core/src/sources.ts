import type { SourceErrorInfo } from './net';

/**
 * Source management contract shared by every NEXUS client.
 * Secrets (playlist URLs that embed credentials, Xtream passwords) are never part of
 * SourceRecord's plaintext fields — they live in `secret`, encrypted by the platform keystore.
 */
export type SourceType = 'demo' | 'm3u-url' | 'm3u-file' | 'xtream';


/** `needs-credentials`: restored from a backup without its connection details; the user must enter them again. */
export type SourceStatus = 'never-synced' | 'syncing' | 'ok' | 'error' | 'needs-authorization' | 'needs-credentials';

/**
 * Where a source's guide comes from:
 * - `auto`: the playlist's `url-tvg` (M3U) or the provider's `xmltv.php` (Xtream);
 * - `custom`: the external XMLTV URL stored (sealed) in the source secret as `epgUrl`;
 * - `none`: no guide.
 */
export type GuideMode = 'auto' | 'custom' | 'none';

/** Per-source user settings (not secret). */
export interface SourceSettings {
  guideMode?: GuideMode;
  /** Manual guide time correction in minutes (−720…+720, steps of 30) for providers with wrong times. */
  epgTimeShiftMinutes?: number;
}

export const EPG_SHIFT_LIMIT_MINUTES = 720;
export const EPG_SHIFT_STEP_MINUTES = 30;
export const clampEpgShift = (m: number) =>
  Number.isFinite(m) ? Math.max(-EPG_SHIFT_LIMIT_MINUTES, Math.min(EPG_SHIFT_LIMIT_MINUTES, Math.round(m / EPG_SHIFT_STEP_MINUTES) * EPG_SHIFT_STEP_MINUTES)) : 0;

export interface EncryptedBlob {
  /** Algorithm tag, e.g. "AES-GCM-256". */
  alg: string;
  iv: string;   // base64
  data: string; // base64 ciphertext
}

/** What a source needs to sync. Only ever held decrypted in memory. */
export type SourceSecret =
  | { type: 'm3u-url'; url: string; epgUrl?: string }
  | { type: 'xtream'; server: string; username: string; password: string; output?: 'm3u8' | 'ts'; epgUrl?: string }
  | { type: 'm3u-file'; epgUrl?: string };

/**
 * Three distinct authorisation states. They are never merged in the UI:
 * - `unverified`: nobody has made any statement. The source cannot sync.
 * - `declared`: the USER declared they are authorised. NEXUS has NOT checked broadcast rights.
 * - `verified`: rights were verified against documentation (today only the bundled demo source,
 *   whose streams are public test assets with documented licences). Users cannot set this level.
 */
export type AuthorizationLevel = 'unverified' | 'declared' | 'verified';

export interface SourceAuthorization {
  level: AuthorizationLevel;
  /** When the user made the declaration. */
  declaredAt?: number;
  verifiedAt?: number;
  /** Who verified and on what basis (e.g. licence documentation). */
  verifiedBy?: string;
  evidence?: string;
}

/** English fallback labels. Apps translate by level (`AuthorizationLevel`) instead. */
export const AUTHORIZATION_LABELS: Record<AuthorizationLevel, { label: string; detail: string }> = {
  unverified: { label: 'Not verified', detail: 'No authorisation declared. This source cannot sync until you declare you are authorised to use it.' },
  declared: { label: 'Declared by you', detail: 'You declared you are authorised to use this source. NEXUS has not verified the broadcast rights.' },
  verified: { label: 'Rights verified', detail: 'Rights verified against documentation.' },
};

/** Whether a source may sync (a declaration or a verification is required). */
export const canSync = (a: SourceAuthorization | undefined) => a?.level === 'declared' || a?.level === 'verified';

/** Reads records written before authorisation levels existed (`authorized: boolean`). */
export function migrateSourceRecord(r: SourceRecord & { authorized?: boolean; authorizedAt?: number }): SourceRecord {
  if (r.authorization) return r;
  const { authorized, authorizedAt, ...rest } = r;
  return { ...rest, authorization: authorized ? { level: 'declared', declaredAt: authorizedAt } : { level: 'unverified' } };
}

export interface SourceRecord {
  id: string;
  name: string;
  type: SourceType;
  /** Non-sensitive label for the UI, e.g. the server host. */
  displayHost?: string;
  /** `http` means credentials in URLs travel unencrypted on the network (Xtream always puts them in URLs). */
  transport?: 'https' | 'http';
  enabled: boolean;
  status: SourceStatus;
  /** English fallback text of the last error; translate `errorInfo` instead when present. */
  error?: string;
  errorInfo?: SourceErrorInfo;
  /** Authorisation state. Syncing requires at least a user declaration. See AuthorizationLevel. */
  authorization: SourceAuthorization;
  /** User-chosen country for the whole source (ISO 3166-1 alpha-2); otherwise detected per channel. */
  country?: string;
  /** Most common detected channel countries, largest first. */
  countries?: { code: string; count: number }[];
  createdAt: number;
  lastSyncAt?: number;
  channelCount: number;
  /** Movies + series imported (Xtream sources). */
  vodCount?: number;
  epgProgrammeCount?: number;
  epgStatus?: 'none' | 'ok' | 'error';
  epgError?: string;
  epgErrorInfo?: SourceErrorInfo;
  /** When the stored guide was last downloaded successfully. */
  epgSyncAt?: number;
  /** Channels of this source linked to a guide channel (automatic or manual), and guide channels in the XMLTV. */
  epgMatchedCount?: number;
  epgChannelCount?: number;
  /** Last sync attempt (success or failure), used by the automatic refresh scheduler. */
  lastAttemptAt?: number;
  settings?: SourceSettings;
  /** Provider account info (Xtream). */
  account?: { status: string; expiresAt?: number; maxConnections?: number; activeConnections?: number; isTrial?: boolean; message?: string; timezone?: string };
  secret?: EncryptedBlob;
}

/** English fallback labels. Apps translate by type (`SourceType`) instead. */
export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  demo: 'NEXUS demo',
  'm3u-url': 'M3U playlist (URL)',
  'm3u-file': 'M3U playlist (file)',
  xtream: 'Xtream Codes',
};
