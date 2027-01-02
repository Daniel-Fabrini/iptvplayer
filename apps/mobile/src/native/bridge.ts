import { NetworkFailure, type FetchLike, type NetworkFailureKind } from '@nexus/core';
import { localeStore } from '../i18n/core';
import { library } from '../state/library';
import { playerPrefs, type NativePlayerPrefs } from '../state/playerPrefs';
import { receiveTrackChoice, receiveZapTime } from '../state/playbackMemory';
import type { TrackChoice } from '@nexus/core';
import { remoteBack } from '../layout/remoteNavigation';
import { receiveVariantChoice } from '../state/variantChoice';
import { receiveSubtitleChoice } from '../state/onlineSubtitles';
import { receiveSubtitlesResult } from './subtitles';
import { receiveFootballData } from './footballData';
import { receiveListing } from './listings';

/**
 * Bridge to the PIPO Android shell (apps/android). The shell injects `window.NexusAndroid`
 * into its WebView; in a normal browser it is absent and every helper here is a no-op.
 *
 * - play(): hands playback to the native Media3 player (HLS, DASH, MPEG-TS, progressive).
 * - nativeFetch(): playlists / guides / Xtream API via same-origin "/__nexus/fetch?url=…", answered by
 *   native HTTP in the shell (no CORS restriction, streamed, follows https→http redirects).
 * - setLocale(): native player strings follow the app language.
 * - window.__nexusProgress / __nexusPlayerPref: what the native player hands back (see installNativeHooks).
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
  /** Saves a JSON backup where the user chooses (shell 0.4.0+). Result via window.__nexusSaveResult. */
  saveDocument?(name: string, mime: string, text: string): boolean;
  /** App language for native screens: "pt-PT", "pt-BR" or "en" (shell 0.4+). */
  setLocale?(tag: string): boolean;
  /**
   * Programme reminders (shell 0.7+): replaces every scheduled alarm with this JSON array of
   * ScheduledAlarm (see @nexus/core reminders). False when the JSON is invalid.
   */
  remindersSchedule?(json: string): boolean;
  /** "granted" | "denied" | "default" (Android 13+ not asked yet). */
  notificationStatus?(): string;
  /** Asks for POST_NOTIFICATIONS (Android 13+). Result via window.__nexusNotifications(status). */
  requestNotifications?(): boolean;
  /** True when exact alarms are allowed (always before Android 12). */
  exactAlarms?(): boolean;
  /** Opens the system screen to allow exact alarms (Android 12+). */
  openExactAlarmSettings?(): boolean;
  /**
   * Auto frame rate (shell 0.8+): true only when this display offers more than one refresh rate at its
   * current resolution, so matching the video frame rate can actually change something.
   */
  autoFrameRateSupported?(): boolean;
  /** True when "only when seamless" can work (Android 11+); otherwise only "always" switches. */
  autoFrameRateSeamless?(): boolean;
  /**
   * "Configurar através do telemóvel" (shell 0.9+, see pairing/tvPairing.ts and docs/qr-onboarding.md):
   * starts the LAN pairing server. JSON {sessionId, url, ip, port, expiresAt, ssidAvailable} or {error}.
   */
  pairingStart?(): string;
  pairingStop?(): boolean;
  /** The TV's verdict for the phone page (result key: ok, rejected, auth, network, empty, invalid, other). */
  pairingResult?(sessionId: string, ok: boolean, resultKey: string): boolean;
  /**
   * Live TV channel preview (shell 0.10+, see screens/live/preview.ts): one small native Media3 player placed
   * over the WebView. States come back through window.__nexusPreview(json).
   */
  previewSupported?(): boolean;
  /** JSON NativePreviewRequest; false when invalid (only http/https streams). Replaces any running preview. */
  previewStart?(request: string): boolean;
  /** The preview box in WebView pixels (CSS rect × devicePixelRatio); hidden when `visible` is false. */
  previewRect?(x: number, y: number, w: number, h: number, visible: boolean): boolean;
  previewMute?(muted: boolean): boolean;
  /** Stops and releases the preview player. */
  previewStop?(): boolean;
  /**
   * The previewed channel is opening full screen: the shell parks the preview player (still playing) so the
   * full-screen player continues it without reloading; released if no player takes it. Newer shells only.
   */
  previewHandoff?(): boolean;
  /** Licence JSON (see state/license.ts and docs/store/billing.md). Updates via window.__nexusLicense(json). */
  licenseInfo?(): string;
  /** Opens Play's purchase sheet for `nexus_lifetime`. False when billing is unavailable or not ready. */
  billingBuy?(): boolean;
  /** "Restaurar compra": asks Play again for owned purchases. */
  billingRestore?(): boolean;
  /**
   * Online subtitles from OpenSubtitles.com (see native/subtitles.ts): true only when this shell was built with an
   * API key. The key stays in the shell; the page only ever sees this flag, the results and the subtitle text.
   */
  subtitlesAvailable?(): boolean;
  /** JSON {id, params, languages} (core subtitleSearchParams / subtitleLanguages). Result via window.__nexusSubtitles. */
  subtitlesSearch?(request: string): boolean;
  /** JSON {id, fileId, incognito?}. Result (the subtitle's text) via window.__nexusSubtitles. */
  subtitlesDownload?(request: string): boolean;
  /**
   * A channel or film is about to be played (focus, preview, details page): the shell looks up its servers' names now
   * (DNS only; never a connection to the stream), so the start does not wait for them. Newer shells only.
   */
  prewarm?(key: string, url: string): boolean;
  /**
   * Official football data from football-data.org (see native/footballData.ts): true only when this shell was built with
   * an API key. The key stays in the shell; the page only ever sees this flag and the answers.
   */
  footballDataAvailable?(): boolean;
  /** JSON {id, path, query?}: one allow-listed request. Result via window.__nexusFootballData. */
  footballDataRequest?(request: string): boolean;
  /** The Sports hub's TV listings (Trivela, Onde Dá?; see native/listings.ts) can be fetched by this shell. */
  listingsAvailable?(): boolean;
  /** JSON {id, source}: one allow-listed listing page, trimmed by the shell. Result via window.__nexusListings. */
  listingsRequest?(request: string): boolean;
  /** Opens a listing's own page in the browser (its attribution). False when no browser can. */
  openListingSource?(source: string): boolean;
}

