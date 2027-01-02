import { collapseLanguageVersions, collapseLanguageVersionsSteps, defaultVersion, detectLanguageVersion, type LanguageVersion, type MediaDetails, type MediaItem, type MediaVersion } from '@nexus/core';
import type { MessageKey } from '../i18n';
import { runInSlices, type SliceOptions } from '../data/idle';
import { perList, type PerList } from '../data/memo';
import { filterSteps, pacer, runSteps } from '../data/steps';
import { library, type LibraryState, type ProgressEntry } from '../state/library';
import type { MediaList } from '../state/mediaLists';
import { isAdultMediaCached } from '../state/mediaFilter';
import type { VersionChoice, VersionChoices } from '../state/versionChoice';

/**
 * Titles and their language versions in the catalogue screens (Movies, Series, Home, Search). The provider's entries
 * ("Filme (Dublado)", "Filme (Legendado)"…) are gathered into one title by @nexus/core `collapseLanguageVersions`
 * (rules there); these helpers make the viewer's own data follow the title, not one of its entries:
 *
 * - Library data stays keyed by the provider's own ids (what the player records, `/player/movie/:id`), so nothing is
 *   migrated and nothing is lost if the provider stops listing a version. A title is a favourite / in a list / watched
 *   when any of its versions is; its resume point is the most recent one of its versions; marking a film watched or
 *   unwatched marks every version; removing a favourite removes every version's mark.
 * - The version a title opens and plays in (`activeVersion`): the viewer's remembered choice (state/versionChoice.ts),
 *   else the version they were watching (most recent resume point / watched mark of its own), else the default for
 *   the app language (Dublado for Portuguese, else dual audio, else subtitled; core `defaultVersion`).
 * - Grouping runs after the parental filters, and adult entries are never grouped with other ones: a version the
 *   profile may not see can never reach a title's version picker.
 */

type Lib = Pick<LibraryState, 'progress' | 'watched'>;

/** The provider ids behind a title (its versions, or itself). */
export const titleIds = (m: MediaItem): string[] => (m.versions?.length ? m.versions.map((v) => v.item.id) : [m.id]);
/** True when the title has more than one version to choose from. */
export const hasVersions = (m: MediaItem): boolean => (m.versions?.length ?? 0) > 1;

const titleCache = new WeakMap<readonly MediaItem[], MediaItem[]>();
const partition = (m: MediaItem) => (isAdultMediaCached(m) ? 'adult' : '');
/**
 * The catalogue as titles: each title's language versions gathered into one item (core `collapseLanguageVersions`),
 * adult entries kept apart. Memoised per list: screens pass the profile's catalogue itself (`useMedia`, one array per
 * snapshot and profile) and filter the titles afterwards (`visibleTitles`), so the catalogue is gathered once, not on
 * every visit of Home, Movies, Series or Search; at start-up it is gathered ahead, in slices (`prepareTitles`).
 */
export function titlesOf(items: readonly MediaItem[]): MediaItem[] {
  let out = titleCache.get(items);
  if (!out) {
    out = collapseLanguageVersions(items, { partition });
    titleCache.set(items, out);
  }
  return out;
}

/**
 * Gathers the catalogue's titles ahead, in small slices (data/idle), so the first screen to ask (`titlesOf`) finds
 * them ready instead of gathering tens of thousands of titles in one long task: the splash does it while the
 * catalogue loads. The same titles (`collapseLanguageVersionsSteps`). Resolves once they are ready.
 */
export async function prepareTitles(items: readonly MediaItem[], opts: SliceOptions = {}): Promise<void> {
  if (titleCache.has(items)) return;
  const steps = collapseLanguageVersionsSteps(items, { partition }, 200);
  await runInSlices(() => {
    if (titleCache.has(items)) return true; // a screen asked first and gathered them itself
    const r = steps.next();
    if (r.done) titleCache.set(items, r.value);
    return !!r.done;
  }, opts);
}

const views = new WeakMap<readonly MediaItem[], Map<string, MediaItem[]>>();
/**
 * The titles a screen lists: the catalogue as titles (`titlesOf`), then the screen's filters: one kind, adult titles
 * only once the PIN unlocked them, and the fictional demo left out once the viewer has a source of their own
 * (`hideDemo`; vodModel `isDemoMedia`: demo entries have no source). The same titles as gathering the filtered
 * entries, since a title's versions are all adult or all not (`titlesOf` keeps them apart), of one kind and from one
 * source. One array per catalogue and filter, shared by every screen and visit.
 */
export function visibleTitles(items: readonly MediaItem[], opts: VisibleOptions): MediaItem[] {
  return runSteps(visibleTitlesSteps(items, opts, 0));
}
interface VisibleOptions { kind?: MediaItem['kind']; adultUnlocked: boolean; hideDemo?: boolean }

