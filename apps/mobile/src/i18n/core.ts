import { useSyncExternalStore } from 'react';

/**
 * PIPO localisation core. Locales: European Portuguese, Brazilian Portuguese, English, Spanish.
 * - Messages live in ./messages/<area>.ts; English is the source of truth and the other locales
 *   are typed against it, so a missing translation is a TypeScript error (and a test failure).
 * - European Portuguese (pt-PT) is the default and fallback language. By default the language follows
 *   the device (Android system language / browser, read again on every start): pt-BR → Brazilian
 *   Portuguese, any other Portuguese → pt-PT, Spanish → es, English → en, anything else → pt-PT.
 *   Choosing a language in Settings stores it until "Automatic" is chosen again.
 * - Proper names (channels, films, series) are never translated: they come from the provider.
 */
export type Locale = 'pt-PT' | 'pt-BR' | 'en' | 'es';
export const LOCALES: readonly Locale[] = ['pt-PT', 'pt-BR', 'en', 'es'];
/** Language names shown in the picker, each in its own language. */
export const LOCALE_NAMES: Record<Locale, string> = { 'pt-PT': 'Português (Portugal)', 'pt-BR': 'Português (Brasil)', en: 'English', es: 'Español' };

/** A message: plain text with {placeholders}, or plural forms selected by the `count` variable. */
export type Msg = string | { one: string; other: string; zero?: string };
export type Vars = Record<string, string | number>;

export const LOCALE_KEY = 'nexus.locale.v1';

/** The default and fallback language (also for a message missing in another catalogue). */
export const DEFAULT_LOCALE: Locale = 'pt-PT';

/**
 * Maps device language tags (in preference order) to a supported locale: pt-BR → pt-BR, any other
 * Portuguese (pt, pt-PT, pt-AO…) → pt-PT, es-* → es, en-* → en; none supported → pt-PT (the default).
 */
export function detectLocale(tags: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []): Locale {
  for (const raw of tags) {
    const tag = (raw ?? '').toLowerCase();
    if (tag.startsWith('pt-br')) return 'pt-BR';
    if (tag.startsWith('pt')) return 'pt-PT';
    if (tag.startsWith('en')) return 'en';
    if (tag.startsWith('es')) return 'es';
  }
  return DEFAULT_LOCALE;
}

const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

function readStored(): Locale | undefined {
  try { const v = localStorage.getItem(LOCALE_KEY); return isLocale(v) ? v : undefined; } catch { return undefined; }
}

let current: Locale = readStored() ?? detectLocale();
const listeners = new Set<() => void>();
const localeListeners = new Set<(l: Locale) => void>();

export const localeStore = {
  get: (): Locale => current,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  set(next: Locale) {
    if (!isLocale(next)) return;
    current = next;
    try { localStorage.setItem(LOCALE_KEY, next); } catch { /* storage unavailable: keep in memory */ }
    if (typeof document !== 'undefined') document.documentElement.lang = next;
    listeners.forEach((l) => l());
    localeListeners.forEach((l) => l(next));
  },
  /** True while the language follows the device (no explicit choice stored). */
  followsDevice: (): boolean => readStored() === undefined,
  /** Forgets the explicit choice: the device language applies again (now and on every start). */
  useDevice() {
    try { localStorage.removeItem(LOCALE_KEY); } catch { /* storage unavailable */ }
    current = detectLocale();
    if (typeof document !== 'undefined') document.documentElement.lang = current;
    listeners.forEach((l) => l());
    localeListeners.forEach((l) => l(current));
  },
  /** Called with the new locale whenever the user changes it (e.g. to inform the native player). */
  onChange(l: (loc: Locale) => void) { localeListeners.add(l); return () => { localeListeners.delete(l); }; },
  /** Re-reads storage / device (tests). */
  reload() { current = readStored() ?? detectLocale(); listeners.forEach((l) => l()); },
};

if (typeof document !== 'undefined') document.documentElement.lang = current;

export function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/**
 * Intl formatters are expensive to construct (≈0.1–1 ms each, far more on a TV box) and were built on
 * every call: the Live TV list formats 2–3 times per row on every scroll step. One instance per locale+options.
 */
const intlCache = new Map<string, unknown>();
function intl<T>(key: string, make: () => T): T {
  let v = intlCache.get(key) as T | undefined;
  if (v === undefined) { v = make(); intlCache.set(key, v); }
  return v;
}
const dateFormat = (locale: Locale, opts: Intl.DateTimeFormatOptions) =>
  intl(`dt|${locale}|${JSON.stringify(opts)}`, () => new Intl.DateTimeFormat(locale, opts));
const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const DATE_TIME: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };
const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric' };

export function pick(msg: Msg, locale: Locale, vars?: Vars): string {
  if (typeof msg === 'string') return interpolate(msg, vars);
  const n = Number(vars?.count ?? 0);
  if (n === 0 && msg.zero !== undefined) return interpolate(msg.zero, vars);
  const form = intl(`pr|${locale}`, () => new Intl.PluralRules(locale)).select(n) === 'one' ? msg.one : msg.other;
  return interpolate(form, { ...vars, count: formatNumber(n, locale) });
}

export const formatNumber = (n: number, locale: Locale = current) => intl(`nf|${locale}`, () => new Intl.NumberFormat(locale)).format(n);
export const formatTime = (ms: number, locale: Locale = current) => dateFormat(locale, TIME).format(ms);
export const formatDate = (ms: number, locale: Locale = current, opts: Intl.DateTimeFormatOptions = DATE) => dateFormat(locale, opts).format(ms);
export const formatDateTime = (ms: number, locale: Locale = current) => dateFormat(locale, DATE_TIME).format(ms);
export const formatWeekday = (ms: number, locale: Locale = current) => dateFormat(locale, WEEKDAY).format(ms);

/**
 * Compact date for the app header: "dom., 28 dez" (pt-PT / pt-BR), "dom, 28 dic" (es), "Sun, Dec 28" (en).
 * Built from parts because ICU builds differ (some spell the whole pt-PT weekday, "domingo", in `short`).
 */
export function formatShortDate(ms: number, locale: Locale = current): string {
  if (locale === 'en') return dateFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(ms);
  let weekday = dateFormat(locale, { weekday: 'short' }).format(ms);
  if (locale.startsWith('pt') && !weekday.endsWith('.')) weekday = `${weekday.slice(0, 3)}.`;
  const month = dateFormat(locale, { month: 'short' }).format(ms).replace(/\.$/, '');
  const day = dateFormat(locale, { day: 'numeric' }).format(ms);
  return `${weekday}, ${day} ${month}`;
}

export function useLocale(): Locale {
  return useSyncExternalStore(localeStore.subscribe, localeStore.get, localeStore.get);
}

/** Country name in the UI language (Intl.DisplayNames), falling back to the code. */
export function regionName(code: string, locale: Locale = current, fallback?: string): string {
  try { return intl(`dnr|${locale}`, () => new Intl.DisplayNames([locale], { type: 'region' })).of(code.toUpperCase()) ?? fallback ?? code; } catch { return fallback ?? code; }
}
/** Language name in the UI language, capitalised (pt-PT/pt-BR name languages in lower case). */
export function languageDisplayName(code: string, locale: Locale = current, fallback?: string): string {
  try {
    const n = intl(`dnl|${locale}`, () => new Intl.DisplayNames([locale], { type: 'language' })).of(code) ?? fallback ?? code;
    return n.charAt(0).toLocaleUpperCase(locale) + n.slice(1);
  } catch { return fallback ?? code; }
}
