import { LOCALE_KEY, localeStore, LOCALES, type Locale } from '../i18n';
import { library } from './library';
import { exportPlayerPrefs, importPlayerPrefs } from './playerPrefs';
import { matchdaySettings, sanitizeMatchdaySettings } from '../matchday/settings';
import { matchdayStore, sanitizeMatchdayData } from '../matchday/store';
import { timeZoneStore } from '../matchday/timezone';
import { getLockedChannels, listProfiles, parental, saveProfile, setChannelLocked, type ViewerProfile } from './parentalPin';

/**
 * Backup and restore to a local file (no account, no cloud).
 *
 * File format `nexus-backup` v1:
 *   { format: 'nexus-backup', version: 1, createdAt, app, parts: {...} }                      (no password)
 *   { format: 'nexus-backup', version: 1, createdAt, app, encrypted: {kdf, iterations, salt, iv, data} } (password)
 * Without a password, source credentials are never written (sources come back as "needs reconnection").
 * With a password, the whole payload is AES-GCM-256 encrypted with a PBKDF2-SHA-256 key (310 000 iterations).
 * The parental PIN (hash) and encryption keys are never exported.
 *
 * Every area contributes a `BackupPart`. Imports validate defensively: the file is untrusted input.
 */
export const BACKUP_FORMAT = 'nexus-backup';
export const BACKUP_VERSION = 1;
const KDF_ITERATIONS = 310_000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export interface ExportOptions { includeSecrets: boolean }
export interface ImportContext {
  mode: 'merge' | 'replace';
  /** Old source id → new source id, filled by the sources part (restored first). */
  idMap: Record<string, string>;
  /** True when the device has a parental PIN and the user entered it to restore (protected settings). */
  parentalAuthorised: boolean;
}
export interface PartSummary { /** Message-free counts the UI turns into text. */ counts: Record<string, number>; warnings?: string[] }

export interface BackupPart {
  id: string;
  /** Lower runs first on import (sources before the per-source preferences that need idMap). */
  order: number;
  export(opts: ExportOptions): unknown | Promise<unknown>;
  summarize(data: unknown): PartSummary;
  import(data: unknown, ctx: ImportContext): void | Promise<void>;
}

const parts = new Map<string, BackupPart>();
export function registerBackupPart(p: BackupPart): void { parts.set(p.id, p); }
export const backupParts = (): BackupPart[] => [...parts.values()].sort((a, b) => a.order - b.order);

export class BackupError extends Error {
  constructor(readonly code: 'invalid' | 'too-new' | 'password-required' | 'wrong-password' | 'too-large' | 'not-authorised', message: string) {
    super(message); this.name = 'BackupError';
  }
}

interface EncryptedPayload { kdf: 'PBKDF2-SHA256'; iterations: number; salt: string; iv: string; data: string }
export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  app: string;
  parts?: Record<string, unknown>;
  encrypted?: EncryptedPayload;
}

// ---- base64 (chunked) ----
function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const unb64 = (v: string) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt).buffer, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function createBackup(opts: { password?: string; app?: string } = {}): Promise<BackupFile> {
  const includeSecrets = !!opts.password;
  const out: Record<string, unknown> = {};
  for (const p of backupParts()) out[p.id] = await p.export({ includeSecrets });
  const base = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: new Date().toISOString(), app: opts.app ?? 'NEXUS' } as const;
  if (!opts.password) return { ...base, parts: out };
  if (opts.password.length < 8) throw new BackupError('invalid', 'Use a password with at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(opts.password, salt, KDF_ITERATIONS);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(out))));
  return { ...base, encrypted: { kdf: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) } };
}

/** Parses and validates a file's text. Does not decrypt. */
export function parseBackup(text: string): BackupFile {
  if (text.length > MAX_FILE_BYTES) throw new BackupError('too-large', 'This file is too large to be a NEXUS backup.');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new BackupError('invalid', 'This file is not a NEXUS backup (it is not valid JSON).'); }
  const f = raw as Partial<BackupFile>;
  if (!f || typeof f !== 'object' || f.format !== BACKUP_FORMAT || typeof f.version !== 'number') throw new BackupError('invalid', 'This file is not a NEXUS backup.');
  if (f.version > BACKUP_VERSION) throw new BackupError('too-new', 'This backup was made by a newer version of NEXUS. Update the app to restore it.');
  if (f.version < 1 || !Number.isInteger(f.version)) throw new BackupError('invalid', 'This backup has an unknown version.');
  const hasParts = f.parts && typeof f.parts === 'object' && !Array.isArray(f.parts);
  const e = f.encrypted;
  const hasEnc = e && typeof e === 'object' && e.kdf === 'PBKDF2-SHA256' && typeof e.salt === 'string' && typeof e.iv === 'string' && typeof e.data === 'string'
    && Number.isInteger(e.iterations) && e.iterations >= 100_000 && e.iterations <= 5_000_000;
  if (!hasParts && !hasEnc) throw new BackupError('invalid', 'This backup is damaged (no content).');
  return migrate(f as BackupFile);
}

