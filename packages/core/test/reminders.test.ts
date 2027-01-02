import { describe, expect, it } from 'vitest';
import {
  createReminder, dueReminders, expireReminders, findReminder, reconcileReminders, reminderFireAt, reminderId, sanitizeReminders,
  scheduleReminders, upsertReminder, MAX_REMINDERS, MISSED_GRACE_MS, type Programme, type Reminder, type ReminderGuide,
} from '../src';
import { EpgIndex } from '../src/epg';

const M = 60_000, H = 3600_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const prog = (title: string, start: number, stop: number, channelId = 'rtp1.pt'): Programme => ({ channelId, title, start, stop });
const make = (p: Programme, lead: 0 | 5 | 10 | 15 | 30 = 5, key = 'src:rtp1'): Reminder =>
  createReminder({ channelKey: key, channelName: 'RTP 1', epgId: p.channelId, programme: p, leadMinutes: lead }, NOW)!;

describe('reminders: model', () => {
  it('only future programmes, stable id = channel + start', () => {
    const r = make(prog('Telejornal', NOW + H, NOW + 2 * H), 10);
    expect(r.id).toBe(reminderId('src:rtp1', NOW + H));
    expect(r.status).toBe('scheduled');
    expect(reminderFireAt(r)).toBe(NOW + H - 10 * M);
    expect(createReminder({ channelKey: 'k', channelName: 'K', programme: prog('Live', NOW - M, NOW + H) }, NOW)).toBeUndefined();
    expect(createReminder({ channelKey: 'k', channelName: 'K', programme: prog('', NOW + H, NOW + 2 * H) }, NOW)).toBeUndefined();
  });

  it('dedupes by id and keeps start order', () => {
    const a = make(prog('A', NOW + 2 * H, NOW + 3 * H));
    const b = make(prog('B', NOW + H, NOW + 2 * H));
    let list = upsertReminder(upsertReminder([], a), b);
    list = upsertReminder(list, { ...a, leadMinutes: 30 });
    expect(list.map((r) => r.title)).toEqual(['B', 'A']);
    expect(list[1]!.leadMinutes).toBe(30);
    expect(findReminder(list, 'src:rtp1', NOW + H)?.title).toBe('B');
    expect(findReminder(list, 'other', NOW + H)).toBeUndefined();
  });

  it('expires programmes that ended, keeps ones on air', () => {
    const ended = { ...make(prog('X', NOW + H, NOW + 2 * H)), start: NOW - 2 * H, stop: NOW - H };
    const onAir = { ...make(prog('Y', NOW + H, NOW + 2 * H)), start: NOW - M, stop: NOW + H };
    expect(expireReminders([ended, onAir], NOW).map((r) => r.title)).toEqual(['Y']);
  });
});

describe('reminders: scheduling', () => {
  it('schedules fire times, skips removed and long-missed, fires slightly late ones now', () => {
    const soon = make(prog('Soon', NOW + 3 * M, NOW + H), 5); // fire at NOW-2min → within grace
    const late = { ...make(prog('Late', NOW + H, NOW + 2 * H)), start: NOW + 2 * M, leadMinutes: 30 as const }; // missed by 28 min
    const ok = make(prog('Ok', NOW + 2 * H, NOW + 3 * H), 15);
    const gone = { ...make(prog('Gone', NOW + 3 * H, NOW + 4 * H)), status: 'removed' as const };
    const alarms = scheduleReminders([ok, gone, late, soon], NOW);
    expect(alarms.map((a) => a.title)).toEqual(['Soon', 'Ok']);
    expect(alarms[0]!.at).toBe(NOW);
    expect(alarms[1]!.at).toBe(NOW + 2 * H - 15 * M);
    expect(MISSED_GRACE_MS).toBe(2 * M);
  });

  it('is bounded', () => {
    const many = Array.from({ length: 50 }, (_, i) => make(prog(`P${i}`, NOW + (i + 1) * H, NOW + (i + 2) * H)));
    expect(scheduleReminders(many, NOW, 10)).toHaveLength(10);
  });

  it('due reminders for in-app notifications exclude already notified', () => {
    const r = make(prog('Due', NOW + 4 * M, NOW + H), 5);
    expect(dueReminders([r], NOW, new Set()).map((x) => x.id)).toEqual([r.id]);
    expect(dueReminders([r], NOW, new Set([r.id]))).toEqual([]);
    expect(dueReminders([r], NOW - 10 * M, new Set())).toEqual([]);
  });
});

describe('reminders: reconcile with a fresh guide', () => {
  const r = make(prog('Telejornal', NOW + 2 * H, NOW + 3 * H));

  it('unchanged when the programme is still there', () => {
    const epg = new EpgIndex([prog('Antes', NOW + H, NOW + 2 * H), prog('Telejornal', NOW + 2 * H, NOW + 3 * H)]);
    const list = [r];
    expect(reconcileReminders(list, epg, NOW)).toBe(list);
  });

  it('follows a moved programme (same title nearby)', () => {
    const epg = new EpgIndex([prog('Antes', NOW + H, NOW + 2.5 * H), prog('telejornal', NOW + 2.5 * H, NOW + 3.5 * H)]);
    const [m] = reconcileReminders([r], epg, NOW);
    expect(m!.status).toBe('moved');
    expect(m!.start).toBe(NOW + 2.5 * H);
    expect(m!.id).toBe(r.id);
    expect(scheduleReminders([m!], NOW)[0]!.at).toBe(NOW + 2.5 * H - 5 * M);
  });

  it('marks removed when the guide covers the slot without it, and restores when it comes back', () => {
    const epg = new EpgIndex([prog('Filme', NOW + H, NOW + 4 * H)]);
    const [gone] = reconcileReminders([r], epg, NOW);
    expect(gone!.status).toBe('removed');
    expect(scheduleReminders([gone!], NOW)).toEqual([]);
    const back = reconcileReminders([gone!], new EpgIndex([prog('Telejornal', NOW + 2 * H, NOW + 3 * H)]), NOW);
    expect(back[0]!.status).toBe('scheduled');
  });

  it('leaves reminders alone when the guide has nothing for that time or channel', () => {
    const empty: ReminderGuide = { range: () => [] };
    expect(reconcileReminders([r], empty, NOW)[0]).toBe(r);
    expect(reconcileReminders([r], undefined, NOW)[0]).toBe(r);
    const noEpg = { ...r, epgId: undefined };
    expect(reconcileReminders([noEpg], new EpgIndex([prog('Filme', NOW, NOW + 9 * H)]), NOW)[0]).toBe(noEpg);
  });
});

describe('reminders: sanitize', () => {
  it('drops invalid entries, defaults lead and status, dedupes, caps', () => {
    const good = make(prog('A', NOW + H, NOW + 2 * H));
    const out = sanitizeReminders([good, good, { channelKey: 'k', title: 'B', start: 5, stop: 1 }, { channelKey: 'k', title: 'C', start: 1, stop: 2, leadMinutes: 7, status: 'weird' }, null, 'x']);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ title: 'C', leadMinutes: 5, status: 'scheduled', id: reminderId('k', 1), channelName: 'k' });
    expect(sanitizeReminders({})).toEqual([]);
    const many = Array.from({ length: MAX_REMINDERS + 20 }, (_, i) => ({ channelKey: 'k', title: 't', start: i + 1, stop: i + 2 }));
    expect(sanitizeReminders(many)).toHaveLength(MAX_REMINDERS);
  });
});