/** `visibleTitles`, pausing every `slice` titles (data/steps): computed ahead of a screen's first visit. */
export function* visibleTitlesSteps(items: readonly MediaItem[], opts: VisibleOptions, slice: number): Generator<void, MediaItem[], void> {
  let titles = titleCache.get(items);
  if (!titles && !slice) titles = titlesOf(items);
  if (!titles) {
    const gathered = yield* collapseLanguageVersionsSteps(items, { partition }, slice);
    if (!titleCache.has(items)) titleCache.set(items, gathered);
    titles = titleCache.get(items)!;
  }
  const key = `${opts.kind ?? ''}|${opts.adultUnlocked ? 1 : 0}|${opts.hideDemo ? 1 : 0}`;
  let byFilter = views.get(titles);
  if (!byFilter) views.set(titles, (byFilter = new Map()));
  const kept = byFilter.get(key);
  if (kept) return kept;
  const out = yield* filterSteps(titles, (m) => (!opts.kind || m.kind === opts.kind) && (opts.adultUnlocked || !isAdultMediaCached(m)) && (!opts.hideDemo || !!m.sourceId), slice);
  if (!byFilter.has(key)) byFilter.set(key, out);
  return byFilter.get(key)!;
}

/**
 * Every provider id of the titles → its title, so a link, a favourite or a list entry of any version finds it.
 * Memoised per list (read-only).
 */
export const titleIndex: PerList<readonly MediaItem[], ReadonlyMap<string, MediaItem>> = perList((titles: readonly MediaItem[]) => runSteps(titleIndexSteps(titles, 0)));

/** `titleIndex`, pausing every `slice` titles (data/steps). */
export function* titleIndexSteps(titles: readonly MediaItem[], slice: number): Generator<void, ReadonlyMap<string, MediaItem>, void> {
  const pause = pacer(slice);
  const byId = new Map<string, MediaItem>();
  for (const m of titles) {
    if (pause.tick()) yield;
    byId.set(m.id, m);
    if (m.versions) for (const v of m.versions) if (!byId.has(v.item.id)) byId.set(v.item.id, m);
  }
  return byId;
}

/** When the viewer last watched this version: its resume point or watched mark (an episode's, for a series). 0: never. */
export function versionActivity(item: MediaItem, lib: Lib): number {
  const at = (id: string) => Math.max(lib.progress[id]?.updatedAt ?? 0, lib.watched[id]?.at ?? 0);
  if (item.kind === 'movie') return at(item.id);
  let best = 0;
  for (const e of item.episodes ?? []) { const t = at(e.id); if (t > best) best = t; }
  return best;
}

/** The version a remembered choice names: the same entry, else the same language and quality, else the same language. */
export function chosenVersion(versions: readonly MediaVersion[], choice: VersionChoice | undefined): MediaVersion | undefined {
  if (!choice) return undefined;
  return versions.find((v) => v.item.id === choice.id)
    ?? versions.find((v) => v.lang === choice.lang && (v.quality ?? '') === (choice.quality ?? ''))
    ?? versions.find((v) => v.lang === choice.lang);
}

/**
 * The version a title opens and plays in: the remembered choice, else the version with the viewer's most recent
 * activity, else the default for `locale`. Undefined for a title without versions.
 */
export function activeVersion(m: MediaItem, opts: { choices?: VersionChoices; lib: Lib; locale: string }): MediaVersion | undefined {
  const versions = m.versions;
  if (!versions?.length) return undefined;
  const chosen = chosenVersion(versions, m.versionKey ? opts.choices?.[m.versionKey] : undefined);
  if (chosen) return chosen;
  let watched: MediaVersion | undefined;
  let at = 0;
  for (const v of versions) { const t = versionActivity(v.item, opts.lib); if (t > at) { at = t; watched = v; } }
  return watched ?? defaultVersion(versions, opts.locale) ?? versions[0];
}

/** The entry a title plays: its active version's, or the title itself. */
export const activeItem = (m: MediaItem, opts: { choices?: VersionChoices; lib: Lib; locale: string }): MediaItem => activeVersion(m, opts)?.item ?? m;

/** A film's resume point: the most recent of its versions' (with the version it belongs to). */
export function titleProgress(m: MediaItem, lib: Pick<LibraryState, 'progress'>): { id: string; progress: ProgressEntry } | undefined {
  let best: { id: string; progress: ProgressEntry } | undefined;
  for (const id of titleIds(m)) {
    const p = lib.progress[id];
    if (p && (!best || p.updatedAt > best.progress.updatedAt)) best = { id, progress: p };
  }
  return best;
}