/** Older formats are upgraded here as new versions appear (v1 is the first). */
function migrate(f: BackupFile): BackupFile { return f; }

export async function openBackup(file: BackupFile, password?: string): Promise<Record<string, unknown>> {
  if (file.parts) return file.parts;
  const e = file.encrypted!;
  if (!password) throw new BackupError('password-required', 'This backup is protected with a password.');
  try {
    const key = await deriveKey(password, unb64(e.salt), e.iterations);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(e.iv) }, key, unb64(e.data));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(plain));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
    return parsed as Record<string, unknown>;
  } catch {
    throw new BackupError('wrong-password', 'Wrong password, or the backup is damaged.');
  }
}

export interface RestorePreview { part: string; summary: PartSummary }
export function previewBackup(content: Record<string, unknown>): RestorePreview[] {
  return backupParts().filter((p) => p.id in content).map((p) => {
    try { return { part: p.id, summary: p.summarize(content[p.id]) }; } catch { return { part: p.id, summary: { counts: {}, warnings: ['invalid'] } }; }
  });
}

export interface RestoreResult { restored: string[]; failed: { part: string; error: string }[]; idMap: Record<string, string> }
/** Restores the selected parts in dependency order. A failing part doesn't stop the others. */
export async function restoreBackup(content: Record<string, unknown>, opts: { mode: 'merge' | 'replace'; parts?: string[]; parentalAuthorised: boolean }): Promise<RestoreResult> {
  const ctx: ImportContext = { mode: opts.mode, idMap: {}, parentalAuthorised: opts.parentalAuthorised };
  const result: RestoreResult = { restored: [], failed: [], idMap: ctx.idMap };
  for (const p of backupParts()) {
    if (!(p.id in content) || (opts.parts && !opts.parts.includes(p.id))) continue;
    try { await p.import(content[p.id], ctx); result.restored.push(p.id); } catch (e) { result.failed.push({ part: p.id, error: e instanceof Error ? e.message : String(e) }); }
  }
  return result;
}

export function backupFileName(now = new Date()): string {
  const d = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return `nexus-backup-${d}.json`;
}

// ---- Built-in parts ----
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strList = (v: unknown, max = 100_000): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 2048).slice(0, max) : []);

registerBackupPart({
  id: 'language', order: 10,
  // 'device': the language follows the device (no explicit choice). Older versions ignore it.
  export: () => (localeStore.followsDevice() ? 'device' : localeStore.get()),
  summarize: (d) => ({ counts: { language: d === 'device' || (LOCALES as readonly unknown[]).includes(d) ? 1 : 0 } }),
  import: (d) => {
    if (d === 'device') localeStore.useDevice();
    else if ((LOCALES as readonly unknown[]).includes(d)) localeStore.set(d as Locale);
  },
});

const LIBRARY_KEY = 'nexus.library.v1';
registerBackupPart({
  id: 'library', order: 50,
  export: () => library.get(),
  summarize: (d) => {
    const l = isObj(d) ? d : {};
    return { counts: { favoriteChannels: strList(l.favoriteChannels).length, favoriteMedia: strList(l.favoriteMedia).length, progress: isObj(l.progress) ? Object.keys(l.progress).length : 0 } };
  },
  import: (d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    const cur = library.get() as unknown as Record<string, unknown>;
    const next: Record<string, unknown> = { ...cur };
    for (const [k, v] of Object.entries(d)) {
      if (!(k in cur)) continue; // only fields this version knows
      if (Array.isArray(v)) {
        const incoming = strList(v);
        next[k] = ctx.mode === 'replace' ? incoming : [...new Set([...strList(cur[k]), ...incoming])];
      } else if (isObj(v)) {
        // Progress/watched maps: entries must be plain objects with finite numbers.
        const clean: Record<string, unknown> = {};
        for (const [id, e] of Object.entries(v)) {
          if (id.length < 2048 && isObj(e) && Object.values(e).every((x) => typeof x === 'number' && Number.isFinite(x))) clean[id] = e;
        }
        next[k] = ctx.mode === 'replace' ? clean : { ...(isObj(cur[k]) ? cur[k] : {}), ...clean };
      }
    }
    try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(next)); } catch { throw new Error('storage'); }
    library.reload();
  },
});

