import type { Programme } from './types';

/** Parses an XMLTV timestamp such as "20261202193000 +0100" into epoch ms. */
export function parseXmltvTime(value: string): number {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4}|Z)?$/);
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi, s = '00', tz] = m;
  let ms = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s);
  if (tz && tz !== 'Z') {
    const sign = tz[0] === '-' ? -1 : 1;
    const offset = sign * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
    ms -= offset * 60_000;
  }
  return ms;
}

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

const tag = (body: string, name: string) => {
  const m = body.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]!) : undefined;
};

const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

/**
 * Streaming-friendly, dependency-free XMLTV <programme> parser.
 * Large guides should be parsed off the main thread (Web Worker / background dispatcher).
 */
export function parseXmltv(xml: string): Programme[] {
  const out: Programme[] = [];
  const re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
  for (const m of xml.matchAll(re)) {
    const attrs = m[1]!, body = m[2]!;
    const start = parseXmltvTime(attr(attrs, 'start') ?? '');
    const stop = parseXmltvTime(attr(attrs, 'stop') ?? '');
    const channelId = attr(attrs, 'channel');
    const title = tag(body, 'title');
    if (!channelId || !title || Number.isNaN(start) || Number.isNaN(stop)) continue;
    out.push({ channelId: decode(channelId), title, description: tag(body, 'desc'), category: tag(body, 'category'), start, stop });
  }
  return out;
}

export interface NowNext {
  now?: Programme;
  next?: Programme;
  /** 0..1 progress through the current programme. */
  progress: number;
}

/** Finds the current and next programme for a channel. `programmes` need not be sorted. */
export function nowNext(programmes: readonly Programme[], channelId: string, at: number = Date.now()): NowNext {
  const list = programmes.filter((p) => p.channelId === channelId).sort((a, b) => a.start - b.start);
  const idx = list.findIndex((p) => p.start <= at && at < p.stop);
  const now = idx >= 0 ? list[idx] : undefined;
  const next = idx >= 0 ? list[idx + 1] : list.find((p) => p.start > at);
  const progress = now ? Math.min(1, Math.max(0, (at - now.start) / (now.stop - now.start))) : 0;
  return { now, next, progress };
}
