/**
 * Public photos for the cast and director of a title, without any API key.
 *
 * Order of sources: (1) the provider (Xtream has no per-person images today, so names only), (2) TVmaze
 * for series — the show must match by normalised title and, when both are known, by year — and
 * (3) Wikidata for the remaining names — a human (P31 = Q5) whose label/alias equals the name and whose
 * occupation (P106) is in film/TV work; its P18 image becomes a Wikimedia Commons thumbnail. Nothing found
 * means no photo (the UI draws initials): people and images are never guessed.
 *
 * Only actor names and the title/year are sent; results (also "not found") are cached by the caller.
 */

export type CastPerson = { name: string; role: 'cast' | 'director'; character?: string; image?: string };

/** Most names shown in the row. */
export const MAX_CAST = 15;

/** Splits a provider credit list ("A, B; C / D") keeping each name's text as given. */
export function parseNames(raw: string | undefined, limit = MAX_CAST): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/\s*[,;|/·\n]\s*|\s+&\s+/)) {
    const name = part.trim().replace(/\.+$/, '').trim();
    if (!name || name.length > 80 || !/\p{L}/u.test(name)) continue;
    const key = normName(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= limit) break;
  }
  return out;
}

/** Lower-case, no accents, no punctuation, single spaces. */
export function normName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Title normalisation for show matching: also drops a trailing "(2019)" and leading articles noise. */
export function normTitle(s: string): string {
  return normName(s.replace(/\(\s*\d{4}\s*\)\s*$/, '').replace(/\[[^\]]*\]/g, ''));
}

/** Initials for the avatar fallback ("Ana Maria Braga" → "AB"). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (!words.length) return '?';
  const first = [...(words[0] ?? '')][0] ?? '';
  const last = words.length > 1 ? [...(words[words.length - 1] ?? '')][0] ?? '' : '';
  return (first + last).toUpperCase();
}

export type JsonFetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<unknown>;

export const TVMAZE = 'https://api.tvmaze.com';
export const WIKIDATA = 'https://www.wikidata.org/w/api.php';
export const API_USER_AGENT = 'NEXUS-IPTV/1.0 (cast photos)';

type TvCast = { name: string; image?: string; character?: string }[];

/** Cast of the TVmaze show that matches title (+ year); undefined when no show matches exactly. */
export async function tvmazeCast(get: JsonFetch, title: string, year?: number): Promise<TvCast | undefined> {
  const want = normTitle(title);
  if (!want) return undefined;
  const found = await get(`${TVMAZE}/search/shows?q=${encodeURIComponent(title.replace(/\(\s*\d{4}\s*\)\s*$/, '').trim())}`);
  if (!Array.isArray(found)) return undefined;
  const show = found.map((r) => (r as { show?: { id?: number; name?: string; premiered?: string | null } }).show).find((s) => {
    if (!s || typeof s.id !== 'number' || typeof s.name !== 'string' || normTitle(s.name) !== want) return false;
    const y = s.premiered ? Number(s.premiered.slice(0, 4)) : 0;
    return !year || !y || y === year;
  });
  if (!show) return undefined;
  const cast = await get(`${TVMAZE}/shows/${show.id}/cast`);
  if (!Array.isArray(cast)) return [];
  return cast.flatMap((c) => {
    const e = c as { person?: { name?: string; image?: { medium?: string } | null }; character?: { name?: string } };
    if (!e.person?.name) return [];
    const image = e.person.image?.medium?.replace(/^http:/, 'https:');
    return [{ name: e.person.name, image: image || undefined, character: e.character?.name || undefined }];
  });
}

/** Occupations accepted for a match: actors, voice actors, directors, film/TV people. */
const OCCUPATIONS = new Set(['Q33999', 'Q10800557', 'Q10798782', 'Q2405480', 'Q2526255', 'Q3455803', 'Q2059704', 'Q28389', 'Q3282637', 'Q947873', 'Q245068', 'Q177220', 'Q753110', 'Q578109', 'Q1053574', 'Q4610556']);

type Claim = { mainsnak?: { datavalue?: { value?: unknown } } };
const claimIds = (claims: Claim[] | undefined) => (claims ?? []).map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id).filter(Boolean) as string[];

