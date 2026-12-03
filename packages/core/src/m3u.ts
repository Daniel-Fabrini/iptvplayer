import type { Channel } from './types';

const ATTR_RE = /([\w-]+)="([^"]*)"/g;

export interface M3UResult {
  /** Attributes of the #EXTM3U header (e.g. x-tvg-url / url-tvg). */
  header: Record<string, string>;
  channels: Channel[];
}

/**
 * Parses M3U / M3U8 (extended) playlists as used by IPTV providers.
 * Supports #EXTINF attributes (tvg-id, tvg-name, tvg-logo, tvg-chno, group-title),
 * #EXTGRP and #EXTVLCOPT. Names may contain commas.
 */
export function parseM3U(text: string): M3UResult {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const channels: Channel[] = [];
  const seen = new Map<string, number>();
  let header: Record<string, string> = {};
  let pending: Omit<Channel, 'key' | 'url'> | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) { header = parseAttrs(line); continue; }

    if (line.startsWith('#EXTINF:')) {
      const attrs = parseAttrs(line);
      const chno = Number.parseInt(attrs['tvg-chno'] ?? '', 10);
      pending = {
        epgId: attrs['tvg-id'] ?? '',
        name: extractName(line) || attrs['tvg-name'] || 'Unnamed',
        logo: attrs['tvg-logo'] || undefined,
        group: attrs['group-title'] ?? '',
        number: Number.isFinite(chno) ? chno : undefined,
        hints: {},
        attrs,
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      if (pending && !pending.group) pending.group = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      if (pending) {
        const [k = '', ...v] = line.slice(11).split('=');
        pending.hints![k.trim()] = v.join('=').trim();
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    const base = pending ?? { epgId: '', name: line, group: '', hints: {} };
    const group = base.group || 'Uncategorized';
    let key = `${line}|${base.name}`;
    const dup = seen.get(key) ?? 0;
    seen.set(key, dup + 1);
    if (dup) key += `#${dup}`;
    channels.push({ ...base, group, url: line, key });
    pending = null;
  }

  return { header, channels };
}

function parseAttrs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of line.matchAll(ATTR_RE)) out[m[1]!.toLowerCase()] = m[2]!;
  return out;
}

/** Display name = text after the first comma following the last key="value" attribute. */
function extractName(line: string): string {
  let from = 8;
  for (const m of line.matchAll(ATTR_RE)) from = m.index! + m[0].length;
  const comma = line.indexOf(',', from);
  return comma >= 0 ? line.slice(comma + 1).trim() : '';
}
