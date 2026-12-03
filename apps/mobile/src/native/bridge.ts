import type { FetchLike } from '@nexus/core';

/**
 * Bridge to the NEXUS Android shell (apps/android). The shell injects `window.NexusAndroid`
 * into its WebView; in a normal browser it is absent and every helper here is a no-op.
 *
 * - play(): hands playback to the native Media3 player (HLS, DASH, MPEG-TS, progressive).
 * - nativeFetch(): playlists / guides / Xtream API via same-origin "/__nexus/fetch?url=…", answered by
 *   native HTTP in the shell (no CORS restriction, streamed, follows https→http redirects).
 */
export interface NexusAndroidBridge {
  /** JSON-encoded NativePlayRequest. False when the shell cannot play it (only http/https streams are accepted). */
  play(request: string): boolean;
  /** Version of the shell, for diagnostics. */
  version(): string;
  /** Keystore-encrypted settings (shell 0.3.1+). Null when absent; throws when a value cannot be decrypted. */
  secureGet?(key: string): string | null;
  /** True only once the value is stored and read back. Keys must start with "nexus.". */
  secureSet?(key: string, value: string): boolean;
  secureRemove?(key: string): boolean;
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
  /** Name of the list being zapped through, e.g. "Brazil · News" (native channel panel title). */
  listName?: string;
}

declare global {
  interface Window {
    NexusAndroid?: NexusAndroidBridge;
    /** Called by the Android shell on the system Back button; true when the page handled it. */
    __nexusBack?: () => boolean;
  }
}

export const nativeBridge = (): NexusAndroidBridge | undefined => (typeof window !== 'undefined' ? window.NexusAndroid : undefined);

/** Builds a play request with at most `window` neighbours on each side (keeps the intent small for 10k-channel lists). */
export function buildPlayRequest(
  items: readonly NativePlayItem[], currentKey: string, opts: { live: boolean; startAt?: number; hints?: Record<string, string>; listName?: string }, window = 200,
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
    listName: opts.listName,
  };
}

export const NATIVE_FETCH_PATH = '/__nexus/fetch';

/** A fetch() for SourceManager that goes through the native shell. Returns undefined in a browser. */
export function nativeFetch(bridge: NexusAndroidBridge | undefined = nativeBridge(), f: typeof fetch = (...a) => globalThis.fetch(...a)): FetchLike | undefined {
  if (!bridge) return undefined;
  return async (url, init) => {
    const res = await f(`${NATIVE_FETCH_PATH}?url=${encodeURIComponent(url)}`, { signal: init?.signal, cache: 'no-store' });
    // The shell reports network failures (DNS, refused, timeout) like fetch() does: TypeError.
    const err = res.headers.get('X-Nexus-Error');
    if (err) throw new TypeError(err);
    return res;
  };
}

/**
 * Android Back: closes the top-most open sheet/dialog (same path as Escape: the dialog's cancel
 * event) and reports whether it did. Otherwise the shell navigates back in history.
 */
export function handleSystemBack(doc: Document = document): boolean {
  const open = [...doc.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  const top = open[open.length - 1];
  if (!top) return false;
  const cancel = new Event('cancel', { cancelable: true });
  top.dispatchEvent(cancel);
  if (!cancel.defaultPrevented) top.close?.();
  return true;
}

export function installSystemBack(): void {
  window.__nexusBack = () => handleSystemBack();
}
