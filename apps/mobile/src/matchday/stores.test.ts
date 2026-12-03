import { mapFootballDataMatch } from '@nexus/core';
import { matchdaySettings, sanitizeMatchdaySettings, sanitizeRelayUrl, relayApiRoot, MATCHDAY_SETTINGS_KEY } from './settings';
import { timeZoneStore, TIMEZONE_KEY } from './timezone';
import { matchdayStore, MATCHDAY_KEY } from './store';
import { inbox, INBOX_KEY, INBOX_MAX } from './inbox';
import { formatTime } from '../i18n';
import { createBackup, openBackup, restoreBackup } from '../state/backup';
import { fdMatch } from './fixtures';

const match = (id: number, status = 'TIMED', date = '2026-12-05T20:30:00Z') => mapFootballDataMatch(fdMatch(id, date, status))!;

describe('Matchday settings', () => {
  it('defaults to no source, monograms and delayed scores', () => {
    expect(matchdaySettings.get()).toEqual({ source: 'none', relayUrl: '', crests: false, livePlan: false });
  });

  it('validates relay URLs and only allows the relay source with a URL', () => {
    expect(sanitizeRelayUrl(' https://relay.example/v4/ ')).toBe('https://relay.example/v4');
    expect(sanitizeRelayUrl('ftp://x')).toBe('');
    expect(sanitizeRelayUrl('https://u:p@relay.example')).toBe('');
    expect(sanitizeRelayUrl('https://relay.example/?token=1')).toBe('');
    expect(relayApiRoot('https://relay.example')).toBe('https://relay.example/v4');
    expect(relayApiRoot('https://relay.example/v4')).toBe('https://relay.example/v4');
    expect(sanitizeMatchdaySettings({ source: 'relay', relayUrl: 'nope' }).source).toBe('none');
    expect(sanitizeMatchdaySettings({ source: 'device', crests: 'yes' })).toEqual({ source: 'device', relayUrl: '', crests: false, livePlan: false });
  });

  it('persists and never stores anything that looks like a key', () => {
    matchdaySettings.update({ source: 'relay', relayUrl: 'https://relay.example', crests: true, apiKey: 'secret' } as never);
    const raw = localStorage.getItem(MATCHDAY_SETTINGS_KEY)!;
    expect(JSON.parse(raw)).toEqual({ source: 'relay', relayUrl: 'https://relay.example', crests: true, livePlan: false });
    matchdaySettings.reload();
    expect(matchdaySettings.get().crests).toBe(true);
  });
});

describe('App time zone', () => {
  it('follows the device by default and applies a chosen zone to app formatting', () => {
    expect(timeZoneStore.followsDevice()).toBe(true);
    const at = Date.UTC(2026, 6, 1, 18, 0);
    timeZoneStore.set('Asia/Tokyo');
    expect(localStorage.getItem(TIMEZONE_KEY)).toBe('Asia/Tokyo');
    expect(formatTime(at, 'en')).toMatch(/03:00/); expect(formatTime(at, 'pt-PT')).toBe('03:00');
    timeZoneStore.set('Europe/Lisbon'); // summer time: UTC+1
    expect(formatTime(at, 'pt-PT')).toBe('19:00');
    timeZoneStore.set('Not/AZone');
    expect(timeZoneStore.get()).toBe('Europe/Lisbon');
    timeZoneStore.set(null);
    expect(timeZoneStore.followsDevice()).toBe(true);
    expect(localStorage.getItem(TIMEZONE_KEY)).toBeNull();
  });
});

