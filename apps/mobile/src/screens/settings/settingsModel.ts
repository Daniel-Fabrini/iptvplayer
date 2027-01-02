import { normalizeServer, type SourceRecord } from '@nexus/core';
import type { IconName } from '@nexus/ui';
import type { MessageKey } from '../../i18n';

/**
 * Settings (Module 9): what the hub lists, the short summaries its rows show, the field checks of the source forms
 * and the typing rules of the TV PIN pad. Pure functions only (no React, no storage): the screens pass real state in.
 */

export type HubGroup = 'content' | 'playback' | 'profiles' | 'system';
export type HubEntryId = 'sources' | 'updates' | 'channels' | 'organize' | 'cleanup' | 'sports' | 'player' | 'reminders' | 'language' | 'parental' | 'backup' | 'diagnostics' | 'about';
export interface HubEntry { id: HubEntryId; to?: string; icon: IconName; title: MessageKey; hint: MessageKey; group: HubGroup }

/** Every settings area, in hub order. `to` is the area's own page (the language is chosen in a sheet on the hub). */
export const HUB_ENTRIES: readonly HubEntry[] = [
  { id: 'sources', to: '/sources', icon: 'server', title: 'settings.sources', hint: 'settings.sourcesHint', group: 'content' },
  { id: 'updates', to: '/settings/updates', icon: 'refresh', title: 'updates.title', hint: 'updates.settingsHint', group: 'content' },
  { id: 'channels', to: '/settings/channels', icon: 'grid', title: 'manage.title', hint: 'manage.settingsHint', group: 'content' },
  { id: 'organize', to: '/settings/organize', icon: 'folder', title: 'organize.title', hint: 'organize.settingsHint', group: 'content' },
  { id: 'cleanup', to: '/settings/organize/cleanup', icon: 'filter', title: 'organize.cleanup', hint: 'organize.cleanupHint', group: 'content' },
  { id: 'sports', to: '/settings/sports', icon: 'sports', title: 'sportsSettings.title', hint: 'sportsSettings.hint', group: 'content' },
  { id: 'player', to: '/settings/player', icon: 'play', title: 'settings.player', hint: 'settings.playerHint', group: 'playback' },
  { id: 'reminders', to: '/settings/reminders', icon: 'bell', title: 'reminders.title', hint: 'reminders.settingsHint', group: 'playback' },
  { id: 'language', icon: 'globe', title: 'settings.language', hint: 'settingsHub.languageHint', group: 'playback' },
  { id: 'parental', to: '/settings/parental', icon: 'lock', title: 'parental.title', hint: 'parental.hint', group: 'profiles' },
  { id: 'backup', to: '/settings/backup', icon: 'upload', title: 'backup.title', hint: 'backup.hint', group: 'profiles' },
  { id: 'diagnostics', to: '/settings/diagnostics', icon: 'sparkle', title: 'diag.title', hint: 'diag.settingsHint', group: 'system' },
  { id: 'about', to: '/settings/about', icon: 'info', title: 'about.title', hint: 'about.hint', group: 'system' },
];

export const HUB_GROUPS: readonly { id: HubGroup; title: MessageKey }[] = [
  { id: 'content', title: 'settingsHub.groupContent' },
  { id: 'playback', title: 'settingsHub.groupPlayback' },
  { id: 'profiles', title: 'settingsHub.groupProfiles' },
  { id: 'system', title: 'settingsHub.groupSystem' },
];

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** "2 listas · 1 com erro" / "Só a demonstração" / "Nenhuma lista": the viewer's own sources (the demo is not one). */
export function sourcesSummary(sources: readonly Pick<SourceRecord, 'type' | 'enabled' | 'status'>[] | undefined, t: T): string | undefined {
  if (!sources) return undefined;
  const own = sources.filter((s) => s.type !== 'demo');
  if (own.length === 0) return sources.some((s) => s.type === 'demo' && s.enabled) ? t('settingsHub.sourcesDemoOnly') : t('settingsHub.sourcesNone');
  const parts = [t('settingsHub.sourcesCount', { count: own.length })];
  const off = own.filter((s) => !s.enabled).length;
  const failed = own.filter((s) => s.enabled && s.status === 'error').length;
  if (failed) parts.push(t('settingsHub.sourcesFailed', { count: failed }));
  else if (off) parts.push(t('settingsHub.sourcesOff', { count: off }));
  return parts.join(' · ');
}

