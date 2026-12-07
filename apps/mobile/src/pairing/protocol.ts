/**
 * "Configurar através do telemóvel": what the phone sends and how the pairing URL looks.
 * Shared by the phone page (pair.html), the TV screen and tests. Mirrored in PairingLogic.kt.
 */

/** The configuration typed on the phone. Never logged; credentials end up only in SourceManager's sealed storage. */
export type PairPayload =
  | { type: 'xtream'; name: string; server: string; username: string; password: string }
  | { type: 'm3u-url'; name: string; url: string };

export const LIMITS = { name: 60, url: 2048, user: 256, password: 256 } as const;
export const SESSION_TTL_MS = 5 * 60_000;
export const MAX_FAILURES = 5;
export const DEFAULT_NAME = 'A minha lista';

/** Field-level problems the phone form reports (message keys of the phone page dictionary). */
export type FieldError = 'required' | 'url' | 'tooLong';
export type FormErrors = Partial<Record<'name' | 'server' | 'username' | 'password' | 'url', FieldError>>;

export interface FormInput { type: 'xtream' | 'm3u-url'; name: string; server: string; username: string; password: string; url: string }

/** An http(s) address with a host. Xtream servers may omit the scheme (http is assumed, as in the TV form). */
export function isHttpUrl(value: string, allowNoScheme = false): boolean {
  const v = value.trim();
  if (!v || /\s/.test(v)) return false;
  const withScheme = allowNoScheme && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? `http://${v}` : v;
  try {
    const u = new URL(withScheme);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch {
    return false;
  }
}

/** Validates the phone form; returns the payload to send, or the field errors. */
export function validateForm(f: FormInput): { ok: true; payload: PairPayload } | { ok: false; errors: FormErrors } {
  const errors: FormErrors = {};
  const name = f.name.trim() || DEFAULT_NAME;
  if (name.length > LIMITS.name) errors.name = 'tooLong';
  if (f.type === 'xtream') {
    const server = f.server.trim();
    const username = f.username.trim();
    if (!server) errors.server = 'required';
    else if (server.length > LIMITS.url) errors.server = 'tooLong';
    else if (!isHttpUrl(server, true)) errors.server = 'url';
    if (!username) errors.username = 'required';
    else if (username.length > LIMITS.user) errors.username = 'tooLong';
    if (!f.password) errors.password = 'required';
    else if (f.password.length > LIMITS.password) errors.password = 'tooLong';
    if (Object.keys(errors).length) return { ok: false, errors };
    return { ok: true, payload: { type: 'xtream', name, server, username, password: f.password } };
  }
  const url = f.url.trim();
  if (!url) errors.url = 'required';
  else if (url.length > LIMITS.url) errors.url = 'tooLong';
  else if (!isHttpUrl(url)) errors.url = 'url';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, payload: { type: 'm3u-url', name, url } };
}

/** Re-validates what arrived on the TV (the shell validated it too; the page never trusts the bridge blindly). */
export function parsePayload(v: unknown): PairPayload | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  const r = validateForm({ type: o.type === 'xtream' ? 'xtream' : 'm3u-url', name: s('name'), server: s('server'), username: s('username'), password: s('password'), url: s('url') });
  if (o.type !== 'xtream' && o.type !== 'm3u-url') return undefined;
  return r.ok ? r.payload : undefined;
}

/** Host only, for the TV summary (never the path, query, user or password). */
export function summaryHost(p: PairPayload): string {
  const raw = p.type === 'xtream' ? p.server : p.url;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`).host;
  } catch {
    return '';
  }
}

export const SESSION_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * The URL in the QR code. The secret is only in the fragment (#k=…), which browsers never send to the
 * server, so it does not appear in requests, logs or the Referer. The trailing slash keeps the page's
 * relative asset URLs under /p/<sessionId>/.
 */
export function buildPairUrl(ip: string, port: number, sessionId: string, secretB64: string): string {
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) throw new Error('invalid ip');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid port');
  if (!SESSION_ID.test(sessionId)) throw new Error('invalid session');
  if (!/^[A-Za-z0-9_-]{43}$/.test(secretB64)) throw new Error('invalid secret');
  return `http://${ip}:${port}/p/${sessionId}/#k=${secretB64}`;
}

/** What the phone page reads from its own location. */
export function parsePairLocation(pathname: string, hash: string): { sessionId: string; secret: string } | undefined {
  const m = /^\/p\/([A-Za-z0-9_-]{22})\/?$/.exec(pathname);
  const k = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(hash);
  return m?.[1] && k?.[1] ? { sessionId: m[1], secret: k[1] } : undefined;
}

/** States reported by GET /p/<id>/status (plain JSON, contains no secrets). */
export type RemoteState = 'waiting' | 'connected' | 'received' | 'done' | 'failed' | 'expired' | 'closed';
export interface StatusResponse { state: RemoteState; result?: string }

/** Result keys the TV hands back with pairingResult (phone page translates them). */
export const RESULT_KEYS = ['ok', 'rejected', 'auth', 'network', 'empty', 'invalid', 'other'] as const;
export type ResultKey = (typeof RESULT_KEYS)[number];
