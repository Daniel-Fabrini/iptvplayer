import { useSyncExternalStore } from 'react';
import type { LanguageVersion, MediaVersion } from '@nexus/core';
import { registerProfileSection } from './backup';
import { isIncognito, onIncognitoEnd } from './incognito';
import { createProfileStore, onProfileChange, useProfileStore } from './profileScope';

/**
 * The language version ("Dublado", "Legendado", "Dual áudio"…) the viewer chose per title on its details page, so the
 * title opens and plays in that version next time. Keyed by the title's identity (`MediaItem.versionKey`: kind,
 * normalised title, year or TMDB id), not by one entry, so it survives a catalogue refresh that renumbers entries:
 * the version is found again by its id, else by its language and claimed quality, else by its language.
 *
 * Per viewer profile (state/profileScope.ts): the main profile keeps `nexus.vod.versionChoice.v1`, other profiles
 * `nexus.vod.versionChoice.v1.p.<profileId>`. Backed up with the profile's data.
 *
 * Incognito (state/incognito.ts): a choice is never written to storage. It is kept in memory only, so the page and
 * Back from the player still show the version chosen, and is forgotten when incognito ends or the profile changes.
 */
export const VERSION_CHOICE_KEY = 'nexus.vod.versionChoice.v1';
/** Titles remembered at most (the oldest choices go first). */
export const MAX_VERSION_CHOICES = 2000;

export interface VersionChoice {
  /** Catalogue id of the version chosen. */
  id: string;
  lang: LanguageVersion;
  quality?: string;
  at: number;
}
export type VersionChoices = Readonly<Record<string, VersionChoice>>;

const LANGS: readonly LanguageVersion[] = ['dub', 'sub', 'dual', 'original', 'national', 'unknown'];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Normalises a stored record (damaged / hand-edited entries dropped; the newest MAX_VERSION_CHOICES kept). */
export function sanitizeVersionChoices(raw: unknown): Record<string, VersionChoice> {
  if (!isObj(raw)) return {};
  const list: [string, VersionChoice][] = [];
  for (const [key, v] of Object.entries(raw)) {
    if (!key || key.length > 512 || !isObj(v) || typeof v.id !== 'string' || !v.id || v.id.length > 512) continue;
    if (!LANGS.includes(v.lang as LanguageVersion)) continue;
    const quality = typeof v.quality === 'string' && /^[\w ]{1,8}$/.test(v.quality) ? v.quality : undefined;
    const at = typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : 0;
    list.push([key, { id: v.id, lang: v.lang as LanguageVersion, ...(quality ? { quality } : {}), at }]);
  }
  if (list.length > MAX_VERSION_CHOICES) list.sort((a, b) => b[1].at - a[1].at).splice(MAX_VERSION_CHOICES);
  return Object.fromEntries(list);
}

const store = createProfileStore<Record<string, VersionChoice>>({ key: VERSION_CHOICE_KEY, parse: sanitizeVersionChoices, empty: () => ({}) });

// Incognito: memory only, discarded when incognito ends or the profile changes.
let session: Record<string, VersionChoice> = {};
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const clearSession = () => { if (Object.keys(session).length) { session = {}; merged = null; emit(); } };
// Registered on first use: this module can be reached through import cycles before incognito.ts / profileScope.ts finish.
let hooked = false;
function hookOnce() {
  if (hooked) return;
  hooked = true;
  onIncognitoEnd(clearSession);
  onProfileChange(clearSession);
}

let merged: { saved: Record<string, VersionChoice>; session: Record<string, VersionChoice>; value: VersionChoices } | null = null;
function current(saved: Record<string, VersionChoice>): VersionChoices {
  if (!Object.keys(session).length) return saved;
  if (merged && merged.saved === saved && merged.session === session) return merged.value;
  merged = { saved, session, value: { ...saved, ...session } };
  return merged.value;
}

export const versionChoices = {
  /** Every remembered choice of the active profile (with this incognito session's, when on). */
  all: (): VersionChoices => current(store.get()),
  get: (key: string | undefined): VersionChoice | undefined => (key ? current(store.get())[key] : undefined),
  /** Remembers the version chosen for a title (memory only while incognito). */
  remember(key: string | undefined, v: Pick<MediaVersion, 'item' | 'lang' | 'quality'>, now = Date.now()): void {
    if (!key || key.length > 512 || !v.item.id) return;
    const choice: VersionChoice = { id: v.item.id, lang: v.lang, ...(v.quality ? { quality: v.quality } : {}), at: now };
    if (isIncognito()) {
      hookOnce();
      session = { ...session, [key]: choice };
      emit();
      return;
    }
    if (session[key]) { const { [key]: _gone, ...rest } = session; session = rest; emit(); }
    store.set(sanitizeVersionChoices({ ...store.get(), [key]: choice }));
  },
  clear() { store.set({}); clearSession(); },
  reload() { store.reload(); },
  subscribe(l: () => void) { const a = store.subscribe(l); listeners.add(l); return () => { a(); listeners.delete(l); }; },
};

const subscribeSession = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getSession = () => session;

/** The active profile's remembered choices; re-renders on a choice, a profile switch and the end of incognito. */
export function useVersionChoices(): VersionChoices {
  const saved = useProfileStore(store);
  useSyncExternalStore(subscribeSession, getSession, getSession);
  return current(saved);
}

/** Backup, per profile (this part: the main profile's; others in `profileData`). Merge keeps the newer choice per title. */
registerProfileSection({
  id: 'versionChoice', order: 46,
  export: (profileId) => ({ ...store.readFor(profileId) }),
  summarize: (d) => ({ counts: { versionChoices: Object.keys(sanitizeVersionChoices(d)).length } }),
  import: (profileId, d, ctx) => {
    const incoming = sanitizeVersionChoices(d);
    if (ctx.mode === 'replace') { store.writeFor(profileId, incoming); return; }
    const mine = store.readFor(profileId);
    const out = { ...mine };
    for (const [k, v] of Object.entries(incoming)) if (!out[k] || out[k]!.at < v.at) out[k] = v;
    store.writeFor(profileId, sanitizeVersionChoices(out));
  },
});
