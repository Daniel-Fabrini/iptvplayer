export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

/**
 * Low-level failure kind (kept for compatibility with existing callers and tests).
 * New code should read `SourceError.code`, which is the user-facing taxonomy.
 */
export type SourceErrorKind =
  | 'network'        // unreachable, DNS, offline — or blocked by the browser (CORS)
  | 'timeout'
  | 'http'           // non-2xx response
  | 'auth'           // credentials rejected
  | 'expired'        // provider account expired / disabled
  | 'invalid'        // payload isn't a playlist / guide / API response, or invalid user input
  | 'empty'          // valid but no channels
  | 'cancelled';     // the user (or the app) cancelled the request

/**
 * User-facing error taxonomy. Apps translate `code` + `reason` + `params`; `message` is an English fallback.
 * - `network`: DNS, offline, timeout, TLS or CORS (a browser cannot tell these apart).
 * - `auth`: credentials rejected (HTTP 401/403, Xtream `auth=0`).
 * - `server`: the provider's server failed (HTTP 5xx, 429, unfollowable redirect).
 * - `not-found`: HTTP 404/410 — wrong address or the list was removed.
 * - `invalid-playlist`: the answer is not a playlist / guide / API response.
 * - `empty`: a valid answer with no channels.
 * - `expired`: the provider reports the account as expired or disabled.
 * - `invalid-input`: what the user typed is not usable (bad URL, missing name).
 * - `cancelled`: the user cancelled. Never recorded as a source error.
 * - `unknown`: anything else.
 */
export type SourceErrorCode =
  | 'network' | 'auth' | 'server' | 'not-found' | 'invalid-playlist' | 'empty' | 'expired'
  | 'invalid-input' | 'cancelled' | 'unknown';

/**
 * Fine-grained reason, used as a translation key by apps (`sourceError.<reason>`).
 * Every reason has an English `message` fallback in the error itself.
 */
export type SourceErrorReason =
  | 'unreachable' | 'timeout' | 'cancelled'
  | 'dns' | 'tls' | 'refused' | 'offline' | 'no-answer'
  | 'http-auth' | 'http-not-found' | 'http-server' | 'http-redirect' | 'http-other'
  | 'not-m3u' | 'not-xtream' | 'not-xmltv' | 'unexpected-response' | 'no-urls'
  | 'no-channels' | 'file-no-channels'
  | 'credentials-rejected' | 'account-status' | 'account-expired'
  | 'input-name' | 'input-url' | 'input-url-scheme' | 'input-credentials'
  | 'not-authorised' | 'no-secret' | 'source-missing' | 'gzip-unsupported' | 'unknown';

export type ErrorParams = Record<string, string | number>;

export interface SourceErrorDetail {
  code?: SourceErrorCode;
  reason?: SourceErrorReason;
  params?: ErrorParams;
}

/** Serializable form stored on a SourceRecord (no stack, no URLs, no credentials). */
export interface SourceErrorInfo {
  code: SourceErrorCode;
  reason: SourceErrorReason;
  params?: ErrorParams;
  status?: number;
  /** English fallback text. */
  message: string;
}

function defaultCode(kind: SourceErrorKind, status?: number): SourceErrorCode {
  switch (kind) {
    case 'network': case 'timeout': return 'network';
    case 'auth': return 'auth';
    case 'expired': return 'expired';
    case 'empty': return 'empty';
    case 'invalid': return 'invalid-playlist';
    case 'cancelled': return 'cancelled';
    case 'http': return status === undefined ? 'unknown' : httpCode(status);
  }
}

function defaultReason(kind: SourceErrorKind, code: SourceErrorCode): SourceErrorReason {
  if (kind === 'timeout') return 'timeout';
  if (kind === 'cancelled') return 'cancelled';
  switch (code) {
    case 'network': return 'unreachable';
    case 'auth': return 'http-auth';
    case 'server': return 'http-server';
    case 'not-found': return 'http-not-found';
    case 'invalid-playlist': return 'unexpected-response';
    case 'empty': return 'no-channels';
    case 'expired': return 'account-expired';
    default: return 'unknown';
  }
}

/** HTTP status → user-facing code. */
export function httpCode(status: number): SourceErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 410) return 'not-found';
  if (status >= 500 || status === 429 || (status >= 300 && status < 400)) return 'server';
  return 'unknown';
}

export class SourceError extends Error {
  readonly code: SourceErrorCode;
  readonly reason: SourceErrorReason;
  readonly params?: ErrorParams;

  constructor(readonly kind: SourceErrorKind, message: string, readonly status?: number, detail: SourceErrorDetail = {}) {
    super(message);
    this.name = 'SourceError';
    this.code = detail.code ?? defaultCode(kind, status);
    this.reason = detail.reason ?? defaultReason(kind, this.code);
    this.params = detail.params ?? (status !== undefined ? { status } : undefined);
  }

  /** Worth retrying automatically (with backoff): connectivity and server-side failures. */
  get transient(): boolean {
    return this.code === 'network' || this.code === 'server';
  }

  toInfo(): SourceErrorInfo {
    return { code: this.code, reason: this.reason, ...(this.params ? { params: this.params } : {}), ...(this.status !== undefined ? { status: this.status } : {}), message: this.message };
  }
}

