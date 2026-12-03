import { EpgIndex, type Channel, type MediaItem } from '@nexus/core';
import { DEMO_SOURCE_ID, type SourceManager } from '../sources/SourceManager';
import { DEMO_CHANNELS, DEMO_MEDIA, generateDemoEpg } from './demo';

/**
 * Data-access boundary for screens. DemoRepository serves the fictional demo catalogue;
 * SourcesRepository aggregates it with the user's own sources (M3U, Xtream Codes, XMLTV).
 */
export interface ContentRepository {
  channels(): Promise<Channel[]>;
  epg(): Promise<EpgIndex>;
  media(): Promise<MediaItem[]>;
  /** Present when the user can manage sources. */
  readonly sources?: SourceManager;
  /** Notifies when underlying data changed (source added, synced, removed). */
  subscribe?(listener: () => void): () => void;
}

export class RepositoryError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = 'RepositoryError';
  }
}

export interface DemoOptions {
  /** Simulated network latency in ms. */
  latency: number;
  /** Force failures to demonstrate error states (?fail=1 in the URL). */
  fail: boolean;
}

export class DemoRepository implements ContentRepository {
  constructor(private readonly opts: DemoOptions) {}

  private async delay<T>(value: () => T, what: string): Promise<T> {
    await new Promise((r) => setTimeout(r, this.opts.latency));
    if (this.opts.fail) throw new RepositoryError(`Could not load ${what}. The source did not respond.`);
    return value();
  }

  channels() { return this.delay(() => DEMO_CHANNELS, 'channels'); }
  epg() { return this.delay(() => new EpgIndex(generateDemoEpg()), 'programme guide'); }
  media() { return this.delay(() => DEMO_MEDIA, 'library'); }
}

/** Demo switches read from the URL query (works with hash routing): ?fail=1, ?slow=1, ?fast=1. */
export function demoOptionsFromLocation(search: string = window.location.search): DemoOptions {
  const q = new URLSearchParams(search);
  return {
    fail: q.has('fail'),
    latency: q.has('fast') ? 0 : q.has('slow') ? 2500 : 650,
  };
}

/**
 * Live TV from every enabled source: the built-in demo source (if the user kept it) plus their own.
 * A failing source doesn't hide the others; only when every source fails is an error shown.
 */
export class SourcesRepository implements ContentRepository {
  constructor(readonly sources: SourceManager, private readonly demo: ContentRepository) {}

  subscribe = (l: () => void) => this.sources.subscribe(l);

  /** User sources first (they keep their provider numbering); the fictional demo comes last. */
  private async enabled() {
    const recs = (await this.sources.list()).filter((s) => s.enabled);
    return [...recs.filter((r) => r.type !== 'demo'), ...recs.filter((r) => r.type === 'demo')];
  }

  async channels(): Promise<Channel[]> {
    const recs = await this.enabled();
    const results = await Promise.allSettled(recs.map((r) => (r.type === 'demo' ? this.demo.channels() : this.sources.channels(r.id))));
    const ok = results.filter((r): r is PromiseFulfilledResult<Channel[]> => r.status === 'fulfilled');
    if (recs.length > 0 && ok.length === 0) throw (results[0] as PromiseRejectedResult).reason;
    const all = ok.flatMap((r) => r.value);
    // Numbers must be unique for numeric zapping. Keep each first claim (user sources come first);
    // channels without a number, or whose number is taken, get one after the highest.
    let next = all.reduce((m, c) => Math.max(m, c.number ?? 0), 0);
    const used = new Set<number>();
    return all.map((c) => {
      if (c.number && !used.has(c.number)) { used.add(c.number); return c; }
      const n = ++next;
      used.add(n);
      return { ...c, number: n };
    });
  }

  async epg(): Promise<EpgIndex> {
    const recs = await this.enabled();
    const results = await Promise.allSettled(recs.map(async (r) => (r.type === 'demo' ? this.demo.epg() : new EpgIndex(await this.sources.programmes(r.id)))));
    const ok = results.filter((r): r is PromiseFulfilledResult<EpgIndex> => r.status === 'fulfilled').map((r) => r.value);
    if (recs.length > 0 && ok.length === 0) throw (results[0] as PromiseRejectedResult).reason;
    return ok.length ? EpgIndex.merge(ok) : EpgIndex.EMPTY;
  }

  /** Movies/series from the user's Xtream sources first, then the fictional demo catalogue (if enabled). */
  async media(): Promise<MediaItem[]> {
    const recs = await this.enabled();
    const results = await Promise.allSettled(recs.map((r) => (r.type === 'demo' ? this.demo.media() : this.sources.media(r.id))));
    return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  }
}
