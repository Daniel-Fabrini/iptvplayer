import {
  SourceError, XtreamClient, canSync, clampEpgShift, migrateSourceRecord, countBy, decodePayload, displayHost, fetchBytes, normalizeChannels, normalizeServer, parseM3U, parseM3UAsync,
  shiftProgrammes, toSourceError, xtreamXmltvUrl, xtreamEpisodes, xtreamDetails, catchupInfo,
  type Channel, type Episode, type GuideMode, type MediaItem, type MediaDetails, type EncryptedBlob, type FetchLike, type Programme, type SourceAuthorization,
  type SourceErrorInfo, type SourceRecord, type SourceSecret, type SourceSettings, type SourceType,
} from '@nexus/core';
import { idb } from '../storage/idb';
import { open as openBlob, seal as sealBlob } from '../storage/secretBox';
import { channelPrefs } from '../state/channelPrefs';
import { isIncognito } from '../state/incognito';
import { defaultGuideParser, type GuideChannel, type GuideParser } from './guide';

/** What the add-source form collects. Secrets are sealed immediately and never stored in plaintext. */
export type NewSource =
  | { type: 'm3u-url'; name: string; url: string; epgUrl?: string; country?: string; declaredAuthorized: boolean }
  | { type: 'm3u-file'; name: string; text: string; epgUrl?: string; country?: string; declaredAuthorized: boolean }
  | { type: 'xtream'; name: string; server: string; username: string; password: string; epgUrl?: string; country?: string; declaredAuthorized: boolean };

/** New connection details for an existing source (credentials changed, or restored without them). */
export type ConnectionInput =
  | { type: 'm3u-url'; url: string }
  | { type: 'xtream'; server: string; username: string; password: string };

type StoreName = 'sources' | 'channels' | 'epg' | 'meta' | 'vod';
export interface SourceStore {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  set<T>(store: StoreName, key: string, value: T): Promise<void>;
  delete(store: StoreName, key: string): Promise<void>;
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
  /** Guide ids to keep for a source although nothing matches them automatically (manual mappings). */
  manualGuideIds?: (sourceId: string) => string[];
  /** Per-request timeouts (playlist/API, guide). */
  timeoutMs?: number;
  guideTimeoutMs?: number;
}

/** What a running sync is doing (for "Updating 2 of 3… · Guide"). */
export type SyncPhase = 'connecting' | 'playlist' | 'catalogue' | 'guide' | 'saving';
export interface SyncOptions {
  /** Aborting cancels the run: nothing is written, the previous data stays. */
  signal?: AbortSignal;
  /** Only download the guide again (channels and VOD untouched). */
  guideOnly?: boolean;
}

/** Portable form of a source for backups (see exportForBackup / importFromBackup). */
export interface BackupSource {
  id: string;
  name: string;
  type: SourceType;
  enabled: boolean;
  country?: string;
  authorization: SourceAuthorization;
  settings: SourceSettings;
  /** Decrypted connection details (includes the custom guide URL). Only when exported with includeSecrets. */
  secret?: SourceSecret;
  /** Channel list of an imported file (it cannot be downloaded again). Only with includeSecrets: stream URLs may embed credentials. */
  channels?: Channel[];
}

export const DEMO_SOURCE_ID = 'demo';
/** Basis for the demo source's `verified` level (see docs/feature-status.md, "Demo content policy"). */
export const DEMO_EVIDENCE = 'Fictional channels and programmes. Streams are public test assets published by their owners for player testing (Apple, Mux, Unified Streaming, Blender Foundation CC BY).';
const MAX_EPG_PROGRAMMES = 400_000;
const MAX_IMPORT_CHANNELS = 200_000;
const guideKey = (id: string) => `${id}:guideChannels`;
const episodesKey = (id: string) => `${id}:episodes`;