export function commonsThumb(file: string, width = 200): string {
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${width}`;
}

/** Commons thumbnail for a person on Wikidata, or undefined (no confident match / no image). */
export async function wikidataPhoto(get: JsonFetch, name: string, lang = 'pt'): Promise<string | undefined> {
  const want = normName(name);
  const headers = { 'Api-User-Agent': API_USER_AGENT };
  const ids: string[] = [];
  for (const l of lang === 'en' ? ['en'] : [lang, 'en']) {
    const res = await get(`${WIKIDATA}?action=wbsearchentities&format=json&origin=*&type=item&limit=7&language=${l}&uselang=${l}&search=${encodeURIComponent(name)}`, { headers }) as { search?: { id?: string; label?: string; match?: { text?: string } }[] };
    for (const r of res?.search ?? []) {
      if (r.id && !ids.includes(r.id) && (normName(r.match?.text ?? '') === want || normName(r.label ?? '') === want)) ids.push(r.id);
    }
    if (ids.length) break;
  }
  if (!ids.length) return undefined;
  const ent = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=claims&ids=${ids.slice(0, 7).join('|')}`, { headers }) as { entities?: Record<string, { claims?: Record<string, Claim[]> }> };
  for (const id of ids) {
    const c = ent?.entities?.[id]?.claims;
    if (!c || !claimIds(c.P31).includes('Q5') || !claimIds(c.P106).some((o) => OCCUPATIONS.has(o))) continue;
    const file = c.P18?.[0]?.mainsnak?.datavalue?.value;
    return typeof file === 'string' && file ? commonsThumb(file) : undefined;
  }
  return undefined;
}

/** Runs at most `n` tasks at a time. */
export function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return <T>(task: () => Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
    const run = () => { active++; task().then(resolve, reject).finally(() => { active--; queue.shift()?.(); }); };
    if (active < n) run(); else queue.push(run);
  });
}

export type PhotoCache = {
  get: (key: string) => Promise<{ v?: string; c?: string; t: number } | undefined>;
  set: (key: string, value: { v?: string; c?: string; t: number }) => Promise<void>;
};

export const PHOTO_TTL = 30 * 24 * 3600_000;
/** "Not found" is retried sooner (Wikidata gets new photos). */
export const MISS_TTL = 7 * 24 * 3600_000;

export type ResolveOptions = {
  title: string; year?: number; series: boolean; lang?: string;
  get: JsonFetch; cache: PhotoCache; now?: number; limit?: <T>(t: () => Promise<T>) => Promise<T>;
};

/**
 * Photos (and TVmaze character names) for the given people. Each person is resolved independently: a
 * failing request leaves that person without a photo. Never throws.
 */
export async function resolveCastPhotos(people: CastPerson[], o: ResolveOptions): Promise<CastPerson[]> {
  const now = o.now ?? Date.now();
  const limit = o.limit ?? limiter(3);
  const fresh = (e: { v?: string; t: number } | undefined) => !!e && now - e.t < (e.v ? PHOTO_TTL : MISS_TTL);
  const out = people.map((p) => ({ ...p }));
  const done = new Set<number>();
  out.forEach((p, i) => { if (p.image) done.add(i); });

  if (o.series) {
    const key = `tvm:${normTitle(o.title)}|${o.year ?? ''}`;
    let entries: TvCast | undefined;
    const cached = await o.cache.get(key).catch(() => undefined);
    if (cached && fresh(cached)) entries = cached.v ? JSON.parse(cached.v) as TvCast : undefined;
    else {
      try {
        entries = await limit(() => tvmazeCast(o.get, o.title, o.year));
        await o.cache.set(key, { v: entries ? JSON.stringify(entries) : undefined, t: now }).catch(() => undefined);
      } catch { entries = undefined; }
    }
    if (entries) {
      const by = new Map(entries.map((e) => [normName(e.name), e]));
      out.forEach((p, i) => {
        const m = p.role === 'cast' ? by.get(normName(p.name)) : undefined;
        if (!m) return;
        if (m.character && !p.character) p.character = m.character;
        if (m.image) { p.image = m.image; done.add(i); }
      });
    }
  }

  await Promise.all(out.map(async (p, i) => {
    if (done.has(i)) return;
    const key = `wd:${normName(p.name)}`;
    const cached = await o.cache.get(key).catch(() => undefined);
    if (cached && fresh(cached)) { if (cached.v) p.image = cached.v; return; }
    try {
      const url = await limit(() => wikidataPhoto(o.get, p.name, o.lang));
      if (url) p.image = url;
      await o.cache.set(key, { v: url, t: now }).catch(() => undefined);
    } catch { /* offline: no photo, nothing cached so it is retried next time */ }
  }));
  return out;
}

/** The people of a title, in order: director(s) first, then the cast (limited to MAX_CAST in all). */
export function creditPeople(director: string | undefined, cast: string | undefined): CastPerson[] {
  const d = parseNames(director, 3).map((name) => ({ name, role: 'director' as const }));
  const c = parseNames(cast, MAX_CAST).map((name) => ({ name, role: 'cast' as const }));
  return [...d, ...c].slice(0, MAX_CAST);
}
