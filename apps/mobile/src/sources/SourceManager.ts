import {
  SourceError, XtreamClient, canSync, migrateSourceRecord, countBy, decodePayload, displayHost, fetchBytes, normalizeChannels, normalizeServer, parseM3U,
  xtreamXmltvUrl, xtreamEpisodes, type Channel, type Episode, type MediaItem, type EncryptedBlob, type FetchLike, type Programme, type SourceRecord, type SourceSecret,
} from '@nexus/core';
import { idb } from '../storage/idb';
import { open as openBlob, seal as sealBlob } from '../storage/secretBox';
import { defaultGuideParser, type GuideParser } from './guide';

/** What the add-source form collects. Secrets are sealed immediately and never stored in plaintext. */
export type NewSource =
  | { type: 'm3u-url'; name: string; url: string; epgUrl?: string; country?: string; declaredAuthorized: boolean }
  | { type: 'm3u-file'; name: string; text: string; epgUrl?: string; country?: string; declaredAuthorized: boolean }
  | { type: 'xtream'; name: string; server: string; username: string; password: string; epgUrl?: string; country?: string; declaredAuthorized: boolean };

export interface SourceStore {
  get<T>(store: 'sources' | 'channels' | 'epg' | 'meta' | 'vod', key: string): Promise<T | undefined>;
  set<T>(store: 'sources' | 'channels' | 'epg' | 'meta' | 'vod', key: string, value: T): Promise<void>;
  delete(store: 'sources' | 'channels' | 'epg' | 'meta' | 'vod', key: string): Promise<void>;
  all<T>(store: 'sources'): Promise<T[]>;
}

export interface SourceManagerDeps {
  store?: SourceStore;
  fetch?: FetchLike;
  seal?: (v: unknown, context: string) => Promise<EncryptedBlob>;
  open?: <T>(b: EncryptedBlob, context: string) => Promise<T>;
  parseGuide?: GuideParser;
  now?: () => number;
  /** Guide window kept on device. */
  epgPastMs?: number;
  epgFutureMs?: number;
}

export const DEMO_SOURCE_ID = 'demo';
/** Basis for the demo source's `verified` level (see docs/feature-status.md, "Demo content policy"). */
export const DEMO_EVIDENCE = 'Fictional channels and programmes. Streams are public test assets published by their owners for player testing (Apple, Mux, Unified Streaming, Blender Foundation CC BY).';
const MAX_EPG_PROGRAMMES = 400_000;

/**
 * Owns the user's sources on this device: add, sync, enable, rename, remove.
 * - Credentials (Xtream passwords, playlist URLs with tokens) and channel lists (whose stream URLs
 *   embed credentials) are stored encrypted (see secretBox). Guides hold no secrets.
 * - A source must carry the user's authorisation attestation before it can sync.
 * - Nothing is sent to NEXUS servers: the device talks to the provider directly.
 */
export class SourceManager {
  private readonly store: SourceStore;
  private readonly f?: FetchLike;
  private readonly seal: (v: unknown, context: string) => Promise<EncryptedBlob>;
  private readonly open: <T>(b: EncryptedBlob, context: string) => Promise<T>;
  private readonly parseGuide: GuideParser;
  private readonly now: () => number;
  private readonly past: number;
  private readonly future: number;
  private readonly listeners = new Set<() => void>();
  private readonly syncing = new Map<string, Promise<SourceRecord>>();
  private ready?: Promise<void>;

  constructor(deps: SourceManagerDeps = {}) {
    this.store = deps.store ?? idb;
    this.f = deps.fetch;
    this.seal = deps.seal ?? sealBlob;
    this.open = deps.open ?? openBlob;
    this.parseGuide = deps.parseGuide ?? defaultGuideParser;
    this.now = deps.now ?? Date.now;
    this.past = deps.epgPastMs ?? 2 * 3600_000;
    this.future = deps.epgFutureMs ?? 36 * 3600_000;
  }

  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  private emit() { this.listeners.forEach((l) => l()); }

