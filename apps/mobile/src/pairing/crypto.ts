import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

/**
 * Pairing crypto shared by the phone page (pair.html) and the TV app; the Android shell implements the
 * same construction with javax.crypto (PairingCrypto.kt). See docs/qr-onboarding.md.
 *
 * - key  = HKDF-SHA256(ikm = 32-byte secret from the QR fragment, salt = sessionId, info = "nexus-pair-v1", 32 bytes)
 * - code = HKDF-SHA256(secret, salt = sessionId, info = "nexus-pair-confirm", 4 bytes) → uint32 mod 10000, 4 digits
 * - AES-256-GCM, 12-byte random nonce, associated data = "<sessionId>|<counter>" (counter strictly increasing)
 *
 * The phone page is served over plain http on the LAN, where crypto.subtle does not exist (not a secure
 * context), hence the audited @noble libraries instead of WebCrypto.
 */
export const PAIR_INFO = 'nexus-pair-v1';
export const CONFIRM_INFO = 'nexus-pair-confirm';
export const SECRET_BYTES = 32;
export const NONCE_BYTES = 12;

const utf8 = new TextEncoder();
const utf8d = new TextDecoder('utf-8', { fatal: true });

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict base64url (no padding, no other characters). Throws on invalid input. */
export function b64urlDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new Error('invalid base64url');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function deriveKey(secret: Uint8Array, sessionId: string): Uint8Array {
  if (secret.length !== SECRET_BYTES) throw new Error('invalid secret');
  return hkdf(sha256, secret, utf8.encode(sessionId), utf8.encode(PAIR_INFO), 32);
}

/** The 4-digit code both screens show so the user can check they talk to each other. */
export function confirmCode(secret: Uint8Array, sessionId: string): string {
  const b = hkdf(sha256, secret, utf8.encode(sessionId), utf8.encode(CONFIRM_INFO), 4);
  const n = new DataView(b.buffer, b.byteOffset, 4).getUint32(0);
  return String(n % 10000).padStart(4, '0');
}

/** What travels in the body of /hello and /submit. */
export interface SealedMessage { v: 1; c: number; n: string; ct: string }

export const aad = (sessionId: string, counter: number) => utf8.encode(`${sessionId}|${counter}`);

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out); // available on insecure (http) pages too, unlike crypto.subtle
  return out;
}

export function seal(key: Uint8Array, sessionId: string, counter: number, message: unknown, nonce: Uint8Array = randomBytes(NONCE_BYTES)): SealedMessage {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new Error('invalid counter');
  const ct = gcm(key, nonce, aad(sessionId, counter)).encrypt(utf8.encode(JSON.stringify(message)));
  return { v: 1, c: counter, n: b64urlEncode(nonce), ct: b64urlEncode(ct) };
}

/**
 * Receiver side (mirrors PairingSession.kt; used by tests and by a future TS receiver). Rejects tampering
 * (GCM tag), a counter that is not higher than the last accepted one, and a nonce seen before.
 */
export class Opener {
  private last = -1;
  private nonces = new Set<string>();
  constructor(private readonly key: Uint8Array, private readonly sessionId: string) {}

  open<T = unknown>(m: SealedMessage): T {
    if (!m || m.v !== 1 || !Number.isSafeInteger(m.c) || typeof m.n !== 'string' || typeof m.ct !== 'string') throw new Error('malformed');
    if (m.c <= this.last) throw new Error('replay');
    if (this.nonces.has(m.n)) throw new Error('replay');
    const nonce = b64urlDecode(m.n);
    if (nonce.length !== NONCE_BYTES) throw new Error('malformed');
    const plain = gcm(this.key, nonce, aad(this.sessionId, m.c)).decrypt(b64urlDecode(m.ct)); // throws on tampering
    this.last = m.c;
    this.nonces.add(m.n);
    return JSON.parse(utf8d.decode(plain)) as T;
  }
}
