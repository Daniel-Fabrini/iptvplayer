/**
 * Minimal promise wrapper over IndexedDB (no dependency). One database, a few object stores.
 * Real playlists (tens of thousands of channels) and guides don't fit localStorage's ~5 MB.
 */
export const STORES = ['sources', 'channels', 'epg', 'keys', 'meta', 'vod'] as const;
export type StoreName = (typeof STORES)[number];

const DB_NAME = 'nexus';
const DB_VERSION = 3; // v2: 'vod' store (Xtream movies/series); v3: drops the 'sports' cache of the removed Matchday (0.5.0)

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available in this browser.'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      if (req.result.objectStoreNames.contains('sports')) req.result.deleteObjectStore('sports');
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => reject(new Error('Storage is blocked by another NEXUS tab. Close other tabs and retry.'));
  });
  return dbPromise;
}

function run<T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = op(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted (quota exceeded?).'));
  }));
}

export const idb = {
  get: <T>(store: StoreName, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
  set: <T>(store: StoreName, key: string, value: T) => run(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined),
  delete: (store: StoreName, key: string) => run(store, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  all: <T>(store: StoreName) => run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
  /** Test helper: drop the cached connection (fake-indexeddb resets between tests). */
  _reset() { dbPromise?.then((db) => db.close()).catch(() => {}); dbPromise = null; },
};