/** Wraps anything thrown into a SourceError (unknown errors keep their message, code `unknown`). */
export function toSourceError(e: unknown): SourceError {
  if (e instanceof SourceError) return e;
  if (isAbortError(e)) return new SourceError('cancelled', 'Cancelled.');
  return new SourceError('http', e instanceof Error ? e.message : String(e), undefined, { code: 'unknown', reason: 'unknown' });
}

export function isAbortError(e: unknown): boolean {
  return (e instanceof SourceError && e.code === 'cancelled') || (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError');
}

export interface FetchOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const UNREACHABLE = 'The server could not be reached, or it does not allow access from a web browser (CORS).';

/**
 * A network failure whose cause is known. Native shells (Android) can tell DNS, TLS and refused
 * connections apart, unlike a browser's fetch(); they throw this (a TypeError, like fetch()).
 */
export type NetworkFailureKind = 'dns' | 'tls' | 'refused' | 'timeout' | 'offline' | 'other';
export class NetworkFailure extends TypeError {
  constructor(readonly failure: NetworkFailureKind) { super(`Network failure: ${failure}`); this.name = 'NetworkFailure'; }
}

const NETWORK_FAILURES: Record<Exclude<NetworkFailureKind, 'timeout' | 'other'>, string> = {
  dns: 'The server address was not found. Check that it is typed exactly as your provider sent it.',
  tls: 'A secure (https) connection to the server failed.',
  refused: 'The server refused the connection. Check the address and port.',
  offline: 'This device has no internet connection.',
};

/**
 * Fetches bytes with a timeout and maps failures onto SourceError codes.
 * - The timeout covers the whole download (headers and body), not just the first byte.
 * - Aborting `signal` rejects with `SourceError('cancelled')`.
 * - Redirects are followed by the platform fetch; a 3xx that reaches us could not be followed (`server`).
 * Error messages never contain the URL (it may embed credentials).
 */
export async function fetchBytes(url: string, { fetch: f = globalThis.fetch.bind(globalThis), timeoutMs = 30_000, signal, headers }: FetchOptions = {}): Promise<Uint8Array> {
  if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(new DOMException('timeout', 'TimeoutError')); }, timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort);
  const fail = (e: unknown): never => {
    if (e instanceof SourceError) throw e;
    if (signal?.aborted) throw new SourceError('cancelled', 'Cancelled.');
    if (timedOut) throw new SourceError('timeout', `No response after ${Math.round(timeoutMs / 1000)}s.`, undefined, { params: { seconds: Math.round(timeoutMs / 1000) } });
    if (e instanceof NetworkFailure) {
      if (e.failure === 'timeout') throw new SourceError('timeout', `No response after ${Math.round(timeoutMs / 1000)}s.`, undefined, { params: { seconds: Math.round(timeoutMs / 1000) } });
      if (e.failure !== 'other') throw new SourceError('network', NETWORK_FAILURES[e.failure], undefined, { reason: e.failure, ...(e.failure === 'dns' ? { params: { host: displayHost(url) } } : {}) });
      throw new SourceError('network', 'The server could not be reached.', undefined, { reason: 'no-answer' });
    }
    // fetch() rejects with TypeError for DNS/offline/TLS and for CORS — the browser hides which.
    throw new SourceError('network', UNREACHABLE);
  };
  try {
    let res: Response;
    try {
      res = await f(url, headers ? { signal: ctrl.signal, headers } : { signal: ctrl.signal });
    } catch (e) { return fail(e); }
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new SourceError('http', `The server answered with a redirect that could not be followed (${res.status}).`, res.status, { reason: 'http-redirect' });
    }
    if (res.status === 401 || res.status === 403) throw new SourceError('auth', `Access denied by the server (${res.status}).`, res.status);
    if (!res.ok) {
      const code = httpCode(res.status);
      const reason: SourceErrorReason = code === 'not-found' ? 'http-not-found' : code === 'server' ? 'http-server' : 'http-other';
      throw new SourceError('http', `The server answered ${res.status} ${res.statusText}`.trim() + '.', res.status, { code, reason });
    }
    try {
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) { return fail(e); }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Host part for display without exposing credentials ("user:pass@host/path?token" → "host"). */
export function displayHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^\w+:\/\//, '').split(/[/?#]/)[0]!.replace(/^.*@/, '');
  }
}

/** Waits `ms`, rejecting with `SourceError('cancelled')` if `signal` aborts first. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new SourceError('cancelled', 'Cancelled.'));
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new SourceError('cancelled', 'Cancelled.')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface RetryOptions {
  /** Total attempts including the first (default 3). */
  attempts?: number;
  /** First backoff in ms, doubled each retry (default 2000). */
  baseDelayMs?: number;
  signal?: AbortSignal;
  /** Called before each retry (attempt is 2-based). */
  onRetry?: (attempt: number, error: SourceError) => void;
  /** Injectable for tests. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Retries `run` on transient SourceErrors (network/server) with exponential backoff. */
export async function withRetry<T>(run: () => Promise<T>, { attempts = 3, baseDelayMs = 2000, signal, onRetry, wait = sleep }: RetryOptions = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      const err = toSourceError(e);
      if (!err.transient || attempt >= attempts || signal?.aborted) throw err;
      onRetry?.(attempt + 1, err);
      await wait(baseDelayMs * 2 ** (attempt - 1), signal);
    }
  }
}