/** One channel for the native Live TV preview. */
export interface NativePreviewRequest {
  key: string;
  title: string;
  url: string;
  /** Current programme, for the native overlay (epoch ms). */
  programme?: NativeProgramme;
  userAgent?: string;
  referrer?: string;
  prefs?: NativePlayerPrefs;
  muted: boolean;
  /** Incognito (state/incognito.ts): the shell remembers nothing about this preview. */
  incognito?: boolean;
}

/** Per-series track memory sent with episode requests (see @nexus/core trackMemory). */
export interface NativeSeriesTracks {
  id: string;
  audio?: TrackChoice;
  subtitle?: TrackChoice;
}

/** One guide entry for the native mini-guide (epoch ms). */
export interface NativeProgramme { title: string; start: number; stop: number }

/** One version of a channel ("FHD", "HD²", "Alternativa 2"), for the native player's "Quality" list. */
export interface NativeVariant {
  key: string;
  /** The version's own channel name, e.g. "ESPN FHD²". */
  title: string;
  url: string;
  /** Short readable label, already translated ("FHD²", "Alternativa 2"). */
  label: string;
}

/** A subtitle found online that the viewer chose for an item before (this profile; state/onlineSubtitles.ts). */
export interface NativeChosenSubtitle {
  fileId: number;
  /** OpenSubtitles language code ("pt-br"). */
  language: string;
  release?: string;
  format: 'srt' | 'vtt';
}

/** VOD: what the native player searches on OpenSubtitles.com for one item ("Procurar legendas online"). */
export interface NativeSubtitleSearch {
  /** Search parameters without `languages` (core subtitleSearchParams). */
  params: Record<string, string>;
  /** OpenSubtitles language codes in the viewer's order of preference (core subtitleLanguages). */
  languages: string[];
  /** Applied when playback starts if the shell still has that file cached (it never downloads at start). */
  chosen?: NativeChosenSubtitle;
}