describe('Follows, favourites and links', () => {
  it('follows with reminders, updates them and unfollows', () => {
    const m = match(1);
    matchdayStore.follow(m, [15, 0, 7 as never], 1000);
    expect(matchdayStore.get().follows['fd:1']).toMatchObject({ reminders: [15, 0], home: 'Sporting Clube de Portugal', followedAt: 1000 });
    matchdayStore.setReminders('fd:1', []);
    expect(matchdayStore.get().follows['fd:1']!.reminders).toEqual([]);
    matchdayStore.reload();
    expect(matchdayStore.isFollowed('fd:1')).toBe(true);
    matchdayStore.unfollow('fd:1');
    expect(matchdayStore.isFollowed('fd:1')).toBe(false);
  });

  it('toggles favourites and manual links, and drops invalid stored data', () => {
    matchdayStore.toggleTeam({ id: '498', name: 'Sporting CP' });
    matchdayStore.toggleCompetition({ id: '2017', name: 'Primeira Liga' });
    matchdayStore.addLink('fd:1', 'src:sporttv1');
    matchdayStore.addLink('fd:1', 'src:sporttv1');
    expect(matchdayStore.get().links).toEqual({ 'fd:1': ['src:sporttv1'] });
    matchdayStore.removeLink('fd:1', 'src:sporttv1');
    expect(matchdayStore.get().links).toEqual({});
    matchdayStore.toggleTeam({ id: '498', name: '' });
    expect(matchdayStore.get().teams).toEqual({});
    localStorage.setItem(MATCHDAY_KEY, JSON.stringify({ follows: { x: { id: 'bad id!', start: 1 }, y: { id: 'fd:2', start: 'x' } }, teams: { '1': { name: 'A' } }, links: { 'fd:3': [1, 'k'] } }));
    matchdayStore.reload();
    expect(matchdayStore.get()).toEqual({ follows: {}, teams: { '1': { id: '1', name: 'A' } }, competitions: {}, links: { 'fd:3': ['k'] } });
  });
});

describe('Inbox', () => {
  const n = (i: number) => ({ key: `fd:${i}:reminder15:1`, type: 'reminder15' as const, matchId: `fd:${i}`, at: i, start: 1 });

  it('keeps notices unique by key, newest first, at most 100', () => {
    expect(inbox.add([n(1), n(1)])).toHaveLength(1);
    expect(inbox.add([n(1)])).toHaveLength(0);
    inbox.add(Array.from({ length: 150 }, (_, i) => n(i + 2)));
    const items = inbox.get();
    expect(items).toHaveLength(INBOX_MAX);
    expect(items[0]!.matchId).toBe('fd:151');
    expect(new Set(items.map((x) => x.key)).size).toBe(INBOX_MAX);
    expect(JSON.parse(localStorage.getItem(INBOX_KEY)!)).toHaveLength(INBOX_MAX);
  });

  it('accepts notices from the Android shell, rejects malformed ones, tracks unread', () => {
    expect(inbox.receiveNative(JSON.stringify({ key: 'fd:9:started:5', type: 'started', matchId: 'fd:9', at: 10, start: 5 }))).toBe(true);
    expect(inbox.receiveNative('{"key":"x","type":"hack","matchId":"fd:1","at":1,"start":1}')).toBe(false);
    expect(inbox.receiveNative('not json')).toBe(false);
    expect(inbox.unread()).toBe(1);
    inbox.markAllRead();
    expect(inbox.unread()).toBe(0);
    inbox.clear();
    expect(inbox.get()).toEqual([]);
  });
});

describe('Matchday backup', () => {
  it('exports settings, follows, favourites and links (never a key) and restores them', async () => {
    matchdaySettings.update({ source: 'relay', relayUrl: 'https://relay.example', crests: true });
    timeZoneStore.set('America/Sao_Paulo');
    matchdayStore.follow(match(1), [30]);
    matchdayStore.toggleTeam({ id: '498', name: 'Sporting CP' });
    matchdayStore.addLink('fd:1', 'src:ch1');
    const file = await createBackup();
    const part = file.parts!.matchday as Record<string, unknown>;
    expect(JSON.stringify(part)).not.toMatch(/key|token/i);
    expect(part.timeZone).toBe('America/Sao_Paulo');

    localStorage.clear();
    matchdaySettings.reload(); matchdayStore.reload(); timeZoneStore.reload();
    expect(matchdayStore.get().follows).toEqual({});

    const result = await restoreBackup(await openBackup(file), { mode: 'merge', parentalAuthorised: false });
    expect(result.restored).toContain('matchday');
    expect(matchdaySettings.get()).toMatchObject({ source: 'relay', relayUrl: 'https://relay.example', crests: true });
    expect(timeZoneStore.get()).toBe('America/Sao_Paulo');
    expect(matchdayStore.get().follows['fd:1']!.reminders).toEqual([30]);
    expect(matchdayStore.get().teams['498']).toBeDefined();
    expect(matchdayStore.get().links['fd:1']).toEqual(['src:ch1']);
  });
});
