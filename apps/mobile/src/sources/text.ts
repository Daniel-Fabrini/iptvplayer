import { SourceError, toSourceError, type SourceErrorInfo, type SourceErrorReason, type SourceRecord } from '@nexus/core';
import { formatDate, formatDateTime, t as translate, type MessageKey, type Vars } from '../i18n';

/** A bound translator (`useT()` in components, `t` elsewhere). */
export type Translate = (key: MessageKey, vars?: Vars) => string;

const REASONS: readonly SourceErrorReason[] = [
  'unreachable', 'timeout', 'cancelled', 'dns', 'tls', 'refused', 'offline', 'no-answer', 'http-auth', 'http-not-found', 'http-server', 'http-redirect', 'http-other',
  'not-m3u', 'not-xtream', 'not-xmltv', 'unexpected-response', 'no-urls', 'no-channels', 'file-no-channels',
  'credentials-rejected', 'account-status', 'account-expired', 'input-name', 'input-url', 'input-url-scheme',
  'input-credentials', 'not-authorised', 'no-secret', 'source-missing', 'gzip-unsupported',
];

/** Normalises anything thrown by the data layer (or a stored record's `errorInfo`) to an error info. */
export function errorInfoOf(e: unknown): SourceErrorInfo {
  if (e && typeof e === 'object' && 'code' in e && 'reason' in e && 'message' in e && !(e instanceof Error)) return e as SourceErrorInfo;
  return (e instanceof SourceError ? e : toSourceError(e)).toInfo();
}

/**
 * Translated, user-facing text for a source error. Core sends a code + reason + params; the English
 * message from core is kept as a fallback for reasons the app does not know.
 */
export function describeSourceError(e: unknown, t: Translate = translate): string {
  const info = errorInfoOf(e);
  if (info.reason !== 'unknown' && REASONS.includes(info.reason)) {
    const vars: Vars = { ...(info.params ?? {}) };
    if (info.status !== undefined && vars.status === undefined) vars.status = info.status;
    return t(`sourceError.${info.reason}` as MessageKey, vars);
  }
  return info.message || t('sourceError.unknown');
}

/** Advice for the error the user is most likely to hit on the web (CORS-blocked providers). */
export function sourceErrorAdvice(e: unknown, t: Translate = translate): string | undefined {
  if (e === undefined || e === null) return undefined;
  const info = errorInfoOf(e);
  if (info.code !== 'network') return undefined;
  switch (info.reason) {
    case 'unreachable': return t('sourceError.adviceCors');
    case 'dns': return t('sourceError.adviceDns');
    case 'tls': return t('sourceError.adviceTls');
    case 'refused': return t('sourceError.adviceRefused');
    case 'no-answer': return t('sourceError.adviceNoAnswer');
    default: return undefined;
  }
}

/** The stored error of a source (translated), preferring the structured info over the legacy text. */
export function recordError(s: SourceRecord, t: Translate = translate): string | undefined {
  if (s.errorInfo) return describeSourceError(s.errorInfo, t);
  return s.error;
}

export const STATUS_TONE: Record<SourceRecord['status'], 'gold' | 'neutral' | 'live' | 'demo'> = {
  ok: 'neutral', syncing: 'gold', error: 'live', 'never-synced': 'demo', 'needs-authorization': 'demo', 'needs-credentials': 'demo',
};
export const statusLabel = (s: SourceRecord, t: Translate = translate) => t(`status.${s.status}` as MessageKey);
export const typeLabel = (s: Pick<SourceRecord, 'type'>, t: Translate = translate) => t(`sourceType.${s.type}` as MessageKey);

/** Never presents a user declaration as verified rights. */
export function authorizationLine(s: SourceRecord, t: Translate = translate): string {
  const a = s.authorization;
  if (a.level === 'verified') return t('auth.lineVerified');
  if (a.level === 'declared') return t('auth.lineDeclared');
  return t('auth.lineUnverified');
}

export function guideLine(s: SourceRecord, t: Translate = translate): string {
  if (s.type === 'demo') return t('sources.guideDemo');
  if (s.settings?.guideMode === 'none') return t('sources.guideNone');
  if (s.epgStatus === 'ok') return t('sources.guideProgrammes', { count: s.epgProgrammeCount ?? 0 });
  if (s.epgStatus === 'error') return t('sources.guideUnavailable');
  return s.lastSyncAt ? t('sources.guideNone') : '';
}

/** "just now", "5 min ago", "3 h ago", or a date. */
export function relativeTime(at: number, t: Translate = translate, now = Date.now()): string {
  const s = Math.round((now - at) / 1000);
  if (s < 60) return t('time.justNow');
  if (s < 3600) return t('time.minutesAgo', { count: Math.floor(s / 60) });
  if (s < 86400) return t('time.hoursAgo', { count: Math.floor(s / 3600) });
  return formatDate(at);
}

/** "in 20 min", "in 5 h", or a date and time. */
export function relativeFuture(at: number, t: Translate = translate, now = Date.now()): string {
  const s = Math.max(0, Math.round((at - now) / 1000));
  if (s < 3600) return t('time.inMinutes', { count: Math.max(1, Math.ceil(s / 60)) });
  if (s < 90000) return t('time.inHours', { count: Math.round(s / 3600) }); // up to "in 25 h" (daily updates)
  return formatDateTime(at);
}