/**
 * Owns the user's sources on this device: add, sync, enable, rename, remove.
 * - Credentials (Xtream passwords, playlist URLs with tokens) and channel lists (whose stream URLs
 *   embed credentials) are stored encrypted (see secretBox).
 * - A source must carry the user's authorisation attestation before it can sync.
 * - Nothing is sent to PIPO servers: the device talks to the provider directly.
 *
 * Sync is transactional per data set: everything is downloaded and validated first (non-empty,
 * parsed); only then are VOD, guide and channels written, each as one complete record. A failed,
 * cancelled or interrupted sync never replaces or deletes stored channels, VOD or guide.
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
  private readonly manualGuideIds: (sourceId: string) => string[];
  private readonly timeoutMs: number;
  private readonly guideTimeoutMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly progressListeners = new Set<() => void>();
  /** Decrypted channel lists (decrypting 20k channels on every screen refresh is slow). */
  private readonly channelCache = new Map<string, Promise<Channel[]>>();
  /** Movie / series details fetched on demand (session only). */
  private readonly detailsCache = new Map<string, Promise<MediaDetails>>();
  /** get_series_info per source + series, shared by the details and the episodes of a panel (one request, not two). */
  private readonly seriesCache = new Map<string, Promise<{ details: MediaDetails; episodes: Episode[] }>>();
  /** Decrypted VOD catalogues (decrypting 10k titles on every change is slow). */
  private readonly vodCache = new Map<string, Promise<MediaItem[]>>();
  /** Episode lists are saved one series at a time, in order (never a lost update between two series). */
  private episodeWrites = new Map<string, Promise<void>>();
  private readonly mediaListeners = new Set<() => void>();
  /** Sources removed during this session: a sync racing with removal must not write them back. */
  private readonly removed = new Set<string>();
  private readonly syncing = new Map<string, { promise: Promise<SourceRecord>; ctrl: AbortController; phase: SyncPhase; guideOnly: boolean }>();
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
    this.manualGuideIds = deps.manualGuideIds ?? ((id) => channelPrefs.manualGuideIds(id));
    this.timeoutMs = deps.timeoutMs ?? 30_000;
    this.guideTimeoutMs = deps.guideTimeoutMs ?? 90_000;
  }

  /** The fetch used to reach providers (native HTTP on Android), for diagnostics. */
  get fetcher(): FetchLike | undefined { return this.f; }

  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  /** Only the movie / series catalogue changed (episodes of a series arrived): channels and guide stay as they are. */
  subscribeMedia = (l: () => void): (() => void) => { this.mediaListeners.add(l); return () => this.mediaListeners.delete(l); };
  private emit() { this.listeners.forEach((l) => l()); this.progressListeners.forEach((l) => l()); }
  /** Sync progress changes (phase, start, end). Data listeners (`subscribe`) are not called for phase changes. */
  subscribeProgress = (l: () => void): (() => void) => { this.progressListeners.add(l); return () => this.progressListeners.delete(l); };

  /** First run: the built-in demo source is added once (the user may remove it). */
  private init(): Promise<void> {
    this.ready ??= (async () => {
      if (await this.store.get('meta', 'seeded')) { await this.retireDemoOnce(); return; }
      await this.store.set<SourceRecord>('sources', DEMO_SOURCE_ID, {
        id: DEMO_SOURCE_ID, name: 'PIPO Demo (fictional)', type: 'demo', enabled: true, status: 'ok',
        authorization: { level: 'verified', verifiedAt: this.now(), verifiedBy: 'PIPO (bundled demo)', evidence: DEMO_EVIDENCE },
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

  /**
   * A record left in `syncing` by an interrupted run (app closed, crash) is shown with the state it
   * had before: its data was never touched.
   */
  private fix(r: SourceRecord): SourceRecord {
    const m = migrateSourceRecord(r);
    if (m.status !== 'syncing' || this.syncing.has(m.id)) return m;
    return { ...m, status: m.errorInfo || m.error ? 'error' : m.lastSyncAt ? 'ok' : canSync(m.authorization) ? 'never-synced' : 'needs-authorization' };
  }

  async list(): Promise<SourceRecord[]> {
    await this.init();
    return (await this.store.all<SourceRecord>('sources')).map((r) => this.fix(r)).sort((a, b) => (a.type === 'demo' ? -1 : b.type === 'demo' ? 1 : a.createdAt - b.createdAt));
  }

  async get(id: string): Promise<SourceRecord | undefined> {
    await this.init();
    const r = await this.store.get<SourceRecord>('sources', id);
    return r && this.fix(r);
  }

  private async put(r: SourceRecord) {
    if (this.removed.has(r.id)) return r; // removed while a sync was running: never write it back
    await this.store.set('sources', r.id, r);
    this.emit();
    return r;
  }

  private async require(id: string): Promise<SourceRecord> {
    const r = await this.get(id);
    if (!r) throw new SourceError('invalid', 'This source no longer exists.', undefined, { code: 'invalid-input', reason: 'source-missing' });
    return r;
  }

  /** Validates input, seals the secret and stores the source. Does not sync (call `sync`). */
  async add(input: NewSource): Promise<SourceRecord> {
    await this.init();
    const name = input.name.trim();
    if (!name) throw inputError('Give the source a name.', 'input-name');
    const epgUrl = input.epgUrl?.trim() || undefined;
    if (epgUrl) assertHttpUrl(epgUrl, 'guide address');
    const id = `src-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let secret: SourceSecret;
    let host: string | undefined;
    let fileChannels: Channel[] | undefined;
    if (input.type === 'm3u-file') {
      const parsed = looksLikeM3U(input.text) ? parseM3U(input.text) : { header: {}, channels: [] };
      if (parsed.channels.length === 0) throw new SourceError('empty', 'No channels were found in this file. Is it an M3U playlist?', undefined, { reason: 'file-no-channels' });
      secret = { type: 'm3u-file', epgUrl: epgUrl ?? headerGuideUrl(parsed.header) };
      fileChannels = parsed.channels;
      host = 'Imported file';
    } else {
      ({ secret, host } = connectionSecret(input, epgUrl));
    }
    const rec: SourceRecord = {
      id, name, type: input.type, displayHost: host, enabled: true,
      status: input.declaredAuthorized ? 'never-synced' : 'needs-authorization',
      authorization: input.declaredAuthorized ? { level: 'declared', declaredAt: this.now() } : { level: 'unverified' },
      country: input.country || undefined, createdAt: this.now(), channelCount: 0,
      transport: transportOf(input.type === 'm3u-url' ? input.url : input.type === 'xtream' ? normalizeServer(input.server.trim()) : undefined),
      settings: { guideMode: epgUrl ? 'custom' : 'auto' },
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
    if (fields.name !== undefined) next.name = fields.name.trim().slice(0, 60) || r.name;
    if (declaredAuthorized !== undefined && r.authorization.level !== 'verified') {
      next.authorization = declaredAuthorized ? { level: 'declared', declaredAt: this.now() } : { level: 'unverified' };
      if (!declaredAuthorized) next.status = 'needs-authorization';
      else if (r.status === 'needs-authorization') next.status = r.lastSyncAt ? 'ok' : 'never-synced';
    }
    return this.put(next);
  }

  /** Current decrypted guide address of a source (custom URL), for the edit form. Never logged. */
  async guideUrl(id: string): Promise<string | undefined> {
    const r = await this.require(id);
    if (!r.secret) return undefined;
    return (await this.open<SourceSecret>(r.secret, `${id}:secret`)).epgUrl;
  }

  /**
   * Guide settings: where the guide comes from, the external XMLTV URL (validated http(s); sealed with
   * the secret because it may hold a token) and the manual time correction. Takes effect on the next
   * guide download, except the time correction, which applies immediately.
   */
  async updateGuide(id: string, patch: { guideMode?: GuideMode; epgUrl?: string | null; epgTimeShiftMinutes?: number }): Promise<SourceRecord> {
    const r = await this.require(id);
    if (r.type === 'demo') return r;
    const settings: SourceSettings = { ...r.settings };
    if (patch.guideMode) settings.guideMode = patch.guideMode;
    if (patch.epgTimeShiftMinutes !== undefined) settings.epgTimeShiftMinutes = clampEpgShift(patch.epgTimeShiftMinutes);
    let secretBlob = r.secret;
    if (patch.epgUrl !== undefined && r.secret) {
      const url = patch.epgUrl?.trim() || undefined;
      if (url) assertHttpUrl(url, 'guide address');
      const secret = await this.open<SourceSecret>(r.secret, `${id}:secret`);
      secretBlob = await this.seal({ ...secret, epgUrl: url }, `${id}:secret`);
      if (!url && settings.guideMode === 'custom') settings.guideMode = 'auto';
    }
    if (settings.guideMode === 'custom' && patch.epgUrl === undefined && r.secret) {
      const current = (await this.open<SourceSecret>(r.secret, `${id}:secret`)).epgUrl;
      if (!current) throw inputError('Enter the guide address first.', 'input-url', { field: 'guide address' });
    }
    return this.put({ ...(await this.require(id)), settings, secret: secretBlob });
  }

  /** Replaces the connection details (new password, new playlist link, or restore without secrets). */
  async updateConnection(id: string, input: ConnectionInput): Promise<SourceRecord> {
    const r = await this.require(id);
    if (r.type !== input.type) throw inputError('The source type cannot be changed.', 'unknown');
    const previous = r.secret ? await this.open<SourceSecret>(r.secret, `${id}:secret`).catch(() => undefined) : undefined;
    const { secret, host } = connectionSecret(input, previous?.epgUrl);
    const transport = transportOf(input.type === 'm3u-url' ? input.url.trim() : normalizeServer(input.server.trim()));
    const status: SourceRecord['status'] = !canSync(r.authorization) ? 'needs-authorization' : r.lastSyncAt ? 'ok' : 'never-synced';
    return this.put({ ...r, displayHost: host, transport, secret: await this.seal(secret, `${id}:secret`), status, error: undefined, errorInfo: undefined });
  }

  async remove(id: string): Promise<void> {
    await this.require(id);
    this.removed.add(id);
    this.syncing.get(id)?.ctrl.abort();
    await this.purge(id);
    channelPrefs.forget(id);
    this.emit();
  }

  private async purge(id: string) {
    await this.store.delete('sources', id);
    await this.store.delete('channels', id);
    await this.store.delete('epg', id);
    await this.store.delete('epg', guideKey(id));
    await this.store.delete('vod', id);
    await this.store.delete('vod', episodesKey(id));
    this.channelCache.delete(id);
    this.vodCache.delete(id);
    this.forgetSeries(id);
  }

  private forgetSeries(sourceId: string) {
    for (const k of [...this.seriesCache.keys()]) if (k.startsWith(`${sourceId}\n`)) this.seriesCache.delete(k);
  }

  /** Decrypted channel list of a source as stored (empty until synced). User prefs are applied by the repository. */
  channels(id: string): Promise<Channel[]> {
    let p = this.channelCache.get(id);
    if (!p) {
      p = this.store.get<EncryptedBlob>('channels', id).then((blob) => (blob ? this.open<Channel[]>(blob, `${id}:channels`) : []));
      p.catch(() => this.channelCache.delete(id));
      this.channelCache.set(id, p);
    }
    return p;
  }

  /** Movies and series imported from an Xtream source (sealed: they reveal the subscription). */
  media(id: string): Promise<MediaItem[]> {
    let p = this.vodCache.get(id);
    if (!p) {
      p = (async () => {
        const blob = await this.store.get<EncryptedBlob>('vod', id);
        if (!blob) return [];
        const [items, episodes] = await Promise.all([this.open<MediaItem[]>(blob, `${id}:vod`), this.savedEpisodes(id)]);
        return Object.keys(episodes).length ? items.map((m) => (episodes[m.id] && !m.episodes?.length ? { ...m, episodes: episodes[m.id] } : m)) : items;
      })();
      p.catch(() => this.vodCache.delete(id));
      this.vodCache.set(id, p);
    }
    return p;
  }

  /** Episode lists fetched earlier (series id → episodes), sealed separately from the catalogue. Unreadable = none. */
  private async savedEpisodes(id: string): Promise<Record<string, Episode[]>> {
    try {
      const blob = await this.store.get<EncryptedBlob>('vod', episodesKey(id));
      return blob ? await this.open<Record<string, Episode[]>>(blob, `${id}:episodes`) : {};
    } catch (e) {
      console.warn('[nexus/sources] saved episodes unreadable; they will be fetched again', e);
      return {};
    }
  }

  /** One get_series_info per series (in flight or done), shared by details and episodes. Failures are not cached. */
  private seriesInfo(sourceId: string, itemId: string): Promise<{ details: MediaDetails; episodes: Episode[] }> {
    const key = `${sourceId}\n${itemId}`;
    let p = this.seriesCache.get(key);
    if (!p) {
      p = (async () => {
        const r = await this.require(sourceId);
        if (!r.secret) throw new SourceError('invalid', 'This source has no saved connection details.', undefined, { code: 'invalid-input', reason: 'no-secret' });
        const secret = await this.open<SourceSecret>(r.secret, `${sourceId}:secret`);
        if (secret.type !== 'xtream') return { details: {}, episodes: [] };
        const info = await new XtreamClient(secret, { fetch: this.f }).seriesInfo(itemId.replace(/^xtseries:/, ''));
        if (!info || typeof info !== 'object') throw new SourceError('invalid', 'The provider sent an invalid series description.', undefined, { code: 'invalid-playlist', reason: 'unexpected-response' });
        return { details: xtreamDetails(info.info), episodes: xtreamEpisodes(secret, info) };
      })();
      p.catch(() => this.seriesCache.delete(key));
      this.seriesCache.set(key, p);
    }
    return p;
  }

  /**
   * Extra details of a movie / series (plot, cast, duration, original title, backdrop…) from the
   * provider (Xtream get_vod_info / get_series_info), cached in memory for the session. Sources that
   * cannot provide details (M3U, demo) resolve to `{}`. A failure rejects (the panel shows what it has)
   * and is not cached, so opening the title again retries.
   */
  mediaDetails(sourceId: string, itemId: string): Promise<MediaDetails> {
    const key = `${sourceId}\n${itemId}`;
    let p = this.detailsCache.get(key);
    if (!p) {
      p = (async () => {
        const r = await this.require(sourceId);
        if (!r.secret) return {};
        const secret = await this.open<SourceSecret>(r.secret, `${sourceId}:secret`);
        if (secret.type !== 'xtream') return {};
        const client = new XtreamClient(secret, { fetch: this.f });
        if (itemId.startsWith('xtvod:')) return xtreamDetails((await client.vodInfo(itemId.slice(6))).info);
        if (itemId.startsWith('xtseries:')) return (await this.seriesInfo(sourceId, itemId)).details;
        return {};
      })();
      p.catch(() => this.detailsCache.delete(key));
      this.detailsCache.set(key, p);
    }
    return p;
  }

  /**
   * A series' episodes, on demand: from the catalogue when already known, else one get_series_info
   * (shared with the details, deduplicated while in flight). The catalogue in memory gets them at once
   * and only the catalogue listeners are told (no reload of channels / guide); the list is saved, sealed,
   * in its own small record in the background (the 10k-title catalogue is not re-encrypted).
   */
  async loadEpisodes(sourceId: string, seriesItemId: string): Promise<Episode[]> {
    const items = await this.media(sourceId);
    const item = items.find((m) => m.id === seriesItemId);
    if (!item) return [];
    if (item.episodes?.length) return item.episodes;
    const { episodes } = await this.seriesInfo(sourceId, seriesItemId);
    if (!episodes.length) {
      // An expired / disabled account often answers get_series_info with an empty description: confirm the
      // account before telling the viewer the provider lists no episodes (login() throws expired / auth).
      await this.checkAccount(sourceId);
      return episodes;
    }
    const current = await this.media(sourceId).catch(() => items);
    this.vodCache.set(sourceId, Promise.resolve(current.map((m) => (m.id === seriesItemId ? { ...m, episodes } : m))));
    // Incognito: the episodes stay in memory for this session only; a saved record would show the series was opened.
    if (!isIncognito()) this.saveEpisodes(sourceId, seriesItemId, episodes);
    this.mediaListeners.forEach((l) => l());
    return episodes;
  }

  /** Re-checks an Xtream account (player_api login); throws the provider's account error, if any. */
  private async checkAccount(sourceId: string): Promise<void> {
    const r = await this.require(sourceId);
    if (!r.secret) return;
    const secret = await this.open<SourceSecret>(r.secret, `${sourceId}:secret`);
    if (secret.type !== 'xtream') return;
    await new XtreamClient(secret, { fetch: this.f, now: this.now }).login();
  }

  private saveEpisodes(sourceId: string, seriesItemId: string, episodes: Episode[]): void {
    const prev = this.episodeWrites.get(sourceId) ?? Promise.resolve();
    const next = prev.then(async () => {
      if (this.removed.has(sourceId)) return;
      const all = await this.savedEpisodes(sourceId);
      all[seriesItemId] = episodes;
      await this.store.set('vod', episodesKey(sourceId), await this.seal(all, `${sourceId}:episodes`));
    }).catch((e: unknown) => console.warn('[nexus/sources] could not save episodes (they stay in memory)', e));
    this.episodeWrites.set(sourceId, next);
  }

  /** The guide (sealed: it reveals which channels a user's playlist contains), with the source's time correction applied. */
  async programmes(id: string): Promise<Programme[]> {
    const blob = await this.store.get<EncryptedBlob>('epg', id);
    if (!blob) return [];
    const list = await this.open<Programme[]>(blob, `${id}:epg`);
    const shift = (await this.store.get<SourceRecord>('sources', id))?.settings?.epgTimeShiftMinutes ?? 0;
    return shiftProgrammes(list, shift);
  }

  /**
   * Decrypted connection details, for the "Test my list" diagnostics only. Callers must never log or
   * display them unredacted (see redactText in @nexus/core).
   */
  async connectionFor(id: string): Promise<SourceSecret | undefined> {
    const r = await this.require(id);
    return r.secret ? this.open<SourceSecret>(r.secret, `${id}:secret`) : undefined;
  }

  /** Guide channels (id + display name) from the last successful guide download, for manual mapping. */
  async guideChannels(id: string): Promise<GuideChannel[]> {
    const blob = await this.store.get<EncryptedBlob>('epg', guideKey(id));
    return blob ? this.open<GuideChannel[]>(blob, `${id}:guideChannels`) : [];
  }

  /**
   * How much past guide to keep: the default (2 h), or the longest catch-up archive of this source's
   * channels (capped at 7 days) so past programmes can be picked for replay.
   */
  private pastFor(channels: readonly Channel[]): number {
    let days = 0;
    for (const c of channels) { const d = catchupInfo(c)?.days ?? 0; if (d > days) days = d; }
    return Math.max(this.past, Math.min(days, 7) * 86_400_000);
  }

  isSyncing(id: string) { return this.syncing.has(id); }
  /** Phase of the running sync of `id`, if any. */
  syncPhase(id: string): SyncPhase | undefined { return this.syncing.get(id)?.phase; }
  /** Cancels a running sync: nothing it downloaded is written; the source keeps its previous data and state. */
  cancel(id: string) { this.syncing.get(id)?.ctrl.abort(); }

  /**
   * Downloads the channel list and the guide (or only the guide). Concurrent calls for one source share
   * the same run. Rejects with a SourceError; `code: 'cancelled'` when cancelled.
   */
  sync(id: string, opts: SyncOptions = {}): Promise<SourceRecord> {
    const running = this.syncing.get(id);
    if (running) {
      if (opts.signal) opts.signal.addEventListener('abort', () => running.ctrl.abort(), { once: true });
      return running.promise;
    }
    const ctrl = new AbortController();
    if (opts.signal) {
      if (opts.signal.aborted) ctrl.abort();
      else opts.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    }
    const entry = { ctrl, phase: 'connecting' as SyncPhase, guideOnly: !!opts.guideOnly, promise: undefined as unknown as Promise<SourceRecord> };
    entry.promise = this.doSync(id, ctrl.signal, !!opts.guideOnly, (p) => { entry.phase = p; this.progressListeners.forEach((l) => l()); })
      .finally(() => { this.syncing.delete(id); this.emit(); });
    this.syncing.set(id, entry);
    return entry.promise;
  }

  /** Downloads only the guide (channels and VOD untouched). */
  syncGuide(id: string, opts: Omit<SyncOptions, 'guideOnly'> = {}): Promise<SourceRecord> {
    return this.sync(id, { ...opts, guideOnly: true });
  }

  private async doSync(id: string, signal: AbortSignal, guideOnly: boolean, phase: (p: SyncPhase) => void): Promise<SourceRecord> {
    const r = await this.require(id);
    if (r.type === 'demo') return r;
    if (!canSync(r.authorization)) {
      await this.put({ ...r, status: 'needs-authorization' });
      throw new SourceError('invalid', 'Declare that you are authorised to use this source before syncing it.', undefined, { code: 'invalid-input', reason: 'not-authorised' });
    }
    if (!r.secret) {
      await this.put({ ...r, status: 'needs-credentials' });
      throw new SourceError('invalid', 'This source has no saved connection details. Enter them again in the source settings.', undefined, { code: 'invalid-input', reason: 'no-secret' });
    }
    await this.put({ ...r, status: 'syncing' });
    const opts = { fetch: this.f, signal, timeoutMs: this.timeoutMs };
    const secret = await this.open<SourceSecret>(r.secret, `${id}:secret`);
    const mode: GuideMode = r.settings?.guideMode ?? (secret.epgUrl ? 'custom' : 'auto');
    let raw: Channel[] | undefined;
    let autoGuideUrl: string | undefined;
    let account: SourceRecord['account'] = r.account;
    let vod: MediaItem[] | undefined;
    let channels: Channel[];
    const previous = await this.channels(id);

    // 1. Channel list (and account, VOD): downloaded and validated, nothing written yet.
    try {
      if (!guideOnly) {
        if (secret.type === 'm3u-url') {
          phase('playlist');
          const text = await decodePayload(await fetchBytes(secret.url, opts));
          if (!looksLikeM3U(text)) throw new SourceError('invalid', 'The address did not return an M3U playlist.', undefined, { reason: 'not-m3u' });
          // Yields to the main thread every few thousand lines: a background refresh never freezes the TV UI.
          const parsed = await parseM3UAsync(text, { signal });
          if (parsed.channels.length > 0 && !parsed.channels.some((c) => /^[a-z][a-z0-9+.-]*:\/\//i.test(c.url))) {
            throw new SourceError('invalid', 'The playlist has entries but no stream addresses.', undefined, { reason: 'no-urls' });
          }
          raw = parsed.channels;
          autoGuideUrl = headerGuideUrl(parsed.header);
        } else if (secret.type === 'xtream') {
          phase('connecting');
          const client = new XtreamClient(secret, { ...opts, now: this.now });
          const acc = await client.login();
          account = { status: acc.status, expiresAt: acc.expiresAt, maxConnections: acc.maxConnections, activeConnections: acc.activeConnections, isTrial: acc.isTrial, message: acc.message, timezone: acc.timezone };
          phase('playlist');
          raw = await client.liveChannels(acc);
          phase('catalogue');
          // Movies and series are optional: a failure here never fails the live sync (previous VOD kept).
          vod = await client.catalogue().catch((e: unknown) => { if (signal.aborted) throw e; return undefined; });
          autoGuideUrl = xtreamXmltvUrl(secret);
        } else {
          raw = previous; // file source: re-organise what was imported
        }
        if (raw.length === 0) throw new SourceError('empty', 'The source answered but lists no live channels.');
        channels = normalizeChannels(raw, { sourceId: id, defaultCountry: r.country });
      } else {
        channels = previous;
        if (secret.type === 'xtream') autoGuideUrl = xtreamXmltvUrl(secret);
        else if (secret.type === 'm3u-url' && mode === 'auto') {
          // The guide named in the playlist header: re-read the header only.
          const text = await decodePayload(await fetchBytes(secret.url, opts));
          autoGuideUrl = looksLikeM3U(text) ? headerGuideUrl(parseM3U(text.slice(0, 8192)).header) : undefined;
        } else if (secret.type === 'm3u-file') autoGuideUrl = secret.epgUrl;
      }
    } catch (e) {
      return this.failed(id, e, signal);
    }

    // Until a new guide is parsed, channels keep the guide links of the previous sync (the stored guide uses them).
    const prevEpg = new Map(previous.map((c) => [c.key, c.epgId]));
    const keepLinks = (list: Channel[]) => (guideOnly ? list : list.map((c) => { const p = prevEpg.get(c.key); return p !== undefined && p !== c.epgId ? { ...c, epgId: p } : c; }));

    // 2. Guide: a failure keeps the previous guide (and links).
    const guideUrl = mode === 'none' ? undefined : mode === 'custom' ? secret.epgUrl : secret.type === 'm3u-file' ? secret.epgUrl : autoGuideUrl;
    let epg: Pick<SourceRecord, 'epgStatus' | 'epgError' | 'epgErrorInfo' | 'epgProgrammeCount' | 'epgSyncAt' | 'epgMatchedCount' | 'epgChannelCount'> =
      { epgStatus: r.epgStatus, epgError: r.epgError, epgErrorInfo: r.epgErrorInfo, epgProgrammeCount: r.epgProgrammeCount, epgSyncAt: r.epgSyncAt, epgMatchedCount: r.epgMatchedCount, epgChannelCount: r.epgChannelCount };
    let newGuide: { programmes: Programme[]; guideChannels: GuideChannel[] } | undefined;
    if (mode === 'none') {
      epg = { epgStatus: 'none', epgProgrammeCount: r.epgProgrammeCount ?? 0 };
    } else if (guideUrl) {
      phase('guide');
      try {
        const text = await decodePayload(await fetchBytes(guideUrl, { ...opts, timeoutMs: this.guideTimeoutMs }));
        const t = this.now();
        const wanted = channels.map((c) => ({ epgId: (c.attrs?.['tvg-id'] ?? c.epgId) || undefined, name: c.name, aliases: c.attrs?.['tvg-name'] ? [c.attrs['tvg-name']] : undefined }));
        const res = await this.parseGuide({ text, wanted, keepIds: this.manualGuideIds(id), from: t - this.pastFor(channels), to: t + this.future }, signal);
        if (signal.aborted) throw new SourceError('cancelled', 'Cancelled.');
        if (res.programmes.length === 0) throw new SourceError('empty', 'The guide has no programmes for your channels in the coming hours.', undefined, { reason: 'no-channels' });
        channels = channels.map((c, i) => { const m = res.matched[i]; return m != null && m !== c.epgId ? { ...c, epgId: m } : c; });
        const programmes = res.programmes.slice(0, MAX_EPG_PROGRAMMES);
        const withGuide = new Set(programmes.map((p) => p.channelId));
        newGuide = { programmes, guideChannels: res.guideChannels };
        epg = {
          epgStatus: 'ok', epgError: undefined, epgErrorInfo: undefined, epgProgrammeCount: programmes.length, epgSyncAt: this.now(),
          epgMatchedCount: channels.filter((c) => c.epgId && withGuide.has(c.epgId)).length, epgChannelCount: res.guideChannels.length,
        };
      } catch (e) {
        if (signal.aborted) return this.failed(id, e, signal);
        channels = keepLinks(channels);
        const err = toSourceError(e);
        epg = { ...epg, epgStatus: 'error', epgError: err.message, epgErrorInfo: err.toInfo() };
        if (guideOnly) {
          const latest = await this.require(id);
          await this.put({ ...latest, ...epg, status: latest.lastSyncAt ? 'ok' : 'never-synced', lastAttemptAt: this.now() });
          throw err;
        }
      }
    } else {
      channels = keepLinks(channels);
      epg = { ...epg, epgStatus: r.epgStatus === 'ok' ? 'ok' : 'none' };
    }

    // 3. Commit. Re-check the source still exists and the run wasn't cancelled; each write is one complete record.
    if (signal.aborted) return this.failed(id, new SourceError('cancelled', 'Cancelled.'), signal);
    phase('saving');
    const latest = await this.require(id);
    const keepVod = vod && vod.length === 0 && (r.vodCount ?? 0) > 0; // an empty catalogue never wipes a good one
    if (vod && !keepVod) {
      await this.store.set('vod', id, await this.seal(vod.map((m) => ({ ...m, sourceId: id })), `${id}:vod`));
      // A new catalogue: episode lists are fetched again (seasons may have been added).
      await this.store.delete('vod', episodesKey(id));
      this.vodCache.delete(id);
      this.forgetSeries(id);
    }
    if (newGuide) {
      await this.store.set('epg', id, await this.seal(newGuide.programmes, `${id}:epg`));
      await this.store.set('epg', guideKey(id), await this.seal(newGuide.guideChannels, `${id}:guideChannels`));
    }
    await this.saveChannels(latest, channels);
    if (this.removed.has(id)) { await this.purge(id); throw new SourceError('cancelled', 'Cancelled.'); }
    return this.put({
      ...latest, ...epg, status: 'ok', error: undefined, errorInfo: undefined, lastAttemptAt: this.now(),
      ...(guideOnly ? {} : { lastSyncAt: this.now(), channelCount: channels.length, account }),
      ...(vod && !keepVod ? { vodCount: vod.length } : {}),
      countries: countBy(channels, (c) => c.country).slice(0, 5).map(({ value, count }) => ({ code: value, count })),
    });
  }

  /** Records a failure without touching stored data. Cancellation restores the previous state silently. */
  private async failed(id: string, e: unknown, signal: AbortSignal): Promise<never> {
    const err = signal.aborted ? new SourceError('cancelled', 'Cancelled.') : toSourceError(e);
    const latest = await this.get(id);
    if (latest) {
      if (err.code === 'cancelled') {
        const prev: SourceRecord['status'] = latest.errorInfo || latest.error ? 'error' : latest.lastSyncAt ? 'ok' : 'never-synced';
        await this.put({ ...latest, status: prev });
      } else {
        await this.put({ ...latest, status: 'error', error: err.message, errorInfo: err.toInfo(), lastAttemptAt: this.now() });
      }
    }
    throw err;
  }

  private async saveChannels(r: SourceRecord, channels: Channel[]) {
    await this.store.set('channels', r.id, await this.seal(channels, `${r.id}:channels`));
    this.channelCache.set(r.id, Promise.resolve(channels));
  }

  // ------------------------------------------------------------------------------------------
  // Backup
  // ------------------------------------------------------------------------------------------

  /**
   * Sources for a backup file (the demo source is excluded). With `includeSecrets`, the decrypted
   * connection details and imported-file channel lists are included: the caller must encrypt the
   * payload before it touches disk.
   */
  async exportForBackup({ includeSecrets }: { includeSecrets: boolean }): Promise<BackupSource[]> {
    const out: BackupSource[] = [];
    for (const r of await this.list()) {
      if (r.type === 'demo') continue;
      const item: BackupSource = {
        id: r.id, name: r.name, type: r.type, enabled: r.enabled, ...(r.country ? { country: r.country } : {}),
        authorization: r.authorization.level === 'declared' ? { level: 'declared', declaredAt: r.authorization.declaredAt } : { level: 'unverified' },
        settings: { ...r.settings },
      };
      if (includeSecrets && r.secret) {
        item.secret = await this.open<SourceSecret>(r.secret, `${r.id}:secret`);
        if (r.type === 'm3u-file') item.channels = await this.channels(r.id);
      }
      out.push(item);
    }
    return out;
  }

  /**
   * Restores sources from a backup (untrusted input: every field is validated; invalid items are
   * skipped). Secrets are sealed with this device's key. Nothing is synced. Items without connection
   * details are added with status `needs-credentials`. `merge` skips sources that already exist
   * (same type + address + username); `replace` first removes every non-demo source — only after the
   * whole file validated. A backup can never mark a source as `verified`.
   */
  async importFromBackup(items: unknown, mode: 'merge' | 'replace'): Promise<{ idMap: Record<string, string>; added: number; skipped: number }> {
    await this.init();
    const list = Array.isArray(items) ? items : [];
    const valid = list.map(validateBackupItem);
    let skipped = valid.filter((v) => !v).length;
    if (mode === 'replace') {
      for (const s of await this.list()) if (s.type !== 'demo') await this.remove(s.id);
    }
    const existing = new Set<string>();
    if (mode === 'merge') {
      for (const s of await this.list()) {
        if (s.type === 'demo') continue;
        const sec = s.secret ? await this.open<SourceSecret>(s.secret, `${s.id}:secret`).catch(() => undefined) : undefined;
        existing.add(identity(s.type, s.name, sec));
      }
    }
    const idMap: Record<string, string> = {};
    const usedIds = new Set<string>();
    let added = 0;
    for (const item of valid) {
      if (!item) continue;
      const ident = identity(item.type, item.name, item.secret);
      if (existing.has(ident)) { skipped++; continue; }
      existing.add(ident);
      // Keep the backup's source id when it is free: channel keys ("<sourceId>:…") then stay the same, so
      // channel locks, child-profile blocks, favourites and progress keep pointing at the right channels.
      // A removed id is reused only when no (cancelled) sync for it is still running and could write over it.
      const reuse = /^src-[a-z0-9-]{1,64}$/i.test(item.id) && !usedIds.has(item.id) && !this.syncing.has(item.id) && !(await this.get(item.id));
      if (reuse) this.removed.delete(item.id);
      const id = reuse ? item.id : `src-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      usedIds.add(id);
      const url = item.secret?.type === 'm3u-url' ? item.secret.url : item.secret?.type === 'xtream' ? item.secret.server : undefined;
      const hasChannels = item.type === 'm3u-file' && !!item.channels?.length;
      const usable = item.type === 'm3u-file' ? hasChannels : !!item.secret;
      const declared = item.authorization.level === 'declared';
      const rec: SourceRecord = {
        id, name: item.name, type: item.type, enabled: item.enabled, ...(item.country ? { country: item.country } : {}),
        displayHost: url ? displayHost(url) : item.type === 'm3u-file' ? 'Imported file' : undefined,
        transport: transportOf(url),
        authorization: declared ? { level: 'declared', declaredAt: item.authorization.declaredAt ?? this.now() } : { level: 'unverified' },
        status: !usable ? 'needs-credentials' : declared ? 'never-synced' : 'needs-authorization',
        ...(!usable ? { errorInfo: { code: 'invalid-input', reason: 'no-secret', message: 'Restored without connection details. Enter them again to use this source.' } satisfies SourceErrorInfo, error: 'Restored without connection details. Enter them again to use this source.' } : {}),
        createdAt: this.now(), channelCount: 0, settings: item.settings,
        ...(item.secret ? { secret: await this.seal(item.secret, `${id}:secret`) } : item.type === 'm3u-file' ? { secret: await this.seal({ type: 'm3u-file' }, `${id}:secret`) } : {}),
      };
      if (hasChannels) {
        const channels = item.channels!.map((c) => ({ ...c, key: c.key.startsWith(`${item.id}:`) ? `${id}:${c.key.slice(item.id.length + 1)}` : c.key, sourceId: id }));
        await this.saveChannels(rec, channels);
        rec.channelCount = channels.length;
      }
      await this.put(rec);
      idMap[item.id] = id;
      added++;
    }
    await this.retireDemoOnce();
    this.emit();
    return { idMap, added, skipped };
  }
}

function identity(type: SourceType, name: string, secret?: SourceSecret): string {
  if (secret?.type === 'm3u-url') return `m3u-url|${secret.url.trim()}`;
  if (secret?.type === 'xtream') return `xtream|${normalizeServer(secret.server).toLowerCase()}|${secret.username}`;
  return `${type}|name:${name.trim().toLowerCase()}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 2048) => (typeof v === 'string' && v.length <= max ? v : undefined);
const isHttp = (v: string | undefined) => { if (!v) return false; try { assertHttpUrl(v, 'address'); return true; } catch { return false; } };

/** Defensive validation of one backup item; returns undefined when unusable. */
export function validateBackupItem(v: unknown): BackupSource | undefined {
  if (!isObj(v)) return undefined;
  const id = str(v.id, 200), name = str(v.name, 200)?.trim().slice(0, 60);
  const type = v.type;
  if (!id || !name || (type !== 'm3u-url' && type !== 'm3u-file' && type !== 'xtream')) return undefined;
  const country = typeof v.country === 'string' && /^[A-Z]{2}$/.test(v.country) ? v.country : undefined;
  const a = isObj(v.authorization) ? v.authorization : {};
  const declaredAt = typeof a.declaredAt === 'number' && Number.isFinite(a.declaredAt) ? a.declaredAt : undefined;
  const authorization: SourceAuthorization = a.level === 'declared' ? { level: 'declared', ...(declaredAt ? { declaredAt } : {}) } : { level: 'unverified' };
  const s = isObj(v.settings) ? v.settings : {};
  const settings: SourceSettings = {};
  if (s.guideMode === 'auto' || s.guideMode === 'custom' || s.guideMode === 'none') settings.guideMode = s.guideMode;
  if (typeof s.epgTimeShiftMinutes === 'number') settings.epgTimeShiftMinutes = clampEpgShift(s.epgTimeShiftMinutes);
  let secret: SourceSecret | undefined;
  if (isObj(v.secret) && v.secret.type === type) {
    const epg = str(v.secret.epgUrl);
    const epgUrl = isHttp(epg) ? epg : undefined;
    if (type === 'm3u-url') {
      const url = str(v.secret.url, 8192);
      if (isHttp(url)) secret = { type, url: url!.trim(), ...(epgUrl ? { epgUrl } : {}) };
    } else if (type === 'xtream') {
      const server = str(v.secret.server), username = str(v.secret.username, 500), password = str(v.secret.password, 500);
      const output = v.secret.output === 'ts' || v.secret.output === 'm3u8' ? v.secret.output : undefined;
      if (server && isHttp(normalizeServer(server)) && username?.trim() && password) secret = { type, server: normalizeServer(server), username: username.trim(), password, ...(output ? { output } : {}), ...(epgUrl ? { epgUrl } : {}) };
    } else {
      secret = { type, ...(epgUrl ? { epgUrl } : {}) };
    }
  }
  if (settings.guideMode === 'custom' && !secret?.epgUrl) settings.guideMode = 'auto';
  let channels: Channel[] | undefined;
  if (type === 'm3u-file' && Array.isArray(v.channels)) {
    channels = v.channels.slice(0, MAX_IMPORT_CHANNELS).flatMap((c): Channel[] => {
      if (!isObj(c)) return [];
      const key = str(c.key, 1000), cname = str(c.name, 500), url = str(c.url, 8192), group = str(c.group, 500) ?? 'Uncategorized';
      if (!key || !cname || !url) return [];
      const ch: Channel = { key, name: cname, url, group, epgId: str(c.epgId, 500) ?? '' };
      if (typeof c.number === 'number' && Number.isInteger(c.number) && c.number > 0) ch.number = c.number;
      const logo = str(c.logo);
      if (logo && isHttp(logo)) ch.logo = logo;
      for (const f of ['country', 'category'] as const) { const x = str(c[f], 40); if (x) (ch as unknown as Record<string, string>)[f] = x; }
      if (isObj(c.attrs)) ch.attrs = Object.fromEntries(Object.entries(c.attrs).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].length < 4096).slice(0, 64));
      if (isObj(c.hints)) ch.hints = Object.fromEntries(Object.entries(c.hints).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].length < 4096).slice(0, 32));
      if (isObj(c.catchup) && typeof c.catchup.type === 'string' && typeof c.catchup.days === 'number') {
        const t = c.catchup.type;
        if (['xtream', 'default', 'append', 'shift', 'flussonic', 'xc'].includes(t)) ch.catchup = { type: t as never, days: Math.max(0, Math.min(60, c.catchup.days)), ...(str(c.catchup.source) ? { source: str(c.catchup.source)! } : {}) };
      }
      return [ch];
    });
  }
  return { id, name, type, enabled: v.enabled !== false, ...(country ? { country } : {}), authorization, settings, ...(secret ? { secret } : {}), ...(channels ? { channels } : {}) };
}

function connectionSecret(input: ConnectionInput, epgUrl?: string): { secret: SourceSecret; host: string } {
  if (input.type === 'm3u-url') {
    const url = input.url.trim();
    assertHttpUrl(url, 'playlist address');
    return { secret: { type: 'm3u-url', url, ...(epgUrl ? { epgUrl } : {}) }, host: displayHost(url) };
  }
  const server = normalizeServer(input.server.trim());
  assertHttpUrl(server, 'server address');
  if (!input.username.trim() || !input.password) throw inputError('Enter the username and password from your provider.', 'input-credentials');
  return { secret: { type: 'xtream', server, username: input.username.trim(), password: input.password, ...(epgUrl ? { epgUrl } : {}) }, host: displayHost(server) };
}

const inputError = (message: string, reason: SourceError['reason'], params?: Record<string, string>) =>
  new SourceError('invalid', message, undefined, { code: 'invalid-input', reason, ...(params ? { params } : {}) });

function transportOf(url?: string): SourceRecord['transport'] {
  if (!url) return undefined;
  return /^https:/i.test(url) ? 'https' : 'http';
}

/** Throws `invalid-input` unless `value` is an absolute http(s) URL. */
export function assertHttpUrl(value: string, what: string) {
  let u: URL;
  try { u = new URL(value); } catch { throw inputError(`The ${what} is not a valid web address.`, 'input-url', { field: what }); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw inputError(`The ${what} must start with http:// or https://.`, 'input-url-scheme', { field: what });
}

export const looksLikeM3U = (text: string) => /#EXTM3U|#EXTINF/i.test(text.slice(0, 65536));

/** The guide address named in an M3U header (url-tvg / x-tvg-url / tvg-url; the first one when several). */
export function headerGuideUrl(header: Record<string, string>): string | undefined {
  const v = header['url-tvg'] ?? header['x-tvg-url'] ?? header['tvg-url'];
  const first = v?.split(',')[0]?.trim();
  return first && /^https?:\/\//i.test(first) ? first : undefined;
}

/** English fallback text of an error (UI should translate with describeSourceError in ./errors). */
export function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
