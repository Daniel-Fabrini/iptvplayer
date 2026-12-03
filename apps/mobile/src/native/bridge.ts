import type { FetchLike } from '@nexus/core';

/**
 * Bridge to the NEXUS Android shell (apps/android). The shell injects `window.NexusAndroid`
 * into its WebView; in a normal browser it is absent and every helper here is a no-op.
 *
 * - play(): hands playback to the native Media3 player (HLS, DASH, MPEG-TS, progressive).
 * - httpGet(): native HTTP for playlists / guides / Xtream API (no browser CORS restriction).
 */
export interface NexusAndroidBridge {
  /** JSON-encoded NativePlayRequest. */
  play(request: string): void;
  /** Starts a GET; the shell answers through window.__nexusNative.resolve(id, status, base64, error). */
  httpGet(id: string, url: string): void;
  /** Version of the shell, for diagnostics. */
  version(): string;
}

export interface NativePlayItem {
  key: string;
  title: string;
  url: string;
  number?: number;
}

export interface NativePlayRequest {
  live: boolean;
  /** Index into `items` of the item to start with. */
  index: number;
  /** Neighbouring channels for previous/next zapping inside the native player. */
  items: NativePlayItem[];
  /** Resume position (VOD), seconds. */
  startAt?: number;
  userAgent?: string;
  referrer?: string;
}

declare global {
  interface Window {
    NexusAndroid?: NexusAndroidBridge;
    __nexusNative?: { resolve(id: string, status: number, base64: string | null, error: string | null): void };
  }
}

export const nativeBridge = (): NexusAndroidBridge | undefined => (typeof window !== 'undefined' ? window.NexusAndroid : undefined);

/** Builds a play request with at most `window` neighbours on each side (keeps the intent small for 10k-channel lists). */
export function buildPlayRequest(
  items: readonly NativePlayItem[], currentKey: string, opts: { live: boolean; startAt?: number; hints?: Record<string, string> }, window = 200,
): NativePlayRequest {
  const i = Math.max(0, items.findIndex((x) => x.key === currentKey));
  const from = Math.max(0, i - window);
  const slice = items.slice(from, i + window + 1);
  return {
    live: opts.live,
    index: i - from,
    items: slice.length ? slice.map((x) => ({ key: x.key, title: x.title, url: x.url, number: x.number })) : [],
    startAt: opts.startAt,
    userAgent: opts.hints?.['http-user-agent'],
    referrer: opts.hints?.['http-referrer'],
  };
}

const b64ToBytes = (b64: string) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** A fetch() for SourceManager that goes through the native shell. Returns undefined in a browser. */
export function nativeFetch(bridge: NexusAndroidBridge | undefined = nativeBridge()): FetchLike | undefined {
  if (!bridge) return undefined;
  const pending = new Map<string, { resolve: (r: Response) => void; reject: (e: unknown) => void }>();
  let seq = 0;
  window.__nexusNative = {
    resolve(id, status, base64, error) {
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (error || status === 0) p.reject(new TypeError(error ?? 'Network error'));
      else p.resolve(new Response(base64 ? (b64ToBytes(base64) as BodyInit) : null, { status }));
    },
  };
  return (url, init) => new Promise<Response>((resolve, reject) => {
    const id = `r${++seq}`;
    pending.set(id, { resolve, reject });
    init?.signal?.addEventListener('abort', () => { if (pending.delete(id)) reject(init.signal!.reason); });
    bridge.httpGet(id, url);
  });
}
