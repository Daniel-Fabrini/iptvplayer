import { idb } from './idb';
import { SourceManager } from '../sources/SourceManager';

/**
 * Auditoria TV 3, #4: "Não foi possível carregar suas listas" on launch, Retry works. The first read met
 * a connection the WebView had closed (InvalidStateError) or a transient open failure (UnknownError);
 * the failure dropped the cached connection, so the second attempt succeeded. Reads now retry once on a
 * fresh connection, so the first attempt succeeds.
 */
describe('idb: transient failures at start-up', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a closed connection (InvalidStateError on the first transaction) is reopened: the first read succeeds', async () => {
    await idb.set('meta', 'k', 'v');
    const real = IDBDatabase.prototype.transaction;
    let calls = 0;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      if (calls++ === 0) throw new DOMException('The database connection is closing.', 'InvalidStateError');
      return real.apply(this, args);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(idb.get('meta', 'k')).resolves.toBe('v');
    expect(calls).toBe(2);
    expect(idb.lastError?.name).toBe('InvalidStateError'); // technical cause kept for diagnostics
  });

  it('a transient open failure (UnknownError) is retried once; data is untouched', async () => {
    await idb.set('sources', 'a', { id: 'a' });
    idb._reset();
    const real = indexedDB.open.bind(indexedDB);
    let opens = 0;
    vi.spyOn(indexedDB, 'open').mockImplementation((name: string, version?: number) => {
      if (opens++ > 0) return real(name, version);
      const fake = { error: new DOMException('Internal error opening backing store', 'UnknownError') } as unknown as IDBOpenDBRequest;
      Object.defineProperty(fake, 'onerror', { set: (f: () => void) => { setTimeout(f, 0); } });
      return fake;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(idb.all('sources')).resolves.toEqual([{ id: 'a' }]);
    expect(opens).toBe(2);
  });

  it('a real failure still rejects (and is not cached: the next call opens again)', async () => {
    idb._reset();
    const real = indexedDB.open.bind(indexedDB);
    let opens = 0;
    vi.spyOn(indexedDB, 'open').mockImplementation((name: string, version?: number) => {
      if (opens++ > 0) return real(name, version);
      const fake = { error: new DOMException('Quota', 'QuotaExceededError') } as unknown as IDBOpenDBRequest;
      Object.defineProperty(fake, 'onerror', { set: (f: () => void) => { setTimeout(f, 0); } });
      return fake;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(idb.get('meta', 'x')).rejects.toThrow('Quota');
    await expect(idb.get('meta', 'x')).resolves.toBeUndefined();
  });

  it('start-up sequence: the source list is read on the first attempt, without duplicates, after the connection was dropped', async () => {
    const first = new SourceManager();
    await first.list(); // seeds the demo source
    const real = IDBDatabase.prototype.transaction;
    let failed = false;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      if (!failed) { failed = true; throw new DOMException('The database connection is closing.', 'InvalidStateError'); }
      return real.apply(this, args);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fresh = new SourceManager(); // the app starting again
    const list = await fresh.list();
    expect(list.map((s) => s.id)).toEqual(['demo']);
    expect(failed).toBe(true);
  });
});
