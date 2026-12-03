import { statusGroup, type NoticeType, type SportsMatch } from '@nexus/core';
import type { MessageKey, Vars } from '../i18n';
import type { FeedErrorKind } from './service';

type T = (key: MessageKey, vars?: Vars) => string;

export function noticeText(type: NoticeType, time: string, t: T): string {
  switch (type) {
    case 'reminder30': return t('md.notice.reminder', { minutes: 30, time });
    case 'reminder15': return t('md.notice.reminder', { minutes: 15, time });
    case 'reminder5': return t('md.notice.reminder', { minutes: 5, time });
    case 'started': return t('md.notice.started');
    case 'postponed': return t('md.notice.postponed');
    case 'cancelled': return t('md.notice.cancelled');
    case 'time_changed': return t('md.notice.timeChanged', { time });
  }
}

/** Short status for a match row ("67'", "Half-time", "Full time", "Postponed"); undefined before kick-off. */
export function statusText(m: SportsMatch, t: T): string | undefined {
  switch (m.status) {
    case 'live': return m.minute !== undefined ? `${m.minute}${m.injuryTime ? `+${m.injuryTime}` : ''}'` : t('md.status.live');
    case 'halftime': return t('md.status.halftime');
    case 'extra_time': return t('md.status.extraTime');
    case 'penalties': return t('md.status.penalties');
    case 'finished': return t('md.status.finished');
    case 'awarded': return t('md.status.awarded');
    case 'postponed': return t('md.status.postponed');
    case 'cancelled': return t('md.status.cancelled');
    case 'suspended': return t('md.status.suspended');
    case 'delayed': return t('md.status.delayed');
    default: return undefined;
  }
}

export const isLiveGroup = (m: SportsMatch) => statusGroup(m.status) === 'live';

export function errorText(kind: FeedErrorKind | undefined, t: T): string {
  switch (kind) {
    case 'no_key': return t('md.error.noKey');
    case 'auth': return t('md.error.auth');
    case 'restricted': return t('md.error.restricted');
    case 'rate_limit': return t('md.error.rateLimit');
    case 'not_found': return t('md.error.notFound');
    case 'network': return t('md.error.network');
    default: return t('md.error.server');
  }
}

/** Errors the viewer fixes in Settings → Matchday. */
export const needsSettings = (kind: FeedErrorKind | undefined) => kind === 'no_key' || kind === 'auth';
