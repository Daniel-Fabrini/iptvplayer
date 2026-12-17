import type { Channel } from './types';

/**
 * List cleanup checks. Purely syntactic: URLs are NOT contacted (a valid-looking URL may still be offline).
 */

const STREAM_SCHEMES = new Set(['http:', 'https:', 'rtmp:', 'rtmps:', 'rtsp:', 'rtp:', 'udp:', 'mms:', 'srt:']);

/** Syntactic stream URL check: parseable, known streaming scheme, has a host. */
export function isValidStreamUrl(url: string | undefined): boolean {
  const u = url?.trim();
  if (!u || /\s/.test(u)) return false;
  try {
    const p = new URL(u);
    return STREAM_SCHEMES.has(p.protocol) && (!!p.hostname || p.protocol === 'udp:' || p.protocol === 'rtp:');
  } catch {
    return false;
  }
}

/** Separator/header entries ("===== SPORTS =====", "#####") and names without any letter or digit. */
export function isInvalidChannelName(name: string | undefined): boolean {
  const n = (name ?? '').trim();
  if (!n) return true;
  if (!/[\p{L}\p{N}]/u.test(n)) return true;
  return /^[\s#=*\-_~|.•▬━─]{3,}.*[#=*\-_~|.•▬━─]{3,}$/u.test(n);
}

export interface CleanupReport {
  invalidNames: Channel[];
  invalidUrls: Channel[];
}

export function cleanupReport(channels: readonly Channel[]): CleanupReport {
  const invalidNames: Channel[] = [];
  const invalidUrls: Channel[] = [];
  for (const c of channels) {
    if (isInvalidChannelName(c.name)) invalidNames.push(c);
    if (!isValidStreamUrl(c.url)) invalidUrls.push(c);
  }
  return { invalidNames, invalidUrls };
}
