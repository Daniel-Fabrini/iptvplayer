import type { SourceRecord } from '@nexus/core';
import { t, type MessageKey } from '../../i18n';
import {
  HUB_ENTRIES, HUB_GROUPS, PIN_LENGTH, activeTarget, countryProblem, fieldMessage, httpUrlProblem, organizeSummary, parentalSummary, pressPadKey,
  remindersSummary, serverProblem, sourcesSummary,
} from './settingsModel';

const en = (k: MessageKey, v?: Record<string, string | number>) => t(k, v, 'en');
const src = (type: string, enabled = true, status = 'ok') => ({ type, enabled, status }) as unknown as SourceRecord;

describe('settings hub model (Module 9)', () => {
  it('lists every settings area once, in four groups, each with a page except the language (a sheet)', () => {
    expect(HUB_ENTRIES.map((e) => e.id)).toEqual(['sources', 'updates', 'channels', 'organize', 'cleanup', 'sports', 'player', 'reminders', 'language', 'parental', 'backup', 'diagnostics', 'about']);
    expect(new Set(HUB_ENTRIES.map((e) => e.group))).toEqual(new Set(HUB_GROUPS.map((g) => g.id)));
    for (const e of HUB_ENTRIES) expect(!!e.to, e.id).toBe(e.id !== 'language');
    expect(HUB_ENTRIES.find((e) => e.id === 'parental')!.to).toBe('/settings/parental');
    expect(HUB_ENTRIES.find((e) => e.id === 'cleanup')!.to).toBe('/settings/organize/cleanup');
  });

  it('summarises the viewer’s own sources (the demo is not one)', () => {
    expect(sourcesSummary(undefined, en)).toBeUndefined();
    expect(sourcesSummary([], en)).toBe('No list yet');
    expect(sourcesSummary([src('demo')], en)).toBe('Demo only');
    expect(sourcesSummary([src('demo', false)], en)).toBe('No list yet');
    expect(sourcesSummary([src('demo'), src('xtream')], en)).toBe('1 list');
    expect(sourcesSummary([src('xtream'), src('m3u-url', true, 'error'), src('m3u-file', false)], en)).toBe('3 lists · 1 with an error');
    expect(sourcesSummary([src('xtream'), src('m3u-file', false)], en)).toBe('2 lists · 1 off');
  });

  it('summarises parental state, reminders and organisation with real counts only', () => {
    expect(parentalSummary('set', 3, en)).toBe('PIN on · 3 profiles');
    expect(parentalSummary('none', 1, en)).toBe('No PIN');
    expect(parentalSummary('unreadable', 1, en)).toBe('PIN unavailable');
    expect(remindersSummary(0, en)).toBe('None');
    expect(remindersSummary(2, en)).toBe('2 active');
    expect(organizeSummary(0, 0, en)).toBeUndefined();
    expect(organizeSummary(3, 0, en)).toBe('3 groups');
    expect(organizeSummary(1, 2, en)).toBe('1 group · 2 rules');
  });
});

describe('source form checks (the source manager’s own rules, shown while typing)', () => {
  it('Xtream server: host with or without http(s)://', () => {
    expect(serverProblem('')).toBe('required');
    expect(serverProblem('   ')).toBe('required');
    for (const ok of ['provider.example:8080', 'http://provider.example:8080', 'https://p.test/', '192.168.1.20:25461']) expect(serverProblem(ok), ok).toBeUndefined();
    expect(serverProblem('ftp://provider.example')).toBe('scheme');
    expect(serverProblem('rtmp://provider.example')).toBe('scheme');
    expect(serverProblem('my provider:8080')).toBe('invalid');
  });

  it('web addresses (playlist, guide): http(s) only; optional fields may stay empty', () => {
    expect(httpUrlProblem('', false)).toBeUndefined();
    expect(httpUrlProblem('', true)).toBe('required');
    expect(httpUrlProblem('https://p.test/list.m3u', true)).toBeUndefined();
    expect(httpUrlProblem('ftp://p.test/list.m3u', true)).toBe('scheme');
    expect(httpUrlProblem('p.test/list.m3u', true)).toBe('invalid');
    expect(countryProblem('')).toBeUndefined();
    expect(countryProblem('pt')).toBeUndefined();
    expect(countryProblem('PRT')).toBe('invalid');
  });

  it('turns a problem into its message', () => {
    expect(fieldMessage(undefined, en)).toBeUndefined();
    expect(fieldMessage('required', en)).toBe('Required.');
    expect(fieldMessage('scheme', en)).toMatch(/http:\/\/ or https:\/\//);
    expect(fieldMessage('invalid', en, 'server')).toMatch(/server address/);
    expect(fieldMessage('invalid', en)).toBe('Not a valid web address.');
    expect(fieldMessage('invalid', en, 'country')).toBe(en('add.countryError'));
  });
});

describe('TV PIN pad typing', () => {
  it('fills the first entry, then the next; never more than six digits each', () => {
    let v = ['', ''];
    for (const k of '1234567'.split('')) v = pressPadKey(v, k as '1');
    expect(v).toEqual(['123456', '7']);
    expect(activeTarget(v)).toBe(1);
    for (const k of '00000000'.split('')) v = pressPadKey(v, k as '0');
    expect(v).toEqual(['123456', '700000']);
    expect(v.every((x) => x.length === PIN_LENGTH)).toBe(true);
  });

  it('Delete removes the last digit typed (back into the first entry), Clear empties both', () => {
    let v = pressPadKey(['123456', '7'], 'del');
    expect(v).toEqual(['123456', '']);
    v = pressPadKey(v, 'del');
    expect(v).toEqual(['12345', '']);
    expect(pressPadKey(['12', '34'], 'clear')).toEqual(['', '']);
    expect(pressPadKey([''], 'del')).toEqual(['']);
  });
});