  /** First run: the built-in demo source is added once (the user may remove it). */
  private init(): Promise<void> {
    this.ready ??= (async () => {
      if (await this.store.get('meta', 'seeded')) { await this.retireDemoOnce(); return; }
      await this.store.set<SourceRecord>('sources', DEMO_SOURCE_ID, {
        id: DEMO_SOURCE_ID, name: 'NEXUS Demo (fictional)', type: 'demo', enabled: true, status: 'ok',
        authorization: { level: 'verified', verifiedAt: this.now(), verifiedBy: 'NEXUS (bundled demo)', evidence: DEMO_EVIDENCE },
        createdAt: this.now(), channelCount: 0, epgStatus: 'ok',
      });
      await this.store.set('meta', 'seeded', true);
    })().catch((e) => { this.ready = undefined; throw e; });
    return this.ready;
  }

  /**
   * Once the user has a source of their own, the fictional demo is switched off (once: if they turn it
   * back on in Sources, it stays on). Otherwise demo movies and "Demo data" badges mix with real content.
   */
  private async retireDemoOnce(): Promise<void> {
    if (await this.store.get('meta', 'demoRetired')) return;
    const all = await this.store.all<SourceRecord>('sources');
    if (!all.some((s) => s.type !== 'demo')) return;
    const demo = all.find((s) => s.id === DEMO_SOURCE_ID);
    if (demo?.enabled) await this.store.set('sources', DEMO_SOURCE_ID, { ...demo, enabled: false });
    await this.store.set('meta', 'demoRetired', true);
    this.emit();
  }

  async list(): Promise<SourceRecord[]> {
    await this.init();
    return (await this.store.all<SourceRecord>('sources')).map(migrateSourceRecord).sort((a, b) => (a.type === 'demo' ? -1 : b.type === 'demo' ? 1 : a.createdAt - b.createdAt));
  }

  async get(id: string): Promise<SourceRecord | undefined> {
    await this.init();
    const r = await this.store.get<SourceRecord>('sources', id);
    return r && migrateSourceRecord(r);
  }

  private async put(r: SourceRecord) {
    await this.store.set('sources', r.id, r);
    this.emit();
    return r;
  }

  private async require(id: string): Promise<SourceRecord> {
    const r = await this.get(id);
    if (!r) throw new Error('This source no longer exists.');
    return r;
  }

