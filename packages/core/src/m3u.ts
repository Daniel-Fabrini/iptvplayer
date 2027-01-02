import type { Channel } from './types';

/** key="value" or key='value' (both quote styles appear in provider playlists). */
const ATTR_RE = /([\w-]+)=(?:"([^"]*)"|'([^']*)')/g;

export interface M3UResult {
  /** Attributes of the #EXTM3U header (e.g. x-tvg-url / url-tvg). */
  header: Record<string, string>;
  channels: Channel[];
}

/**
 * Parses M3U / M3U8 (extended) playlists as used by IPTV providers.
 * Supports #EXTINF attributes (tvg-id, tvg-name, tvg-logo, tvg-chno, group-title),
 * #EXTGRP and #EXTVLCOPT. Names may contain commas. Kodi-style request headers appended to the
 * URL ("http://…/stream.m3u8|User-Agent=X&Referer=Y") are split off into hints.
 */
export function parseM3U(text: string): M3UResult {
  const p = new M3UParser(text);
  p.run(Infinity);
  return p.result();
}

/** Lines parsed between two yields to the main thread (≈ a few ms on a low-end TV box). */
export const M3U_CHUNK_LINES = 4000;

/**
 * Same result as parseM3U, but gives the main thread back every `chunk` lines so a large playlist
 * refreshed in the background never freezes remote navigation. Small playlists never yield.
 */
export async function parseM3UAsync(text: string, opts: { chunk?: number; yieldFn?: () => Promise<void>; signal?: AbortSignal } = {}): Promise<M3UResult> {
  const p = new M3UParser(text);
  const chunk = Math.max(1, opts.chunk ?? M3U_CHUNK_LINES);
  const pause = opts.yieldFn ?? yieldToMain;
  while (!p.run(chunk)) {
    await pause();
    if (opts.signal?.aborted) throw opts.signal.reason ?? new Error('aborted');
  }
  return p.result();
}

/** scheduler.yield() where available (keeps priority), else a macrotask. */
export function yieldToMain(): Promise<void> {
  const sch = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof sch?.yield === 'function') return sch.yield();
  return new Promise((r) => setTimeout(r, 0));
}

class M3UParser {
  private readonly lines: string[];
  private i = 0;
  private readonly channels: Channel[] = [];
  private readonly seen = new Map<string, number>();
  private header: Record<string, string> = {};
  private pending: Omit<Channel, 'key' | 'url'> | null = null;

  constructor(text: string) { this.lines = text.replace(/^\uFEFF/, '').split(/\r?\n/); }

  result(): M3UResult { return { header: this.header, channels: this.channels }; }

  /** Parses up to `max` lines; true when the whole text is done. */
  run(max: number): boolean {
    const end = Math.min(this.lines.length, this.i + max);
    for (; this.i < end; this.i++) this.line(this.lines[this.i]!.trim());
    return this.i >= this.lines.length;
  }

  private line(line: string) {
    if (!line) return;
    const header = this.header;

    if (line.startsWith('#EXTM3U')) { this.header = parseAttrs(line); return; }

    if (line.startsWith('#EXTINF:')) {
      const attrs = parseAttrs(line);
      // Catch-up declared once in the #EXTM3U header applies to every channel that doesn't override it.
      for (const k of HEADER_INHERITED) if (header[k] !== undefined && attrs[k] === undefined) attrs[k] = header[k]!;
      const chno = Number.parseInt(attrs['tvg-chno'] ?? '', 10);
      this.pending = {
        epgId: attrs['tvg-id'] ?? '',
        name: extractName(line) || attrs['tvg-name'] || 'Unnamed',
        logo: attrs['tvg-logo'] || undefined,
        group: attrs['group-title'] ?? '',
        number: Number.isFinite(chno) ? chno : undefined,
        hints: {},
        attrs,
      };
      return;
    }

    const pending = this.pending;
    if (line.startsWith('#EXTGRP:')) {
      if (pending && !pending.group) pending.group = line.slice(8).trim();
      return;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      if (pending) {
        const [k = '', ...v] = line.slice(11).split('=');
        pending.hints![k.trim()] = v.join('=').trim();
      }
      return;
    }

    if (line.startsWith('#')) return;

    const { url, headers } = splitUrlHeaders(line);
    // No #EXTINF: never use the URL itself as the name (it often embeds a username, password or token).
    const base = pending ?? { epgId: '', name: streamLabel(url), group: '', hints: {} };
    const group = base.group || 'Uncategorized';
    const hints = Object.keys(headers).length ? { ...headers, ...base.hints } : base.hints; // #EXTVLCOPT wins
    let key = `${url}|${base.name}`;
    const dup = this.seen.get(key) ?? 0;
    this.seen.set(key, dup + 1);
    if (dup) key += `#${dup}`;
    this.channels.push({ ...base, hints, group, url, key });
    this.pending = null;
  }
}

function parseAttrs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of line.matchAll(ATTR_RE)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? '';
  return out;
}

/** Display name = text after the first comma following the last key="value" attribute. */
function extractName(line: string): string {
  let from = 8;
  for (const m of line.matchAll(ATTR_RE)) from = m.index! + m[0].length;
  const comma = line.indexOf(',', from);
  return comma >= 0 ? line.slice(comma + 1).trim() : '';
}

/** #EXTM3U header attributes inherited by channels (Kodi IPTV Simple convention). */
const HEADER_INHERITED = ['catchup', 'catchup-type', 'catchup-days', 'catchup-source', 'timeshift'] as const;

const HEADER_HINTS: Record<string, string> = { 'user-agent': 'http-user-agent', referer: 'http-referrer', referrer: 'http-referrer', origin: 'http-origin' };

/** "http://h/s.m3u8|User-Agent=Foo%2F1&Referer=http://r/" → url + { 'http-user-agent': 'Foo/1', 'http-referrer': 'http://r/' }. */
export function splitUrlHeaders(line: string): { url: string; headers: Record<string, string> } {
  const bar = line.indexOf('|');
  if (bar < 0 || !/^[a-z][a-z0-9+.-]*:\/\//i.test(line)) return { url: line, headers: {} };
  const headers: Record<string, string> = {};
  for (const pair of line.slice(bar + 1).split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim().toLowerCase();
    let value = pair.slice(eq + 1).trim();
    try { value = decodeURIComponent(value); } catch { /* keep raw */ }
    headers[HEADER_HINTS[name] ?? `http-header-${name}`] = value;
  }
  return { url: line.slice(0, bar).trim(), headers };
}

/** Display name for a stream listed without #EXTINF: its file name or host, never credentials or query. */
export function streamLabel(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    return decodeURIComponent(last ?? '') || u.hostname || 'Stream';
  } catch {
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0]!.replace(/^.*@/, '') || 'Stream';
  }
}
