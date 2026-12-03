/**
 * Source management contract shared by every NEXUS client.
 * Secrets (playlist URLs that embed credentials, Xtream passwords) are never part of
 * SourceRecord's plaintext fields — they live in `secret`, encrypted by the platform keystore.
 */
export type SourceType = 'demo' | 'm3u-url' | 'm3u-file' | 'xtream';

export type SourceStatus = 'never-synced' | 'syncing' | 'ok' | 'error' | 'needs-authorization';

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

export interface SourceRecord {
  id: string;
  name: string;
  type: SourceType;
  /** Non-sensitive label for the UI, e.g. the server host. */
  displayHost?: string;
  enabled: boolean;
  status: SourceStatus;
  error?: string;
  /** User attests they are authorised to use this source. Required before syncing. */
  authorized: boolean;
  authorizedAt?: number;
  /** User-chosen country for the whole source (ISO 3166-1 alpha-2); otherwise detected per channel. */
  country?: string;
  /** Most common detected channel countries, largest first. */
  countries?: { code: string; count: number }[];
  createdAt: number;
  lastSyncAt?: number;
  channelCount: number;
  epgProgrammeCount?: number;
  epgStatus?: 'none' | 'ok' | 'error';
  epgError?: string;
  /** Provider account info (Xtream). */
  account?: { status: string; expiresAt?: number; maxConnections?: number; isTrial?: boolean };
  secret?: EncryptedBlob;
}

export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  demo: 'NEXUS demo',
  'm3u-url': 'M3U playlist (URL)',
  'm3u-file': 'M3U playlist (file)',
  xtream: 'Xtream Codes',
};
