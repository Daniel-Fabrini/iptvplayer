import { EpgIndex, applyChannelPrefs, type Channel, type ChannelPrefs, type MediaItem } from '@nexus/core';
import { channelPrefs } from '../state/channelPrefs';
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
  /** Notifies when only the channel customisation changed (channels must be re-read; guide and VOD unchanged). */
  subscribeChannelPrefs?(listener: () => void): () => void;
  /** Notifies when only the movie / series catalogue changed (e.g. a series' episodes arrived). */
  subscribeMedia?(listener: () => void): () => void;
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
  constructor(readonly sources: SourceManager, private readonly demo: ContentRepository, private readonly prefs: () => ChannelPrefs = channelPrefs.get) {}

  subscribe = (l: () => void) => this.sources.subscribe(l);
  subscribeChannelPrefs = (l: () => void) => channelPrefs.subscribe(l);
  subscribeMedia = (l: () => void) => this.sources.subscribeMedia(l);

  /** User sources first (they keep their provider numbering); the fictional demo comes last. */
  private async enabled() {
    const recs = (await this.sources.list()).filter((s) => s.enabled);
    return [...recs.filter((r) => r.type !== 'demo'), ...recs.filter((r) => r.type === 'demo')];
  }

  /**
   * THE channel list every screen uses (Live TV, Home, search, favourites, recents, guide, zapping):
   * every enabled source, with the user's customisation applied once here (`applyChannelPrefs`):
   * hidden groups/channels removed, custom order, favourite groups first, duplicates collapsed on
   * request, manual guide mappings, and unique channel numbers (user numbers win, then provider
   * numbers in source order; the rest are numbered after the highest).
   */
  async channels(): Promise<Channel[]> {
    const recs = await this.enabled();
    const results = await Promise.allSettled(recs.map((r) => (r.type === 'demo' ? this.demo.channels() : this.sources.channels(r.id))));
    const ok = results.filter((r): r is PromiseFulfilledResult<Channel[]> => r.status === 'fulfilled');
    if (recs.length > 0 && ok.length === 0) throw (results[0] as PromiseRejectedResult).reason;
    return applyChannelPrefs(ok.flatMap((r) => r.value), this.prefs(), DEMO_SOURCE_ID);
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