  /** Validates input, seals the secret and stores the source. Does not sync (call `sync`). */
  async add(input: NewSource): Promise<SourceRecord> {
    await this.init();
    const name = input.name.trim();
    if (!name) throw new SourceError('invalid', 'Give the source a name.');
    const epgUrl = input.epgUrl?.trim() || undefined;
    if (epgUrl) assertHttpUrl(epgUrl, 'guide address');
    const id = `src-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let secret: SourceSecret;
    let host: string | undefined;
    let fileChannels: Channel[] | undefined;
    if (input.type === 'm3u-url') {
      const url = input.url.trim();
      assertHttpUrl(url, 'playlist address');
      secret = { type: 'm3u-url', url, epgUrl };
      host = displayHost(url);
    } else if (input.type === 'xtream') {
      const server = normalizeServer(input.server.trim());
      assertHttpUrl(server, 'server address');
      if (!input.username.trim() || !input.password) throw new SourceError('invalid', 'Enter the username and password from your provider.');
      secret = { type: 'xtream', server, username: input.username.trim(), password: input.password, epgUrl };
      host = displayHost(server);
    } else {
      const parsed = looksLikeM3U(input.text) ? parseM3U(input.text) : { header: {}, channels: [] };
      if (parsed.channels.length === 0) throw new SourceError('empty', 'No channels were found in this file. Is it an M3U playlist?');
      secret = { type: 'm3u-file', epgUrl: epgUrl ?? headerGuideUrl(parsed.header) };
      fileChannels = parsed.channels;
      host = 'Imported file';
    }
    const rec: SourceRecord = {
      id, name, type: input.type, displayHost: host, enabled: true,
      status: input.declaredAuthorized ? 'never-synced' : 'needs-authorization',
      authorization: input.declaredAuthorized ? { level: 'declared', declaredAt: this.now() } : { level: 'unverified' },
      country: input.country || undefined, createdAt: this.now(), channelCount: 0,
      transport: transportOf(input.type === 'm3u-url' ? input.url : input.type === 'xtream' ? normalizeServer(input.server.trim()) : undefined),
      secret: await this.seal(secret, `${id}:secret`),
    };
    if (fileChannels) await this.saveChannels(rec, fileChannels);
    const saved = await this.put(rec);
    await this.retireDemoOnce();
    return saved;
  }

  /**
   * `declaredAuthorized` records or withdraws the USER's declaration. It can never raise a source to
   * `verified`, and it can't change the bundled demo source's level.
   */
  async update(id: string, patch: Partial<Pick<SourceRecord, 'name' | 'enabled' | 'country'>> & { declaredAuthorized?: boolean }): Promise<SourceRecord> {
    const r = await this.require(id);
    const { declaredAuthorized, ...fields } = patch;
    const next: SourceRecord = { ...r, ...fields };
    if (fields.name !== undefined) next.name = fields.name.trim() || r.name;
    if (declaredAuthorized !== undefined && r.authorization.level !== 'verified') {
      next.authorization = declaredAuthorized ? { level: 'declared', declaredAt: this.now() } : { level: 'unverified' };
      if (!declaredAuthorized) next.status = 'needs-authorization';
      else if (r.status === 'needs-authorization') next.status = r.lastSyncAt ? 'ok' : 'never-synced';
    }
    return this.put(next);
  }

  async remove(id: string): Promise<void> {
    await this.require(id);
    await this.store.delete('channels', id);
    await this.store.delete('epg', id);
    await this.store.delete('vod', id);
    await this.store.delete('sources', id);
    this.emit();
  }

  /** Decrypted channel list of a source (empty until synced). */
  async channels(id: string): Promise<Channel[]> {
    const blob = await this.store.get<EncryptedBlob>('channels', id);
    return blob ? this.open<Channel[]>(blob, `${id}:channels`) : [];
  }

  /** Movies and series imported from an Xtream source (sealed: they reveal the subscription). */
  async media(id: string): Promise<MediaItem[]> {
    const blob = await this.store.get<EncryptedBlob>('vod', id);
    return blob ? this.open<MediaItem[]>(blob, `${id}:vod`) : [];
  }

  /** Loads a series' episodes on demand (one API call) and caches them with the catalogue. */
  async loadEpisodes(sourceId: string, seriesItemId: string): Promise<Episode[]> {
    const r = await this.require(sourceId);
    if (!r.secret) throw new SourceError('invalid', 'This source has no saved connection details.');
    const secret = await this.open<SourceSecret>(r.secret, `${sourceId}:secret`);
    if (secret.type !== 'xtream') return [];
    const items = await this.media(sourceId);
    const item = items.find((m) => m.id === seriesItemId);
    if (!item) return [];
    if (item.episodes?.length) return item.episodes;
    const info = await new XtreamClient(secret, { fetch: this.f }).seriesInfo(seriesItemId.replace(/^xtseries:/, ''));
    const episodes = xtreamEpisodes(secret, info);
    await this.store.set('vod', sourceId, await this.seal(items.map((m) => (m.id === seriesItemId ? { ...m, episodes } : m)), `${sourceId}:vod`));
    this.emit();
    return episodes;
  }

  /** The guide is sealed too: it reveals which channels a user's playlist contains. */
  async programmes(id: string): Promise<Programme[]> {
    const blob = await this.store.get<EncryptedBlob>('epg', id);
    return blob ? this.open<Programme[]>(blob, `${id}:epg`) : [];
  }

  isSyncing(id: string) { return this.syncing.has(id); }

  /** Downloads the channel list and the guide. Concurrent calls for one source share the same run. */
  sync(id: string): Promise<SourceRecord> {
    const running = this.syncing.get(id);
    if (running) return running;
    const p = this.doSync(id).finally(() => this.syncing.delete(id));
    this.syncing.set(id, p);
    return p;
  }

  private async doSync(id: string): Promise<SourceRecord> {
    const r = await this.require(id);
    if (r.type === 'demo') return r;
    if (!canSync(r.authorization)) {
      await this.put({ ...r, status: 'needs-authorization' });
      throw new SourceError('invalid', 'Declare that you are authorised to use this source before syncing it.');
    }
    if (!r.secret) throw new SourceError('invalid', 'This source has no saved connection details. Remove it and add it again.');
    await this.put({ ...r, status: 'syncing', error: undefined });
    const secret = await this.open<SourceSecret>(r.secret, `${id}:secret`);
    const opts = { fetch: this.f };
    let raw: Channel[];
    let guideUrl = secret.epgUrl;
    let account: SourceRecord['account'];
    let vod: MediaItem[] | undefined;
    try {
      if (secret.type === 'm3u-url') {
        const text = await decodePayload(await fetchBytes(secret.url, opts));
        if (!looksLikeM3U(text)) throw new SourceError('invalid', 'The address did not return an M3U playlist.');
        const parsed = parseM3U(text);
        raw = parsed.channels;
        guideUrl ??= headerGuideUrl(parsed.header);
      } else if (secret.type === 'xtream') {
        const client = new XtreamClient(secret, opts);
        const acc = await client.login();
        account = { status: acc.status, expiresAt: acc.expiresAt, maxConnections: acc.maxConnections, isTrial: acc.isTrial, message: acc.message };
        raw = await client.liveChannels(acc);
        // Movies and series are optional: a failure here never fails the live sync.
        vod = await client.catalogue().catch(() => undefined);
        guideUrl ??= xtreamXmltvUrl(secret);
      } else {
        raw = await this.channels(id); // file source: re-organise what was imported
      }
      if (raw.length === 0) throw new SourceError('empty', 'The source answered but lists no live channels.');
    } catch (e) {
      const latest = await this.require(id);
      await this.put({ ...latest, status: 'error', error: describe(e) });
      throw e;
    }

    if (vod) await this.store.set('vod', id, await this.seal(vod.map((m) => ({ ...m, sourceId: id })), `${id}:vod`));
    let channels = normalizeChannels(raw, { sourceId: id, defaultCountry: r.country });
    let epg: Pick<SourceRecord, 'epgStatus' | 'epgError' | 'epgProgrammeCount'> = { epgStatus: 'none', epgProgrammeCount: 0 };
    if (guideUrl) {
      try {
        const text = await decodePayload(await fetchBytes(guideUrl, { ...opts, timeoutMs: 90_000 }));
        const t = this.now();
        const res = await this.parseGuide({ text, wanted: channels.map((c) => ({ epgId: c.epgId, name: c.name })), from: t - this.past, to: t + this.future });
        channels = channels.map((c, i) => (res.matched[i] && res.matched[i] !== c.epgId ? { ...c, epgId: res.matched[i]! } : c));
        const programmes = res.programmes.slice(0, MAX_EPG_PROGRAMMES);
        await this.store.set('epg', id, await this.seal(programmes, `${id}:epg`));
        epg = { epgStatus: 'ok', epgProgrammeCount: programmes.length };
      } catch (e) {
        epg = { epgStatus: 'error', epgError: describe(e), epgProgrammeCount: (await this.programmes(id)).length };
      }
    }
    const latest = await this.require(id);
    await this.saveChannels(latest, channels);
    return this.put({
      ...latest, ...epg, status: 'ok', error: undefined, lastSyncAt: this.now(), channelCount: channels.length, account,
      ...(vod ? { vodCount: vod.length } : {}),
      countries: countBy(channels, (c) => c.country).slice(0, 5).map(({ value, count }) => ({ code: value, count })),
    });
  }

  private async saveChannels(r: SourceRecord, channels: Channel[]) {
    await this.store.set('channels', r.id, await this.seal(channels, `${r.id}:channels`));
  }
}

function transportOf(url?: string): SourceRecord['transport'] {
  if (!url) return undefined;
  return /^https:/i.test(url) ? 'https' : 'http';
}

function assertHttpUrl(value: string, what: string) {
  let u: URL;
  try { u = new URL(value); } catch { throw new SourceError('invalid', `The ${what} is not a valid web address.`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SourceError('invalid', `The ${what} must start with http:// or https://.`);
}

const looksLikeM3U = (text: string) => /#EXTM3U|#EXTINF/i.test(text.slice(0, 65536));

function headerGuideUrl(header: Record<string, string>): string | undefined {
  const v = header['url-tvg'] ?? header['x-tvg-url'] ?? header['tvg-url'];
  const first = v?.split(',')[0]?.trim();
  return first && /^https?:\/\//i.test(first) ? first : undefined;
}

export function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