export interface NativePlayItem {
  key: string;
  title: string;
  url: string;
  /** VOD: the line under the title in the native player (the language version: "Dublado", "Legendado"…). */
  detail?: string;
  /** VOD, only when the shell offers online subtitles (subtitlesAvailable): what to search for this item. */
  subtitleSearch?: NativeSubtitleSearch;
  number?: number;
  /** Channel logo (http/https), shown in the player's top bar. */
  logo?: string;
  /** Now / next / later from the EPG (at most MAX_PROGRAMMES); absent when the guide has nothing. */
  programmes?: NativeProgramme[];
  /**
   * The channel's versions (2+, this item's own included), only ones the viewer may play: the native "Quality" list
   * switches between them like a channel change and reports the choice through window.__nexusVariantChoice.
   */
  variants?: NativeVariant[];
  /** The variant group id the choice is remembered under (organize.preferredVariant). */
  variantGroup?: string;
  /** The versions' keys in the default order (the default first). No automatic switching (removed after a device test). */
  variantOrder?: string[];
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
  /** Settings → Player, resolved for this content type. */
  prefs?: NativePlayerPrefs;
  /** Episodes: play the next item when one ends. */
  autoNext?: boolean;
  /** App language (fallback when setLocale is unavailable). */
  locale?: string;
  /** A programme from the provider's archive: the native player explains archive failures specifically. */
  catchup?: boolean;
  /** Episodes: the series and its remembered tracks; the player reports changes via __nexusTrackChoice. */
  series?: NativeSeriesTracks;
  /**
   * Incognito (state/incognito.ts): the native player keeps no trace of this playback — it queues no progress,
   * zapping-time or track-choice events for the web app and remembers no stream info. Absent = record as usual.
   */
  incognito?: boolean;
}

export const MAX_PROGRAMMES = 6;
/** Versions sent per channel (the native player accepts up to 16). */
export const MAX_VARIANTS = 12;

declare global {
  interface Window {
    NexusAndroid?: NexusAndroidBridge;
    /** Called by the Android shell on the system Back button; true when the page handled it. */
    __nexusBack?: () => boolean;
    /** Called by the Android shell with VOD progress from the native player (JSON). */
    __nexusProgress?: (json: string) => void;
    /** Called by the Android shell with a setting changed in the native player (JSON). */
    __nexusPlayerPref?: (json: string) => void;
    /** Called by the Android shell with the notification permission after requestNotifications(). */
    __nexusNotifications?: (status: string) => void;
    /** Called by the Android shell when the viewer picks an audio / subtitle track in an episode (JSON). */
    __nexusTrackChoice?: (json: string) => void;
    /** Called by the Android shell with a "selection → first frame" measurement (JSON {ms, kind}). */
    __nexusZap?: (json: string) => void;
    /** Called by the Android shell when the viewer picks another version of a channel in the native player (JSON {group, channel}). */
    __nexusVariantChoice?: (json: string) => void;
    /** Called by the Android shell with the Live TV preview state (JSON {key, state, error?} or {key, event: "open"}). */
    __nexusPreview?: (json: string) => void;
    /** Called by the Android shell whenever the licence / trial / purchase state changes (JSON, see state/license.ts). */
    __nexusLicense?: (json: string) => void;
    /** Called by the Android shell with the answer to subtitlesSearch / subtitlesDownload (JSON {id, ok, …}). */
    __nexusSubtitles?: (json: string) => void;
    /** Called by the Android shell when the viewer picks (or turns off) an online subtitle for an item (JSON {item, …}). */
    __nexusSubtitleChoice?: (json: string) => void;
    /** Called by the Android shell with the answer to footballDataRequest (JSON {id, ok, body | error, available?, reset?}). */
    __nexusFootballData?: (json: string) => void;
    /** Called by the Android shell with the answer to listingsRequest (JSON {id, source, ok, body | error, status?}). */
    __nexusListings?: (json: string) => void;
  }
}

export const nativeBridge = (): NexusAndroidBridge | undefined => (typeof window !== 'undefined' ? window.NexusAndroid : undefined);

export interface PlayRequestOptions {
  live: boolean;
  startAt?: number;
  hints?: Record<string, string>;
  listName?: string;
  prefs?: NativePlayerPrefs;
  autoNext?: boolean;
  locale?: string;
  catchup?: boolean;
  series?: NativeSeriesTracks;
  /** Incognito: the native player records nothing of this playback (see NativePlayRequest.incognito). */
  incognito?: boolean;
  /** Guide for one item (called only for the items actually sent). */
  guide?: (item: NativePlayItem & { epgId?: string }) => NativeProgramme[] | undefined;
  /** The versions of one item's channel, for the native "Quality" list (called only for the items actually sent). */
  variants?: (item: NativePlayItem) => { group: string; variants: NativeVariant[]; order?: string[] } | undefined;
}

/**
 * At most MAX_VARIANTS versions, always including the item's own one (device test, ESPN 4: a channel with many versions
 * lost its own among the first twelve, and with it the "Quality" button). The others are the first in the default order.
 */
