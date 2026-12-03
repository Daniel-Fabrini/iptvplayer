import { idb, STORES } from '../storage/idb';
import { idbSportsCache } from './cache';

const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

describe('Matchday IndexedDB cache', () => {
  it('upgrades a v2 database to v3 without losing existing data', async () => {
    const open = indexedDB.open('nexus', 2);
    open.onupgradeneeded = () => { for (const s of ['sources', 'channels', 'epg', 'keys', 'meta', 'vod']) open.result.createObjectStore(s); };
    const db = await req(open);
    await new Promise<void>((res) => { const tx = db.transaction('sources', 'readwrite'); tx.objectStore('sources').put({ id: 'a' }, 'a'); tx.oncomplete = () => res(); });
    db.close();

    expect(STORES).toContain('sports');
    expect(await idb.get('sources', 'a')).toEqual({ id: 'a' });
    await idbSportsCache.putDay('Europe/Lisbon', '2026-12-05', { matches: [], fetchedAt: 5 });
    expect(await idbSportsCache.getDay('Europe/Lisbon', '2026-12-05')).toEqual({ matches: [], fetchedAt: 5 });
    expect(await idb.get('sports', 'day:Europe/Lisbon:2026-12-05')).toBeDefined();
  });
});
