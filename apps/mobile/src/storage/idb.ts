/**
 * Minimal promise wrapper over IndexedDB (no dependency). One database, a few object stores.
 * Real playlists (tens of thousands of channels) and guides don't fit localStorage's ~5 MB.
 *
 * One cached connection. Android WebView may close it behind our back (`close` event: backing store
 * reset, memory pressure at cold start) or fail the first open transiently ("UnknownError: Internal
 * error opening backing store"). A request that meets a closed connection (`InvalidStateError`) or a
 * transient open failure is retried ONCE on a fresh connection: every operation here is idempotent
 * (get / put / delete / getAll), so the retry cannot duplicate data. Real failures still reject, with
 * their technical cause recorded in `idb.lastError` and the console.
 */
export const STORES = ['sources', 'channels', 'epg', 'keys', 'meta', 'vod'] as const;
export type StoreName = (typeof STORES)[number];

const DB_NAME = 'nexus';
const DB_VERSION = 3; // v2: 'vod' store (Xtream movies/series); v3: drops the 'sports' cache of the removed Matchday (0.5.0)

let dbPromise: Promise<IDBDatabase> | null = null;
let lastError: { op: string; name: string; message: string; at: number } | undefined;

/** Errors worth one more attempt on a fresh connection (closed / closing connection, transient backend failure). */
const TRANSIENT = new Set(['InvalidStateError', 'UnknownError', 'TransactionInactiveError']);
const nameOf = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '');
const transient = (e: unknown) => TRANSIENT.has(nameOf(e));

function record(op: string, e: unknown): void {
  const name = nameOf(e) || 'Error';
  const message = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  lastError = { op, name, message, at: Date.now() };
  // Technical cause for diagnostics (adb logcat shows WebView console messages).
  console.warn(`[nexus/idb] ${op} failed: ${name}: ${message}`);
}

function openOnce(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available in this browser.'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      if (req.result.objectStoreNames.contains('sports')) req.result.deleteObjectStore('sports');
    };
    req.onsuccess = () => {
      const db = req.result;
      const forget = () => { if (current === db) { current = null; dbPromise = null; } };
      // Another page asks for a newer version, or the browser closed the connection: the next request opens a new one.
      db.onversionchange = () => { db.close(); forget(); };
      db.onclose = forget;
      current = db;
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Could not open storage.'));
    req.onblocked = () => reject(Object.assign(new Error('Storage is blocked by another NEXUS tab. Close other tabs and retry.'), { name: 'BlockedError' }));
  });
}

let current: IDBDatabase | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const p = openOnce()
    .catch((e: unknown) => { if (!transient(e)) throw e; record('open (retrying)', e); return openOnce(); })
    .catch((e: unknown) => { record('open', e); throw e; });
  dbPromise = p;
  // A failed open is never cached: the next request (or Retry) starts from scratch.
  p.catch(() => { if (dbPromise === p) dbPromise = null; });
  return p;
}

function once<T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode); // throws InvalidStateError on a closed connection
    const req = op(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted (quota exceeded?).'));
  }));
}

function run<T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return once(store, mode, op).catch((e: unknown) => {
    if (!transient(e)) { record(`${mode} ${store}`, e); throw e; }
    record(`${mode} ${store} (retrying on a new connection)`, e);
    // The connection is unusable: drop it and try once more on a fresh one.
    const stale = current;
    current = null; dbPromise = null;
    try { stale?.close(); } catch { /* already closed */ }
    return once(store, mode, op).catch((e2: unknown) => { record(`${mode} ${store}`, e2); throw e2; });
  });
}

export const idb = {
  get: <T>(store: StoreName, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
  set: <T>(store: StoreName, key: string, value: T) => run(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined),
  delete: (store: StoreName, key: string) => run(store, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  all: <T>(store: StoreName) => run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
  /** The last storage failure (operation, DOMException name, message), for diagnostics. */
  get lastError() { return lastError; },
  /** Test helper: drop the cached connection (fake-indexeddb resets between tests). */
  _reset() { dbPromise?.then((db) => db.close()).catch(() => {}); dbPromise = null; current = null; lastError = undefined; },
};
