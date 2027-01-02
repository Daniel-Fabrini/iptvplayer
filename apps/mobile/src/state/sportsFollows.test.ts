import { backupParts } from './backup';
import { SPORTS_FOLLOWS_KEY, followIndex, sanitizeFollows, sportsFollows } from './sportsFollows';
import { isFollowedEvent } from '../screens/sports/sportsModel';

describe('sports follows (Os meus favoritos)', () => {
  beforeEach(() => { localStorage.clear(); sportsFollows.reload(); });

  it('follows and unfollows by normalised name (accents, case, FC / SC / SAD ignored)', () => {
    sportsFollows.follow('team', 'FC Porto');
    expect(sportsFollows.isFollowed('team', 'Porto')).toBe(true);
    expect(sportsFollows.isFollowed('team', 'f.c. porto')).toBe(true);
    sportsFollows.follow('team', 'Porto'); // same team: not added twice
    expect(sportsFollows.get().items).toHaveLength(1);
    expect(sportsFollows.toggle('team', 'Porto')).toBe(false);
    expect(sportsFollows.get().items).toHaveLength(0);
  });

  it('is stored on the device and survives a reload', () => {
    sportsFollows.follow('competition', 'Liga Mock');
    sportsFollows.follow('athlete', 'Mock Fighter Silva');
    expect(JSON.parse(localStorage.getItem(SPORTS_FOLLOWS_KEY)!).items).toHaveLength(2);
    sportsFollows.reload();
    expect(sportsFollows.get().items.map((f) => f.kind)).toEqual(['athlete', 'competition']);
  });

  it('matches events of followed teams and competitions', () => {
    sportsFollows.follow('competition', 'Liga Portugal');
    sportsFollows.follow('team', 'Benfica');
    const idx = followIndex(sportsFollows.get());
    expect(isFollowedEvent({ competition: 'Liga Portugal Betclic', participants: ['Porto', 'Braga'] }, idx)).toBe(true);
    expect(isFollowedEvent({ competition: 'Taça', participants: ['SL Benfica', 'Porto'] }, idx)).toBe(true);
    expect(isFollowedEvent({ competition: 'Premier League', participants: ['Arsenal', 'Chelsea'] }, idx)).toBe(false);
  });

  it('sanitises damaged records (unknown kinds, empty names, duplicates)', () => {
    const s = sanitizeFollows({ version: 1, items: [{ kind: 'team', name: ' Benfica ' }, { kind: 'team', name: 'SL Benfica' }, { kind: 'x', name: 'a' }, { kind: 'competition', name: '' }, 'junk'] });
    expect(s.items.map((f) => `${f.kind}:${f.name}`)).toEqual(['team:Benfica']);
    expect(sanitizeFollows(null).items).toEqual([]);
  });

  it('is part of backups: merge keeps both, replace takes the backup', async () => {
    const part = backupParts().find((p) => p.id === 'sports')!;
    expect(part).toBeDefined();
    sportsFollows.follow('team', 'Benfica');
    const data = part.export({ includeSecrets: false });
    expect(part.summarize(data).counts).toEqual({ follows: 1 });
    localStorage.clear(); sportsFollows.reload();
    sportsFollows.follow('team', 'Porto');
    await part.import(data, { mode: 'merge', idMap: {}, parentalAuthorised: false });
    expect(sportsFollows.get().items.map((f) => f.name).sort()).toEqual(['Benfica', 'Porto']);
    await part.import(data, { mode: 'replace', idMap: {}, parentalAuthorised: false });
    expect(sportsFollows.get().items.map((f) => f.name)).toEqual(['Benfica']);
  });
});
