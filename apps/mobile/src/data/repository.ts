import type { Channel, MediaItem, Programme } from '@nexus/core';
import { DEMO_CHANNELS, DEMO_MEDIA, generateDemoEpg } from './demo';

/**
 * Data-access boundary for screens. The prototype ships DemoRepository; production sources
 * (M3U, Xtream Codes, XMLTV — parsers already in @nexus/core) implement the same interface.
 */
export interface ContentRepository {
  channels(): Promise<Channel[]>;
  epg(): Promise<Programme[]>;
  media(): Promise<MediaItem[]>;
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
  epg() { return this.delay(() => generateDemoEpg(), 'programme guide'); }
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