/** Live TV view preferences (filters, country, language). Plain JSON in localStorage. */
const VIEW_KEYS = /^nexus\.live\.(filter|country|source|language)\.v\d+$/;
registerBackupPart({
  id: 'view', order: 60,
  export: () => {
    const out: Record<string, string> = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (VIEW_KEYS.test(k)) out[k] = localStorage.getItem(k)!; } } catch { /* none */ }
    return out;
  },
  summarize: (d) => ({ counts: { view: isObj(d) ? Object.keys(d).filter((k) => VIEW_KEYS.test(k)).length : 0 } }),
  import: (d) => {
    if (!isObj(d)) throw new Error('invalid');
    for (const [k, v] of Object.entries(d)) {
      if (!VIEW_KEYS.test(k) || typeof v !== 'string' || v.length > 4096) continue;
      try { JSON.parse(v); localStorage.setItem(k, v); } catch { /* skip invalid */ }
    }
  },
});

/**
 * Parental: channel locks and viewer profiles (never the PIN). Restoring them is a protected action:
 * the UI requires the device PIN when one exists. Child profiles are only restored on a device that
 * has a PIN (otherwise the child could leave them).
 */
registerBackupPart({
  id: 'parental', order: 70,
  export: () => ({ locked: getLockedChannels(), profiles: listProfiles() }),
  summarize: (d) => {
    const p = isObj(d) ? d : {};
    return { counts: { locked: strList(p.locked).length, profiles: Array.isArray(p.profiles) ? p.profiles.length : 0 } };
  },
  import: (d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    const par = parental();
    if (par.pin === 'set' && !ctx.parentalAuthorised) throw new Error('not-authorised');
    // Locks only ever add protection (merge); replace also clears locks not in the backup.
    // Channel keys start with their source id; follow sources restored under a new id.
    const remap = (k: string) => { const i = k.indexOf(':'); const to = i > 0 ? ctx.idMap[k.slice(0, i)] : undefined; return to ? `${to}${k.slice(i)}` : k; };
    const incoming = strList(d.locked).map(remap);
    if (ctx.mode === 'replace') for (const k of getLockedChannels()) if (!incoming.includes(k)) setChannelLocked(k, false);
    for (const k of incoming) setChannelLocked(k, true);
    if (!Array.isArray(d.profiles)) return;
    const existing = new Set(listProfiles().map((p) => p.id));
    for (const raw of d.profiles as unknown[]) {
      if (!isObj(raw) || typeof raw.id !== 'string' || raw.id === 'main' || existing.has(raw.id)) continue;
      if (raw.kind !== 'child' || parental().pin !== 'set') continue; // child profiles need a PIN on this device
      const p: Omit<ViewerProfile, 'id'> & { id: string } = {
        id: raw.id.slice(0, 64), name: typeof raw.name === 'string' ? raw.name : '', kind: 'child',
        blockedGroups: strList(raw.blockedGroups, 5000), blockedCategories: strList(raw.blockedCategories, 50) as ViewerProfile['blockedCategories'], blockedChannels: strList(raw.blockedChannels).map(remap),
      };
      saveProfile(p);
    }
  },
});

registerBackupPart({
  id: 'player', order: 40,
  export: () => exportPlayerPrefs(),
  summarize: (d) => ({ counts: { player: isObj(d) ? 1 : 0 } }),
  // Validated and clamped by the player store; consent to hand streams to other apps is never restored.
  import: (d) => importPlayerPrefs(d),
});

/**
 * Matchday: settings (never the football-data.org key, which only the Android Keystore holds), the app
 * time zone, followed matches, favourite teams/competitions and manual channel links.
 */
registerBackupPart({
  id: 'matchday', order: 65,
  export: () => ({ settings: { ...matchdaySettings.get() }, timeZone: timeZoneStore.stored() ?? null, data: matchdayStore.get() }),
  summarize: (d) => {
    const data = sanitizeMatchdayData(isObj(d) ? d.data : undefined);
    return { counts: { follows: Object.keys(data.follows).length, favourites: Object.keys(data.teams).length + Object.keys(data.competitions).length, links: Object.keys(data.links).length } };
  },
  import: (d, ctx) => {
    if (!isObj(d)) throw new Error('invalid');
    if (isObj(d.settings)) matchdaySettings.update(sanitizeMatchdaySettings(d.settings));
    if (d.timeZone === null || typeof d.timeZone === 'string') timeZoneStore.set(d.timeZone);
    const incoming = sanitizeMatchdayData(d.data);
    if (ctx.mode === 'replace') { matchdayStore.replace(incoming); return; }
    const cur = matchdayStore.get();
    const links: Record<string, string[]> = { ...cur.links };
    for (const [k, v] of Object.entries(incoming.links)) links[k] = [...new Set([...(links[k] ?? []), ...v])];
    matchdayStore.replace({
      follows: { ...incoming.follows, ...cur.follows },
      teams: { ...cur.teams, ...incoming.teams },
      competitions: { ...cur.competitions, ...incoming.competitions },
      links,
    });
  },
});

export const _testing = { LOCALE_KEY };
