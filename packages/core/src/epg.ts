import type { Programme } from './types';

/** Time-zone names XMLTV allows instead of a numeric offset (minutes east of UTC). */
const TZ_NAMES: Record<string, number> = {
  UTC: 0, GMT: 0, UT: 0, WET: 0, WEST: 60, BST: 60, IST: 60, CET: 60, CEST: 120, MET: 60, MEST: 120, EET: 120, EEST: 180, MSK: 180,
  EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420, AEST: 600, AEDT: 660, JST: 540,
};

/**
 * Parses an XMLTV timestamp such as "20261202193000 +0100" into epoch ms.
 * Accepts numeric offsets, "Z" and common zone names ("BST"); no zone means UTC.
 */
export function parseXmltvTime(value: string): number {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4}|Z|[A-Za-z]{2,5})?$/);
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi, s = '00', tz] = m;
  let ms = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s);
  if (tz && /^[A-Za-z]+$/.test(tz) && tz !== 'Z') {
    const offset = TZ_NAMES[tz.toUpperCase()];
    if (offset === undefined) return Number.NaN;
    ms -= offset * 60_000;
  } else if (tz && tz !== 'Z') {
    const sign = tz[0] === '-' ? -1 : 1;
    const offset = sign * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
    ms -= offset * 60_000;
  }
  return ms;
}

const decode = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();

const tag = (body: string, name: string) => {
  const m = body.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]!) : undefined;
};

const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

export interface XmltvParseOptions {
  /** Keep only programmes that end after this time (epoch ms). */
  from?: number;
  /** Keep only programmes that start before this time (epoch ms). */
  to?: number;
  /** Keep only these channel ids. */
  channels?: ReadonlySet<string>;
}

/**
 * Dependency-free XMLTV <programme> parser. Windowing options keep memory bounded for
 * multi-day guides. Large guides should be parsed off the main thread (Web Worker / background dispatcher).
 */
export function parseXmltv(xml: string, opts: XmltvParseOptions = {}): Programme[] {
  const out: Programme[] = [];
  /** `stop` is optional in XMLTV: such programmes end when the channel's next programme starts. */
  const openEnded = new Map<string, Programme[]>();
  const starts = new Map<string, number[]>();
  const re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
  for (const m of xml.matchAll(re)) {
    const attrs = m[1]!, body = m[2]!;
    const rawChannel = attr(attrs, 'channel');
    if (!rawChannel) continue;
    const channelId = decode(rawChannel);
    if (opts.channels && !opts.channels.has(channelId)) continue;
    const start = parseXmltvTime(attr(attrs, 'start') ?? '');
    if (Number.isNaN(start)) continue;
    // Every start (even of a programme we skip) can mark the end of an open-ended predecessor.
    let list = starts.get(channelId);
    if (!list) starts.set(channelId, (list = []));
    list.push(start);
    const rawStop = attr(attrs, 'stop');
    const stop = rawStop === undefined ? Number.NaN : parseXmltvTime(rawStop);
    if (rawStop !== undefined && (Number.isNaN(stop) || stop <= start)) continue; // invalid or zero-length
    const title = tag(body, 'title');
    if (!title) continue;
    const p: Programme = { channelId, title, description: tag(body, 'desc'), category: tag(body, 'category'), start, stop };
    if (Number.isNaN(stop)) {
      let pending = openEnded.get(channelId);
      if (!pending) openEnded.set(channelId, (pending = []));
      pending.push(p);
    } else if (inWindow(p, opts)) out.push(p);
  }
  for (const [channelId, pending] of openEnded) {
    const sorted = [...new Set(starts.get(channelId))].sort((a, b) => a - b);
    for (const p of pending) {
      // First start strictly after this one (binary search).
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]! <= p.start) lo = mid + 1; else hi = mid; }
      const next = sorted[lo];
      if (next === undefined) continue; // last programme of the channel with no stop: unknown end, skipped
      p.stop = next;
      if (inWindow(p, opts)) out.push(p);
    }
  }
  return out;
}

const inWindow = (p: Programme, { from, to }: XmltvParseOptions) => (from === undefined || p.stop > from) && (to === undefined || p.start < to);

export interface XmltvChannel {
  id: string;
  names: string[];
  icon?: string;
}

/** Parses XMLTV <channel> declarations (id, display names, icon). */
export function parseXmltvChannels(xml: string): XmltvChannel[] {
  const out: XmltvChannel[] = [];
  for (const m of xml.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
    const id = attr(m[1]!, 'id');
    if (!id) continue;
    const names = [...m[2]!.matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g)].map((n) => decode(n[1]!)).filter(Boolean);
    const icon = m[2]!.match(/<icon\b[^>]*\bsrc="([^"]*)"/)?.[1];
    out.push({ id: decode(id), names, icon: icon ? decode(icon) : undefined });
  }
  return out;
}

