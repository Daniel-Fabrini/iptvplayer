export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export type SourceErrorKind =
  | 'network'        // unreachable, DNS, offline — or blocked by the browser (CORS)
  | 'timeout'
  | 'http'           // non-2xx response
  | 'auth'           // credentials rejected
  | 'expired'        // provider account expired / disabled
  | 'invalid'        // payload isn't a playlist / guide / API response
  | 'empty';         // valid but no channels

export class SourceError extends Error {
  constructor(readonly kind: SourceErrorKind, message: string, readonly status?: number) {
    super(message);
    this.name = 'SourceError';
  }
}

export interface FetchOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Fetches bytes with a timeout and maps failures onto SourceError kinds. */
export async function fetchBytes(url: string, { fetch: f = globalThis.fetch.bind(globalThis), timeoutMs = 30_000, signal }: FetchOptions = {}): Promise<Uint8Array> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort);
  let res: Response;
  try {
    res = await f(url, { signal: ctrl.signal });
  } catch (e) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new SourceError('timeout', `No response after ${Math.round(timeoutMs / 1000)}s.`);
    if (signal?.aborted) throw e;
    // fetch() rejects with TypeError for DNS/offline and for CORS — the browser hides which.
    throw new SourceError('network', 'The server could not be reached, or it does not allow access from a web browser (CORS).');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (res.status === 401 || res.status === 403) throw new SourceError('auth', `Access denied by the server (${res.status}).`, res.status);
  if (!res.ok) throw new SourceError('http', `The server answered ${res.status} ${res.statusText}`.trim() + '.', res.status);
  return new Uint8Array(await res.arrayBuffer());
}

/** Host part for display without exposing credentials ("user:pass@host/path?token" → "host"). */
export function displayHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^\w+:\/\//, '').split(/[/?#]/)[0]!.replace(/^.*@/, '');
  }
}