/** A film is watched when any of its versions is. */
export const titleWatched = (m: MediaItem, lib: Pick<LibraryState, 'watched'>): boolean => titleIds(m).some((id) => !!lib.watched[id]);

/** A title is a favourite when any of its versions is. */
export const isFavouriteTitle = (m: MediaItem, favourites: readonly string[]): boolean => titleIds(m).some((id) => favourites.includes(id));

/** Favourite on: the title's own id; off: every version's mark goes (a favourite set on another version included). */
export function toggleFavouriteTitle(m: MediaItem): void {
  const favs = library.get().favoriteMedia;
  const marked = titleIds(m).filter((id) => favs.includes(id));
  if (!marked.length) { library.toggleFavoriteMedia(m.id); return; }
  for (const id of marked) library.toggleFavoriteMedia(id);
}

/** Marks a film watched / unwatched: every version (the title is one film). */
export const markTitleWatched = (m: MediaItem, watched: boolean): void => library.markWatched(titleIds(m), watched);

/** True when one of the viewer's lists holds the title (any of its versions). */
export const inAnyList = (m: MediaItem, lists: readonly MediaList[]): boolean => {
  const ids = titleIds(m);
  return lists.some((l) => ids.some((id) => l.items.includes(id)));
};

/**
 * Watched marks per title for rankings ("finished titles last"): the library's own marks, plus the title's id when one
 * of its other versions is watched. Read-only (never stored); the same object when no title needs it.
 */
export function titleWatchedMap(watched: LibraryState['watched'], titles: readonly MediaItem[]): LibraryState['watched'] {
  let out: LibraryState['watched'] | undefined;
  for (const m of titles) {
    if (!m.versions || watched[m.id]) continue;
    const hit = m.versions.find((v) => watched[v.item.id]);
    if (hit) (out ??= { ...watched })[m.id] = watched[hit.item.id]!;
  }
  return out ?? watched;
}

const LABEL: Record<LanguageVersion, MessageKey> = {
  dub: 'movies.versionDub', sub: 'movies.versionSub', dual: 'movies.versionDual', original: 'movies.versionOriginal',
  national: 'movies.versionNational', unknown: 'movies.versionOther',
};
export const versionLabelKey = (lang: LanguageVersion): MessageKey => LABEL[lang];

/**
 * The player's title for one provider entry: a language version ("Filme (Dublado)", "Filme - LEG", or a title in a
 * "Filmes Legendados" category) shows the clean title, and its version label goes under it ("Dublado", "Legendado ·
 * 4K"…, the details pages' labels). An entry that names no version keeps the provider's title as it is.
 */
export function playerTitle(m: Pick<MediaItem, 'title' | 'genres'>, t: (key: MessageKey) => string): { title: string; version?: string } {
  const info = detectLanguageVersion(m);
  if (info.lang === 'unknown') return { title: m.title };
  return { title: info.base || m.title, version: [t(LABEL[info.lang]), info.quality].filter(Boolean).join(' · ') };
}

/**
 * Readable names of a title's versions, in their order: "Dublado", "Legendado", "Dual áudio"…; a claimed quality is
 * added when the provider wrote one ("Dublado · 4K"); two versions that would read the same are numbered.
 */
export function versionLabels(versions: readonly MediaVersion[], t: (key: MessageKey, vars?: Record<string, string | number>) => string): string[] {
  const names = versions.map((v) => [t(LABEL[v.lang]), v.quality].filter(Boolean).join(' · '));
  const total = new Map<string, number>();
  for (const n of names) total.set(n, (total.get(n) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((n) => {
    if ((total.get(n) ?? 0) < 2) return n;
    const k = (seen.get(n) ?? 0) + 1;
    seen.set(n, k);
    return k === 1 ? n : t('movies.versionNumbered', { name: n, n: k });
  });
}

/**
 * The provider details a title's page shows for the version chosen: what describes the title (synopsis, cast,
 * director, artwork, certificate…) from the best-populated version, completed by the chosen one; what belongs to the
 * file itself from the chosen version (its video quality and duration; its own trailer when it has one, else the
 * title's). The two are the same for a title without versions.
 */
export function versionDetails(own: MediaDetails, title: MediaDetails): MediaDetails {
  if (own === title) return own;
  const out: MediaDetails = { ...own, ...title };
  const trailer = own.trailer ?? title.trailer;
  const durationSec = own.durationSec ?? title.durationSec;
  if (trailer) out.trailer = trailer; else delete out.trailer;
  if (own.quality) out.quality = own.quality; else delete out.quality;
  if (durationSec) out.durationSec = durationSec; else delete out.durationSec;
  return out;
}