function capVariants(list: NativeVariant[] | undefined, key: string, order?: readonly string[]): NativeVariant[] | undefined {
  if (!list || list.length <= MAX_VARIANTS) return list;
  const rank = new Map((order ?? []).map((k, i) => [k, i] as const));
  const mine = list.some((v) => v.key === key);
  const others = list.filter((v) => v.key !== key).sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity))
    .slice(0, MAX_VARIANTS - (mine ? 1 : 0));
  const keep = new Set([...(mine ? [key] : []), ...others.map((v) => v.key)]);
  return list.filter((v) => keep.has(v.key));
}

/**
 * Builds a play request with at most `window` neighbours on each side (keeps the request small for
 * 10k-channel lists). `items` must already be the scoped, parental-filtered list: nothing is added here.
 */
export function buildPlayRequest(
  items: readonly (NativePlayItem & { epgId?: string })[], currentKey: string, opts: PlayRequestOptions, window = 200,
): NativePlayRequest {
  const i = Math.max(0, items.findIndex((x) => x.key === currentKey));
  const from = Math.max(0, i - window);
  const slice = items.slice(from, i + window + 1);
  return {
    live: opts.live,
    index: i - from,
    items: slice.map((x) => {
      const programmes = opts.guide?.(x)?.filter((p) => p.title && p.stop > p.start).slice(0, MAX_PROGRAMMES);
      const own = opts.variants?.(x);
      const group = own?.group ?? x.variantGroup;
      const variants = capVariants((own?.variants ?? x.variants)?.filter((v) => /^https?:\/\//i.test(v.url)), x.key, own?.order ?? x.variantOrder);
      const order = (own?.order ?? x.variantOrder)?.filter((k) => variants?.some((v) => v.key === k));
      return {
        key: x.key, title: x.title, url: x.url, number: x.number,
        ...(x.detail ? { detail: x.detail } : {}),
        ...(x.subtitleSearch ? { subtitleSearch: x.subtitleSearch } : {}),
        ...(x.logo && /^https?:\/\//i.test(x.logo) ? { logo: x.logo } : {}),
        ...(programmes?.length ? { programmes: programmes.map((p) => ({ title: p.title, start: p.start, stop: p.stop })) } : {}),
        ...(variants && variants.length > 1 && group && variants.some((v) => v.key === x.key)
          ? { variants: variants.map((v) => ({ key: v.key, title: v.title, url: v.url, label: v.label })), variantGroup: group, ...(order?.length ? { variantOrder: order } : {}) } : {}),
      };
    }),
    startAt: opts.startAt,
    userAgent: opts.hints?.['http-user-agent'],
    referrer: opts.hints?.['http-referrer'],
    listName: opts.listName,
    prefs: opts.prefs,
    autoNext: opts.autoNext,
    locale: opts.locale,
    ...(opts.catchup ? { catchup: true } : {}),
    ...(opts.series ? { series: opts.series } : {}),
    ...(opts.incognito ? { incognito: true } : {}),
  };
}

/**
 * Asks the shell to look up a stream's server names ahead of playback (DNS only, throttled in the shell). Only http(s)
 * addresses; harmless in a browser or an older shell.
 */
export function prewarmStream(key: string, url: string | undefined, bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  if (!bridge?.prewarm || !url || !/^https?:\/\//i.test(url)) return false;
  try { return bridge.prewarm(key, url) === true; } catch { return false; }
}

export const NATIVE_FETCH_PATH = '/__nexus/fetch';

/** A fetch() for SourceManager that goes through the native shell. Returns undefined in a browser. */
/** Maps the Java exception class reported by the shell (X-Nexus-Error) to a failure kind. */
export function nativeFailureKind(name: string): NetworkFailureKind {
  if (/UnknownHost/i.test(name)) return 'dns';
  if (/SSL|Certificate|CertPath|Handshake/i.test(name)) return 'tls';
  if (/SocketTimeout|Timeout/i.test(name)) return 'timeout';
  if (/Connect|NoRouteToHost|PortUnreachable/i.test(name)) return 'refused';
  return 'other';
}

export function nativeFetch(bridge: NexusAndroidBridge | undefined = nativeBridge(), f: typeof fetch = (...a) => globalThis.fetch(...a)): FetchLike | undefined {
  if (!bridge) return undefined;
  return async (url, init) => {
    const res = await f(`${NATIVE_FETCH_PATH}?url=${encodeURIComponent(url)}`, { signal: init?.signal, cache: 'no-store' });
    // The shell reports network failures (DNS, refused, timeout) like fetch() does: TypeError.
    const err = res.headers.get('X-Nexus-Error');
    if (err) throw new NetworkFailure(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : nativeFailureKind(err));
    return res;
  };
}

/**
 * Android Back: closes the top-most open sheet/dialog (same path as Escape: the dialog's cancel
 * event) and reports whether it did; panels always close first. With nothing open, `remoteBack` may move
 * focus to the screen's top tab (docs/tv-navigation.md). Otherwise the shell navigates back in history.
 */
export function handleSystemBack(doc: Document = document): boolean {
  const open = [...doc.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  const top = open[open.length - 1];
  // A lifted category (organise mode) is put down first, like Escape.
  const lifted = top ? null : doc.querySelector<HTMLElement>('[data-reordering]');
  if (lifted) { lifted.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; }
  // Nothing to close: from deep in a top-level screen, Back first moves focus to its tab (remoteBack).
  if (!top) return remoteBack();
  const cancel = new Event('cancel', { cancelable: true });
  top.dispatchEvent(cancel);
  if (!cancel.defaultPrevented) top.close?.();
  return true;
}

/** Applies VOD progress reported by the native player ({key, positionMs, durationMs}). False when invalid. */
export function receiveNativeProgress(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!o || typeof o !== 'object') return false;
  const { key, positionMs, durationMs } = o as Record<string, unknown>;
  if (typeof key !== 'string' || !key || key.length > 512) return false;
  if (typeof positionMs !== 'number' || typeof durationMs !== 'number' || !Number.isFinite(positionMs) || !Number.isFinite(durationMs) || positionMs < 0 || durationMs <= 0) return false;
  library.saveProgress(key, positionMs / 1000, durationMs / 1000);
  return true;
}

/**
 * Applies a setting changed in the native player. Only one is accepted: the viewer ticked "Don't ask
 * again" before opening a stream in another app.
 */
export function receiveNativePlayerPref(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  const { key, value } = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  if (key === 'externalPlayer' && value === 'direct') { playerPrefs.update({ externalPlayer: 'direct' }); return true; }
  return false;
}

/** True when the shell can match the display refresh rate to the video (the setting is hidden otherwise). */
export function autoFrameRateSupported(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.autoFrameRateSupported?.() === true; } catch { return false; }
}

/** The auto frame rate choices this device can honour ("seamless" needs Android 11+). */
export function autoFrameRateOptions(bridge: NexusAndroidBridge | undefined = nativeBridge()): ('off' | 'seamless' | 'always')[] {
  if (!autoFrameRateSupported(bridge)) return [];
  let seamless = false;
  try { seamless = bridge?.autoFrameRateSeamless?.() === true; } catch { /* older shell */ }
  return seamless ? ['off', 'seamless', 'always'] : ['off', 'always'];
}

/** Keeps the native player's language in step with the app (now and on every change). */
export function syncNativeLocale(bridge: NexusAndroidBridge | undefined = nativeBridge()): () => void {
  if (!bridge?.setLocale) return () => {};
  const send = (tag: string) => { try { bridge.setLocale?.(tag); } catch { /* older shell */ } };
  send(localeStore.get());
  return localeStore.onChange(send);
}

/** Shell hooks: hands-back from the native player and locale sync. Harmless in a browser. */
export function installNativeHooks(): void {
  window.__nexusProgress = (json) => { receiveNativeProgress(json); };
  window.__nexusPlayerPref = (json) => { receiveNativePlayerPref(json); };
  window.__nexusTrackChoice = (json) => { receiveTrackChoice(json); };
  window.__nexusZap = (json) => { receiveZapTime(json); };
  window.__nexusVariantChoice = (json) => { receiveVariantChoice(json); };
  window.__nexusSubtitleChoice = (json) => { receiveSubtitleChoice(json); };
  window.__nexusSubtitles = (json) => { receiveSubtitlesResult(json); };
  window.__nexusFootballData = (json) => { receiveFootballData(json); };
  window.__nexusListings = (json) => { receiveListing(json); };
  syncNativeLocale();
}

/** Startup hook called by main.tsx: Back button plus the native player hooks. */
export function installSystemBack(): void {
  window.__nexusBack = () => handleSystemBack();
  installNativeHooks();
}