/** Header attributes of the <tv> root (e.g. generator-info-name). */
export function isXmltv(text: string): boolean {
  return /<tv[\s>]/.test(text.slice(0, 4096));
}

const QUALITY_TAGS = /\b(?:fhd|uhd|hd|sd|hq|lq|4k|8k|hevc|h\.?265|h\.?264|1080p?|720p?|50fps|60fps|backup|alt|raw|vip)\b/g;

/**
 * Normalises a channel name for EPG matching:
 * "PT: RTP 1 HD" → "rtp1", "Canal+ Sport (FR)" → "canalplussport".
 */
export function normalizeChannelName(name: string): string {
  return name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^\s*[[(|]?\s*[a-z]{2,3}\s*[\])|:]\s*/, '') // "PT:", "[UK]", "|FR|"
    .replace(/\(([a-z]{2})\)\s*$/, '')                   // "(FR)" suffix
    .replace(/\+/g, 'plus').replace(/&/g, 'and')
    .replace(QUALITY_TAGS, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Builds a resolver that maps a playlist channel to an XMLTV channel id:
 * exact tvg-id first (case-insensitive), then normalised display name.
 */
export function createEpgMatcher(channels: readonly XmltvChannel[]): (c: { epgId?: string; name: string }) => string | undefined {
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const c of channels) {
    byId.set(c.id.toLowerCase(), c.id);
    for (const n of c.names) {
      const key = normalizeChannelName(n);
      if (key && !byName.has(key)) byName.set(key, c.id);
    }
  }
  return ({ epgId, name }) => {
    if (epgId) {
      const hit = byId.get(epgId.toLowerCase());
      if (hit) return hit;
    }
    const key = normalizeChannelName(name);
    return (key && byName.get(key)) || undefined;
  };
}

export interface NowNext {
  now?: Programme;
  next?: Programme;
  /** 0..1 progress through the current programme. */
  progress: number;
}

const progressOf = (p: Programme | undefined, at: number) =>
  p ? Math.min(1, Math.max(0, (at - p.start) / (p.stop - p.start))) : 0;

/**
 * Finds the current and next programme for a channel. `programmes` need not be sorted.
 * O(n) per call — for lists or UIs use EpgIndex instead.
 */
export function nowNext(programmes: readonly Programme[], channelId: string, at: number = Date.now()): NowNext {
  const list = programmes.filter((p) => p.channelId === channelId).sort((a, b) => a.start - b.start);
  const idx = list.findIndex((p) => p.start <= at && at < p.stop);
  const now = idx >= 0 ? list[idx] : undefined;
  const next = idx >= 0 ? list[idx + 1] : list.find((p) => p.start > at);
  return { now, next, progress: progressOf(now, at) };
}

/**
 * Programme guide indexed by channel, sorted by start time.
 * nowNext() is O(log n) per channel, so a 10k-channel list stays responsive.
 */
export class EpgIndex {
  private readonly byChannel = new Map<string, Programme[]>();
  readonly size: number;

  constructor(programmes: Iterable<Programme> = []) {
    let n = 0;
    for (const p of programmes) {
      const list = this.byChannel.get(p.channelId);
      if (list) list.push(p); else this.byChannel.set(p.channelId, [p]);
      n++;
    }
    for (const list of this.byChannel.values()) list.sort((a, b) => a.start - b.start);
    this.size = n;
  }

  static readonly EMPTY = new EpgIndex();

  get channelCount(): number {
    return this.byChannel.size;
  }

  has(channelId: string | undefined): boolean {
    return !!channelId && this.byChannel.has(channelId);
  }

  /** Index of the last programme starting at or before `at`, or -1. */
  private floor(list: Programme[], at: number): number {
    let lo = 0, hi = list.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.start <= at) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  nowNext(channelId: string | undefined, at: number = Date.now()): NowNext {
    const list = channelId ? this.byChannel.get(channelId) : undefined;
    if (!list) return { progress: 0 };
    const i = this.floor(list, at);
    const cur = i >= 0 && at < list[i]!.stop ? list[i] : undefined;
    const next = list[i + 1];
    return { now: cur, next, progress: progressOf(cur, at) };
  }

  /** Programmes overlapping [from, to), in order. */
  range(channelId: string | undefined, from: number, to: number): Programme[] {
    const list = channelId ? this.byChannel.get(channelId) : undefined;
    if (!list) return [];
    const i = Math.max(0, this.floor(list, from));
    const out: Programme[] = [];
    for (let k = i; k < list.length && list[k]!.start < to; k++) if (list[k]!.stop > from) out.push(list[k]!);
    return out;
  }

  /** Merges several indexes (one per source). */
  static merge(indexes: readonly EpgIndex[]): EpgIndex {
    if (indexes.length === 1) return indexes[0]!;
    return new EpgIndex(indexes.flatMap((x) => [...x.byChannel.values()].flat()));
  }

  /** All programmes (for persistence). */
  toArray(): Programme[] {
    return [...this.byChannel.values()].flat();
  }
}
