import type { EncryptedBlob } from '@nexus/core';
import { idb } from './idb';

/**
 * Encrypts source secrets at rest with AES-GCM-256.
 *
 * The key is generated with `extractable: false` and stored as a CryptoKey object in IndexedDB:
 * the browser can use it but script cannot read the raw key bytes, so a storage dump or
 * exported profile does not reveal passwords or credential-bearing URLs.
 * Limits: code running in this origin (e.g. XSS) can still ask the key to decrypt — CSP and
 * dependency hygiene address that. Native apps use the Android Keystore / Apple Keychain instead.
 */
const KEY_ID = 'source-secrets-v1';
const ALG = 'AES-GCM-256';

let keyPromise: Promise<CryptoKey> | null = null;

async function key(): Promise<CryptoKey> {
  keyPromise ??= (async () => {
    const existing = await idb.get<CryptoKey>('keys', KEY_ID);
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idb.set('keys', KEY_ID, k);
    return k;
  })().catch((e) => { keyPromise = null; throw e; });
  return keyPromise;
}

/** Chunked: spreading a multi-megabyte array into fromCharCode overflows the call stack. */
function b64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/**
 * A plain loop: `Uint8Array.from(atob(s), mapFn)` calls a function per byte through the iterator protocol
 * and took ~1.2 s of main thread for a 20k-channel list + 10k-title catalogue at start-up (perf run, Auditoria TV 3).
 */
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * `context` is authenticated (AES-GCM additional data) but not encrypted: a blob sealed for one
 * source/purpose (e.g. "src-1:secret") fails to open under another, so blobs can't be swapped.
 */
export async function seal(value: unknown, context = ''): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context) }, await key(), plain));
  return { alg: ALG, iv: b64(iv), data: b64(data) };
}

export async function open<T>(blob: EncryptedBlob, context = ''): Promise<T> {
  if (blob.alg !== ALG) throw new Error(`Unsupported secret format: ${blob.alg}`);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv), additionalData: new TextEncoder().encode(context) }, await key(), unb64(blob.data));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** Test helper. */
export function _resetSecretBox() { keyPromise = null; }
