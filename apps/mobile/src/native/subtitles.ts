import { MAX_SUBTITLE_RESULTS, languageName, rankSubtitles, type SubtitleResult } from '@nexus/core';
import { localeStore } from '../i18n/core';
import type { MessageKey } from '../i18n';
import { nativeBridge, type NativeSubtitleSearch, type NexusAndroidBridge } from './bridge';

/**
 * Online subtitles (OpenSubtitles.com) through the Android shell. The shell holds the API key and makes every request
 * (OpenSubtitlesClient.kt); the page asks with `subtitlesSearch` / `subtitlesDownload` and gets the answer back through
 * window.__nexusSubtitles({id, ok, …}) — never the key. In a browser without the shell (or a shell built without a key)
 * `onlineSubtitlesAvailable()` is false and nothing here is offered.
 *
 * Errors, as the shell reports them: no-results, quota (the daily download limit; the API reports the count and the reset time, observed 100 a day without an
 * account; `resetAt` when the API says when it resets), network, invalid-key, server, bad-file (not a subtitle file).
 */
export type OnlineSubtitleError = 'no-results' | 'quota' | 'network' | 'invalid-key' | 'server' | 'bad-file' | 'unavailable';
export type SubtitleFailure = { ok: false; error: OnlineSubtitleError; resetAt?: number };
export type SubtitleSearchOutcome = { ok: true; results: SubtitleResult[] } | SubtitleFailure;
export type SubtitleDownloadOutcome = { ok: true; text: string; format: 'srt' | 'vtt' } | SubtitleFailure;

/** How long the page waits for the shell (a search and a download are ~10 s each at most there). */
export const SUBTITLE_TIMEOUT_MS = 45_000;
/** Largest subtitle text accepted from the shell. */
export const MAX_SUBTITLE_CHARS = 2_000_000;

const ERRORS: readonly OnlineSubtitleError[] = ['no-results', 'quota', 'network', 'invalid-key', 'server', 'bad-file', 'unavailable'];
const pending = new Map<string, (answer: Record<string, unknown>) => void>();
let seq = 0;

/** Readable name of an OpenSubtitles language code: "Português (BR)", "Inglês"…; other codes by the platform's names. */
export function subtitleLanguageLabel(code: string, t: (key: MessageKey) => string): string {
  switch (code.toLowerCase()) {
    case 'pt-br': return t('subtitles.lang.ptBR');
    case 'pt-pt': return t('subtitles.lang.ptPT');
    case 'en': return t('subtitles.lang.en');
    case 'es': return t('subtitles.lang.es');
    default: { const name = languageName(code.toLowerCase(), localeStore.get()); return name.charAt(0).toUpperCase() + name.slice(1); }
  }
}

/** True when the shell can search and download subtitles (built with an OpenSubtitles API key). */
export function onlineSubtitlesAvailable(bridge: NexusAndroidBridge | undefined = nativeBridge()): boolean {
  try { return bridge?.subtitlesAvailable?.() === true; } catch { return false; }
}

/** The shell's answer to one request (window.__nexusSubtitles). False when it matches no pending request. */
export function receiveSubtitlesResult(json: string): boolean {
  let o: unknown;
  try { o = JSON.parse(json); } catch { return false; }
  if (!o || typeof o !== 'object') return false;
  const id = (o as Record<string, unknown>).id;
  const done = typeof id === 'string' ? pending.get(id) : undefined;
  if (!done) return false;
  done(o as Record<string, unknown>);
  return true;
}

function call(method: 'subtitlesSearch' | 'subtitlesDownload', payload: Record<string, unknown>, bridge: NexusAndroidBridge | undefined): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const fn = bridge?.[method];
    if (!bridge || typeof fn !== 'function') { resolve({ ok: false, error: 'unavailable' }); return; }
    const id = `sub${++seq}`;
    const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'network' }); }, SUBTITLE_TIMEOUT_MS);
    pending.set(id, (answer) => { clearTimeout(timer); pending.delete(id); resolve(answer); });
    let accepted = false;
    try { accepted = fn.call(bridge, JSON.stringify({ id, ...payload })) === true; } catch { accepted = false; }
    if (!accepted && pending.has(id)) { clearTimeout(timer); pending.delete(id); resolve({ ok: false, error: 'unavailable' }); }
  });
}

function failure(o: Record<string, unknown>): SubtitleFailure {
  const error = ERRORS.includes(o.error as OnlineSubtitleError) ? (o.error as OnlineSubtitleError) : 'server';
  const resetAt = typeof o.resetAt === 'number' && Number.isFinite(o.resetAt) && o.resetAt > 0 ? o.resetAt : undefined;
  return { ok: false, error, ...(resetAt ? { resetAt } : {}) };
}

function toResult(v: unknown): SubtitleResult | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.fileId !== 'number' || !Number.isSafeInteger(r.fileId) || r.fileId <= 0 || typeof r.language !== 'string' || !r.language) return undefined;
  return {
    fileId: r.fileId,
    language: r.language.toLowerCase().slice(0, 16),
    release: typeof r.release === 'string' ? r.release.slice(0, 300) : '',
    downloads: typeof r.downloads === 'number' && Number.isFinite(r.downloads) && r.downloads > 0 ? Math.round(r.downloads) : 0,
    hearingImpaired: r.hearingImpaired === true,
    machineTranslated: r.machineTranslated === true,
    ...(typeof r.fileName === 'string' && r.fileName ? { fileName: r.fileName.slice(0, 300) } : {}),
  };
}

/** Searches OpenSubtitles.com for one item; results in the viewer's order (core rankSubtitles). */
export async function searchOnlineSubtitles(search: Pick<NativeSubtitleSearch, 'params' | 'languages'>, bridge: NexusAndroidBridge | undefined = nativeBridge()): Promise<SubtitleSearchOutcome> {
  const o = await call('subtitlesSearch', { params: search.params, languages: search.languages }, bridge);
  if (o.ok !== true) return failure(o);
  const list = Array.isArray(o.results) ? o.results.slice(0, MAX_SUBTITLE_RESULTS * 2).map(toResult).filter((r): r is SubtitleResult => !!r) : [];
  const results = rankSubtitles(list, search.languages);
  return results.length ? { ok: true, results } : { ok: false, error: 'no-results' };
}

/**
 * Downloads one subtitle (the shell reuses its cached copy, so the daily quota is spent once per file). Incognito: the
 * shell keeps no copy of it.
 */
export async function downloadOnlineSubtitle(fileId: number, opts: { incognito?: boolean } = {}, bridge: NexusAndroidBridge | undefined = nativeBridge()): Promise<SubtitleDownloadOutcome> {
  const o = await call('subtitlesDownload', { fileId, ...(opts.incognito ? { incognito: true } : {}) }, bridge);
  if (o.ok !== true) return failure(o);
  const file = (o.file && typeof o.file === 'object' ? o.file : {}) as Record<string, unknown>;
  if (typeof file.text !== 'string' || !file.text.trim() || file.text.length > MAX_SUBTITLE_CHARS) return { ok: false, error: 'bad-file' };
  return { ok: true, text: file.text, format: file.format === 'vtt' ? 'vtt' : 'srt' };
}
