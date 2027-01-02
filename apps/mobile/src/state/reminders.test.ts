import { afterEach, describe, expect, it, vi } from 'vitest';
import { EpgIndex } from '@nexus/core';
import { reminderCapability, reminders, requestNotificationPermission, syncNativeReminders, takeDueReminders, REMINDERS_KEY } from './reminders';
import { backupParts } from './backup';
import type { NexusAndroidBridge } from '../native/bridge';

const M = 60_000, H = 3_600_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const input = (title: string, start: number, key = 'src1:a') => ({ channelKey: key, channelName: 'RTP 1', epgId: 'rtp1.pt', programme: { title, start, stop: start + H } });

describe('reminders store', () => {
  afterEach(() => { delete window.NexusAndroid; delete window.__nexusNotifications; });

  it('creates, dedupes, changes lead, cancels and persists', () => {
    const a = reminders.add({ ...input('Telejornal', NOW + 2 * H), leadMinutes: 10 }, NOW)!;
    expect(a.first).toBe(true);
    const again = reminders.add({ ...input('Telejornal', NOW + 2 * H), leadMinutes: 15 }, NOW)!;
    expect(again.first).toBe(false);
    expect(reminders.list()).toHaveLength(1);
    expect(reminders.list()[0]!.leadMinutes).toBe(15);
    reminders.setLead(a.reminder.id, 30);
    expect(JSON.parse(localStorage.getItem(REMINDERS_KEY)!)[0].leadMinutes).toBe(30);
    expect(reminders.add(input('Already on', NOW - M), NOW)).toBeUndefined();
    reminders.cancel(a.reminder.id);
    expect(reminders.list()).toEqual([]);
  });

  it('refresh expires ended programmes and follows moved ones', () => {
    reminders.add(input('Telejornal', NOW + 2 * H), NOW);
    reminders.add(input('Short', NOW + 10 * M), NOW);
    const epg = new EpgIndex([{ channelId: 'rtp1.pt', title: 'Telejornal', start: NOW + 2.5 * H, stop: NOW + 3.5 * H }]);
    reminders.refresh(epg, NOW + 2 * H);
    expect(reminders.list().map((r) => [r.title, r.status, r.start])).toEqual([['Telejornal', 'moved', NOW + 2.5 * H]]);
  });

  it('hands every change to the Android shell as the full alarm list', () => {
    const remindersSchedule = vi.fn((_j: string) => true);
    window.NexusAndroid = { play: vi.fn(), version: () => 't', remindersSchedule };
    reminders.add({ ...input('Telejornal', Date.now() + 2 * H), leadMinutes: 5 });
    const alarms = JSON.parse(remindersSchedule.mock.calls.at(-1)![0]) as { id: string; at: number; channelKey: string }[];
    expect(alarms).toHaveLength(1);
    expect(alarms[0]!.channelKey).toBe('src1:a');
    reminders.cancel(alarms[0]!.id);
    expect(JSON.parse(remindersSchedule.mock.calls.at(-1)![0])).toEqual([]);
    delete window.NexusAndroid;
    expect(syncNativeReminders([], NOW)).toBe(false);
  });

  it('asks the shell for notification permission and resolves with its answer; never asks in a browser', async () => {
    const bridge: NexusAndroidBridge = {
      play: vi.fn(), version: () => 't', remindersSchedule: () => true, notificationStatus: () => 'default',
      requestNotifications: vi.fn(() => { setTimeout(() => window.__nexusNotifications?.('granted'), 0); return true; }),
    };
    expect(reminderCapability(bridge)).toMatchObject({ background: true, status: 'default' });
    await expect(requestNotificationPermission(bridge)).resolves.toBe('granted');
    expect(bridge.requestNotifications).toHaveBeenCalledTimes(1);
    expect(reminderCapability(undefined).background).toBe(false);
    await expect(requestNotificationPermission(undefined)).resolves.not.toBe('granted');
  });

  it('in-app delivery: due once, and not at all when the shell schedules alarms', () => {
    reminders.add({ ...input('Due', NOW + 4 * M), leadMinutes: 5 }, NOW - H);
    expect(takeDueReminders(NOW, { play: vi.fn(), version: () => 't', remindersSchedule: () => true })).toEqual([]);
    expect(takeDueReminders(NOW, undefined).map((r) => r.title)).toEqual(['Due']);
    expect(takeDueReminders(NOW, undefined)).toEqual([]);
  });

  it('is part of backups and remaps channel keys of restored sources', async () => {
    const part = backupParts().find((p) => p.id === 'reminders')!;
    reminders.add(input('Telejornal', Date.now() + 2 * H));
    const data = await part.export({ includeSecrets: false });
    expect(part.summarize(data).counts.reminders).toBe(1);
    reminders.replace([]);
    await part.import(data, { mode: 'merge', idMap: { src1: 'src9' }, parentalAuthorised: false });
    expect(reminders.list()[0]!.channelKey).toBe('src9:a');
    expect(reminders.list()[0]!.id.startsWith('src9:a@')).toBe(true);
  });
});