/** "PIN ativo · 3 perfis" / "Sem PIN". */
export function parentalSummary(pin: 'none' | 'set' | 'unreadable', profiles: number, t: T): string {
  const pinText = pin === 'set' ? t('settingsHub.pinOn') : pin === 'none' ? t('settingsHub.pinOff') : t('settingsHub.pinUnreadable');
  return profiles > 1 ? `${pinText} · ${t('settingsHub.profiles', { count: profiles })}` : pinText;
}

/** "3 lembretes ativos" / "Nenhum lembrete". */
export function remindersSummary(active: number, t: T): string {
  return active ? t('settingsHub.reminders', { count: active }) : t('settingsHub.remindersNone');
}

/** "Grupos: 3 · Regras: 2" when the viewer made some, else undefined (the static hint stays). */
export function organizeSummary(groups: number, rules: number, t: T): string | undefined {
  if (!groups && !rules) return undefined;
  return [groups ? t('settingsHub.groups', { count: groups }) : '', rules ? t('settingsHub.rules', { count: rules }) : ''].filter(Boolean).join(' · ');
}

// ---------- source forms: the same rules SourceManager applies, shown while typing ----------

export type FieldProblem = 'required' | 'invalid' | 'scheme';

/** A web address: what `assertHttpUrl` (SourceManager) accepts. Empty is `required` only when the field is. */
export function httpUrlProblem(value: string, required: boolean): FieldProblem | undefined {
  const v = value.trim();
  if (!v) return required ? 'required' : undefined;
  let u: URL;
  try { u = new URL(v); } catch { return 'invalid'; }
  return u.protocol === 'http:' || u.protocol === 'https:' ? undefined : 'scheme';
}

/** An Xtream server: a host with or without http(s):// (normalised exactly like the source manager does). */
export function serverProblem(value: string): FieldProblem | undefined {
  const v = value.trim();
  if (!v) return 'required';
  if (/\s/.test(v)) return 'invalid';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^https?:\/\//i.test(v)) return 'scheme';
  return httpUrlProblem(normalizeServer(v), true);
}

/** The inline message of a field check (`kind`: what the field holds). */
export function fieldMessage(problem: FieldProblem | undefined, t: T, kind: 'url' | 'server' | 'country' = 'url'): string | undefined {
  if (!problem) return undefined;
  if (kind === 'country') return t('add.countryError');
  if (problem === 'required') return t('sourceForm.required');
  if (problem === 'scheme') return t('sourceForm.scheme');
  return kind === 'server' ? t('sourceForm.server') : t('sourceForm.url');
}

/** Optional two-letter country code. */
export const countryProblem = (value: string): FieldProblem | undefined => (!value || /^[A-Za-z]{2}$/.test(value) ? undefined : 'invalid');

// ---------- TV PIN pad ----------

export const PIN_LENGTH = 6;
export type PadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'del' | 'clear';
/** Key layout of the pad (phone keypad order). */
export const PAD_ROWS: readonly (readonly PadKey[])[] = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['clear', '0', 'del']];

/** The entry a digit goes to: the first one not yet full (else the last). */
export const activeTarget = (values: readonly string[]): number => {
  const i = values.findIndex((v) => v.length < PIN_LENGTH);
  return i < 0 ? values.length - 1 : i;
};

/**
 * One key on the pad over one or more PIN entries (a new PIN and its confirmation): a digit fills the first entry
 * that is not full; Delete removes the last digit typed (going back into the previous entry when the current one is
 * empty); Clear empties every entry. Never more than six digits per entry.
 */
export function pressPadKey(values: readonly string[], key: PadKey): string[] {
  const next = [...values];
  if (key === 'clear') return next.map(() => '');
  if (key === 'del') {
    for (let i = next.length - 1; i >= 0; i--) if (next[i]!.length) { next[i] = next[i]!.slice(0, -1); break; }
    return next;
  }
  const i = activeTarget(next);
  if (next[i]!.length < PIN_LENGTH) next[i] = next[i]! + key;
  return next;
}
