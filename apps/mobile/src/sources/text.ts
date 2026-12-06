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

/**
 * Who is at fault, in words a viewer understands: this device's internet, the provider (server down,
 * login refused, account expired), the list itself (wrong address, empty, not a playlist), the details
 * the viewer entered, or the app.
 */
export type ErrorFault = 'device' | 'provider-down' | 'provider-refused' | 'login' | 'expired' | 'list' | 'details' | 'app';
/** What the screen offers next. */
export type ErrorAction = 'retry' | 'sources' | 'edit';

const deviceOnline = () => (typeof navigator === 'undefined' || navigator.onLine !== false);

export function errorFault(e: unknown, online: boolean = deviceOnline()): ErrorFault {
  const info = errorInfoOf(e);
  switch (info.reason) {
    case 'offline': return 'device';
    case 'credentials-rejected': return 'login';
    case 'account-expired': return 'expired';
    case 'account-status': return 'provider-refused';
    case 'http-auth': return info.status === 401 ? 'login' : 'provider-refused';
    case 'http-not-found': case 'not-m3u': case 'not-xtream': case 'not-xmltv': case 'unexpected-response':
    case 'no-urls': case 'no-channels': case 'file-no-channels':
      return 'list';
    case 'input-name': case 'input-url': case 'input-url-scheme': case 'input-credentials': case 'not-authorised': case 'no-secret':
      return 'details';
    case 'gzip-unsupported': case 'source-missing': return 'app';
    default: break;
  }
  switch (info.code) {
    case 'network': case 'server': return online ? 'provider-down' : 'device';
    case 'auth': return 'login';
    case 'expired': return 'expired';
    case 'not-found': case 'invalid-playlist': case 'empty': return 'list';
    case 'invalid-input': return 'details';
    default: return online ? 'app' : 'device';
  }
}

/** Plain sentence that says whose problem it is and what to do (`fault.<fault>`). */
export function faultMessage(e: unknown, t: Translate = translate, online?: boolean): string {
  const fault = errorFault(e, online);
  const info = errorInfoOf(e);
  if (fault === 'expired' && typeof info.params?.date === 'number') return t('fault.expiredOn', { date: formatDate(info.params.date) });
  return t(`fault.${fault}` as MessageKey);
}

export function faultActions(fault: ErrorFault): ErrorAction[] {
  switch (fault) {
    case 'device': case 'provider-down': case 'app': return ['retry', 'sources'];
    case 'login': case 'details': return ['edit', 'retry'];
    case 'provider-refused': case 'expired': return ['sources', 'retry'];
    case 'list': return ['edit', 'sources'];
  }
}

/** Xtream account state from player_api user_info (only what the provider reported; nothing invented). */
export interface AccountView { state: 'active' | 'expired' | 'other'; status: string; expiresAt?: number; active?: number; max?: number; full: boolean }
export function accountView(s: Pick<SourceRecord, 'account'>, now = Date.now()): AccountView | undefined {
  const a = s.account;
  if (!a) return undefined;
  const expired = (a.expiresAt !== undefined && a.expiresAt < now) || /expired/i.test(a.status);
  const state = expired ? 'expired' : /^active$/i.test(a.status) ? 'active' : 'other';
  const max = a.maxConnections || undefined;
  const active = max !== undefined ? a.activeConnections ?? 0 : undefined;
  return { state, status: a.status, expiresAt: a.expiresAt, active, max, full: max !== undefined && (active ?? 0) >= max };
}

/** "Conta ativa · expira a 12/03/2027 · 1 de 2 ecrãs em uso". */
export function accountLine(s: Pick<SourceRecord, 'account'>, t: Translate = translate, now = Date.now()): string | undefined {
  const v = accountView(s, now);
  if (!v) return undefined;
  const parts = [v.state === 'active' ? t('account.active') : v.state === 'expired' ? t('account.expired') : t('account.status', { status: v.status.slice(0, 40) })];
  if (v.expiresAt) parts.push(t(v.expiresAt < now ? 'account.expiredOn' : 'account.expiresOn', { date: formatDate(v.expiresAt) }));
  if (v.max !== undefined) parts.push(t('account.connections', { active: v.active ?? 0, max: v.max }));
  return parts.join(' · ');
}
