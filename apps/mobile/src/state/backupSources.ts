import type { SourceManager } from '../sources/SourceManager';
import { registerBackupPart } from './backup';
import { exportPrefs, importPrefs } from './channelPrefs';
import { REFRESH_SETTINGS_KEY, refreshSettings } from './refresh';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Backup parts that need the app's SourceManager instance (registered by DataProvider):
 * - `sources` (20): source list; connection details (addresses, usernames, passwords) only in
 *   password-protected backups. Restored first and fills `idMap` (old source id → new id).
 * - `channelPrefs` (30): hidden/reordered/renumbered channels and groups, guide mappings —
 *   remapped through `idMap`, so they only apply to sources restored from the same backup.
 * - `refresh` (35): automatic update interval.
 */
export function registerSourceBackupParts(manager: SourceManager): void {
  registerBackupPart({
    id: 'sources', order: 20,
    export: ({ includeSecrets }) => manager.exportForBackup({ includeSecrets }),
    summarize: (d) => {
      const list = Array.isArray(d) ? d.filter(isObj) : [];
      const withoutSecrets = list.filter((s) => !isObj(s.secret)).length;
      return { counts: { sources: list.length }, ...(withoutSecrets ? { warnings: ['no-secrets'] } : {}) };
    },
    import: async (d, ctx) => {
      const r = await manager.importFromBackup(d, ctx.mode);
      Object.assign(ctx.idMap, r.idMap);
    },
  });
  registerBackupPart({
    id: 'channelPrefs', order: 30,
    export: () => exportPrefs(),
    summarize: (d) => {
      const sources = isObj(d) && isObj(d.channelPrefs) && isObj(d.channelPrefs.sources) ? Object.keys(d.channelPrefs.sources).length : 0;
      return { counts: { sources } };
    },
    import: (d, ctx) => importPrefs(d, ctx.idMap),
  });
  registerBackupPart({
    id: 'refresh', order: 35,
    export: () => refreshSettings.get(),
    summarize: (d) => ({ counts: { refresh: isObj(d) ? 1 : 0 } }),
    import: (d) => {
      if (!isObj(d)) throw new Error('invalid');
      // Validated by readSettings() on reload: unknown intervals fall back to the default.
      try { localStorage.setItem(REFRESH_SETTINGS_KEY, JSON.stringify({ interval: d.interval, guideInterval: d.guideInterval, onStart: d.onStart })); } catch { throw new Error('storage'); }
      refreshSettings.reload();
    },
  });
}
