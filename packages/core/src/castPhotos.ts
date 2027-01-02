/**
 * Public photos for the cast and director of a title, without any API key.
 *
 * Order of sources: (1) the provider (Xtream has no per-person images today, so names only), (2) TVmaze
 * for series — the show must match by normalised title and, when both are known, by year — and
 * (3) Wikipedia page → its Wikidata item (fast path, 2 round trips), then (4) Wikidata search for the remaining names — a human (P31 = Q5) whose label/alias equals the name and whose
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

/** MD5 hex of a UTF-8 string (Commons thumbnail paths are derived from it). */
export function md5(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const len = bytes.length;
  const words = new Uint32Array((((len + 8) >>> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2]! |= bytes[i]! << ((i % 4) * 8);
  words[len >> 2]! |= 0x80 << ((len % 4) * 8);
  words[words.length - 2] = (len * 8) >>> 0;
  words[words.length - 1] = Math.floor(len / 0x20000000);
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let o = 0; o < words.length; o += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const tmp = d; d = c; c = b;
      const x = (a + f + K[i]! + words[o + g]!) >>> 0;
      const sh = S[(i >> 4) * 4 + (i % 4)]!;
      b = (b + ((x << sh) | (x >>> (32 - sh)))) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0].map((v) => Array.from({ length: 4 }, (_, i) => ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}

/**
 * Direct upload.wikimedia.org thumbnail URL for a Commons file (no Special:FilePath redirect hop).
 * SVG thumbs are PNG ("250px-X.svg.png"); TIFF thumbs are JPEG ("lossy-page1-250px-X.tif.jpg");
 * WebP/PNG/JPEG/GIF keep their own extension. `width` must be one of Wikimedia's standard thumbnail steps
 * (120, 250, 330, 500, 960…): other widths are refused with HTTP 400 ("Use thumbnail sizes listed on w.wiki/GHai").
 */
export const COMMONS_THUMB_WIDTHS = [120, 250, 330, 500, 960] as const;
export function commonsThumb(file: string, width = 250): string {
  width = COMMONS_THUMB_WIDTHS.find((w) => w >= width) ?? 960;
  const name = file.trim().replace(/ /g, '_');
  const name1 = name.charAt(0).toUpperCase() + name.slice(1);
  const h = md5(name1);
  const enc = encodeURIComponent(name1).replace(/%2C/g, ',').replace(/%28/g, '(').replace(/%29/g, ')');
  const ext = name1.split('.').pop()?.toLowerCase();
  const thumb = ext === 'svg' ? `${width}px-${enc}.png` : ext === 'tif' || ext === 'tiff' ? `lossy-page1-${width}px-${enc}.jpg` : `${width}px-${enc}`;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${h[0]}/${h.slice(0, 2)}/${enc}/${thumb}`;
}

type WdSearch = { search?: { id?: string; label?: string; match?: { text?: string } }[] };
type WdEntities = { entities?: Record<string, { claims?: Record<string, Claim[]> }> };

async function wdCandidates(get: JsonFetch, name: string, lang: string): Promise<string[]> {
  const want = normName(name);
  const headers = { 'Api-User-Agent': API_USER_AGENT };
  const ids: string[] = [];
  for (const l of lang === 'en' ? ['en'] : [lang, 'en']) {
    const res = await get(`${WIKIDATA}?action=wbsearchentities&format=json&origin=*&type=item&limit=7&language=${l}&uselang=${l}&search=${encodeURIComponent(name)}`, { headers }) as WdSearch;
    for (const r of res?.search ?? []) {
      if (r.id && !ids.includes(r.id) && (normName(r.match?.text ?? '') === want || normName(r.label ?? '') === want)) ids.push(r.id);
    }
    if (ids.length) break;
  }
  return ids.slice(0, 7);
}

function wdPick(ids: string[], ent: WdEntities['entities']): string | undefined {
  for (const id of ids) {
    const c = ent?.[id]?.claims;
    if (!c || !claimIds(c.P31).includes('Q5') || !claimIds(c.P106).some((o) => OCCUPATIONS.has(o))) continue;
    const file = c.P18?.[0]?.mainsnak?.datavalue?.value;
    return typeof file === 'string' && file ? commonsThumb(file) : undefined;
  }
  return undefined;
}

/**
 * Batched Wikidata lookup: every name's wbsearchentities runs in parallel (up to `searchLimit`), then ONE
 * wbgetentities call (50 ids per call) checks all candidates. Result per name: url, undefined (no
 * confident match) or an Error (request failed: not to be cached).
 */
export async function wikidataPhotos(get: JsonFetch, names: string[], lang = 'pt', searchLimit = 6): Promise<Map<string, string | undefined | Error>> {
  const lim = limiter(searchLimit);
  const out = new Map<string, string | undefined | Error>();
  const cands = await Promise.all(names.map((n) => lim(() => wdCandidates(get, n, lang)).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))));
  const all = [...new Set(cands.flatMap((c) => (Array.isArray(c) ? c : [])))];
  const ent: NonNullable<WdEntities['entities']> = {};
  let failed: Error | undefined;
  await Promise.all(Array.from({ length: Math.ceil(all.length / 50) }, (_, i) => all.slice(i * 50, i * 50 + 50)).map(async (chunk) => {
    try {
      const r = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=claims&ids=${chunk.join('|')}`, { headers: { 'Api-User-Agent': API_USER_AGENT } }) as WdEntities;
      Object.assign(ent, r?.entities ?? {});
    } catch (e) { failed = e instanceof Error ? e : new Error(String(e)); }
  }));
  names.forEach((n, i) => {
    const c = cands[i]!;
    if (c instanceof Error) out.set(n, c);
    else if (!c.length) out.set(n, undefined);
    else if (failed && !c.some((id) => ent[id])) out.set(n, failed);
    else out.set(n, wdPick(c, ent));
  });
  return out;
}

type WpPage = { title?: string; missing?: boolean; pageprops?: { wikibase_item?: string; disambiguation?: string }; thumbnail?: { source?: string } };
type WpQuery = { query?: { normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[]; pages?: WpPage[] } };
type WdFull = { entities?: Record<string, { claims?: Record<string, Claim[]>; labels?: Record<string, { value?: string }>; aliases?: Record<string, { value?: string }[]> }> };

export const wikipediaApi = (lang: string) => `https://${lang}.wikipedia.org/w/api.php`;

/** One Wikipedia query (≤50 titles): name → { item id, page thumbnail } for existing, non-disambiguation pages. */
async function wpPages(get: JsonFetch, names: string[], lang: string): Promise<Map<string, { id: string; thumb?: string }>> {
  const out = new Map<string, { id: string; thumb?: string }>();
  const r = await get(`${wikipediaApi(lang)}?action=query&format=json&formatversion=2&origin=*&redirects=1&prop=pageimages|pageprops&piprop=thumbnail&pithumbsize=250&ppprop=wikibase_item|disambiguation&titles=${encodeURIComponent(names.join('|'))}`, { headers: { 'Api-User-Agent': API_USER_AGENT } }) as WpQuery;
  const q = r?.query;
  if (!q) return out;
  const norm = new Map((q.normalized ?? []).map((x) => [x.from, x.to]));
  const redir = new Map((q.redirects ?? []).map((x) => [x.from, x.to]));
  const pages = new Map((q.pages ?? []).map((pg) => [pg.title ?? '', pg]));
  for (const n of names) {
    let t = norm.get(n) ?? n;
    for (let i = 0; i < 3 && redir.has(t); i++) t = redir.get(t)!;
    const pg = pages.get(t);
    const id = pg?.pageprops?.wikibase_item;
    if (!pg || pg.missing || !id || pg.pageprops?.disambiguation !== undefined) continue;
    out.set(n, { id, thumb: pg.thumbnail?.source?.replace(/^http:/, 'https:') });
  }
  return out;
}

/**
 * Fast path, 2 round trips: ONE Wikipedia titles query (en, plus `lang` in parallel), then ONE
 * wbgetentities to verify each page's item (human, film/TV occupation, label/alias equals the name).
 * Returns only names it resolved with confidence (url, or undefined = verified person without photo);
 * every other name is left out for the search fallback. Throws nothing.
 */
export async function wikipediaPhotos(get: JsonFetch, names: string[], lang = 'pt'): Promise<Map<string, string | undefined>> {
  const out = new Map<string, string | undefined>();
  const langs = lang && lang !== 'en' ? ['en', lang] : ['en'];
  const chunks = Array.from({ length: Math.ceil(names.length / 50) }, (_, i) => names.slice(i * 50, i * 50 + 50));
  const res = await Promise.all(langs.map((l) => Promise.all(chunks.map((c) => wpPages(get, c, l).catch(() => new Map<string, { id: string; thumb?: string }>())))));
  const found = new Map<string, { id: string; thumb?: string }[]>();
  for (const perLang of res) for (const m of perLang) for (const [n, v] of m) { const a = found.get(n) ?? []; if (!a.some((x) => x.id === v.id)) a.push(v); found.set(n, a); }
  const ids = [...new Set([...found.values()].flat().map((x) => x.id))];
  if (!ids.length) return out;
  const ent: NonNullable<WdFull['entities']> = {};
  await Promise.all(Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50)).map(async (chunk) => {
    try {
      const r = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=claims|labels|aliases&ids=${chunk.join('|')}`, { headers: { 'Api-User-Agent': API_USER_AGENT } }) as WdFull;
      Object.assign(ent, r?.entities ?? {});
    } catch { /* unresolved: fallback */ }
  }));
  for (const [n, cands] of found) {
    const want = normName(n);
    for (const c of cands) {
      const e = ent[c.id];
      const cl = e?.claims;
      if (!cl || !claimIds(cl.P31).includes('Q5') || !claimIds(cl.P106).some((o) => OCCUPATIONS.has(o))) continue;
      const texts = [...Object.values(e.labels ?? {}).map((x) => x.value), ...Object.values(e.aliases ?? {}).flat().map((x) => x.value)];
      if (!texts.some((t) => t && normName(t) === want)) continue;
      const file = cl.P18?.[0]?.mainsnak?.datavalue?.value;
      out.set(n, c.thumb ?? (typeof file === 'string' && file ? commonsThumb(file) : undefined));
      break;
    }
  }
  return out;
}

/** Commons thumbnail for one person on Wikidata, or undefined (no confident match / no image). */
export async function wikidataPhoto(get: JsonFetch, name: string, lang = 'pt'): Promise<string | undefined> {
  const r = (await wikidataPhotos(get, [name], lang)).get(name);
  if (r instanceof Error) throw r;
  return r;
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
  /** Parallel Wikidata searches (tiny requests). Default 6. */
  searchLimit?: number;
  /** Called with a fresh copy whenever more photos are known (cache hits first, then network). */
  onUpdate?: (people: CastPerson[]) => void;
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
  const emit = () => o.onUpdate?.(out.map((p) => ({ ...p })));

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

  emit();
  const pending: number[] = [];
  await Promise.all(out.map(async (p, i) => {
    if (done.has(i)) return;
    const cached = await o.cache.get(`wd:${normName(p.name)}`).catch(() => undefined);
    if (cached && fresh(cached)) { if (cached.v) p.image = cached.v; return; }
    pending.push(i);
  }));
  emit();
  if (pending.length) {
    const all = [...new Set(pending.map((i) => out[i]!.name))];
    const apply = async (n: string, r: string | undefined) => {
      if (r) pending.forEach((i) => { if (out[i]!.name === n) out[i]!.image = r; });
      await o.cache.set(`wd:${normName(n)}`, { v: r, t: now }).catch(() => undefined);
    };
    // Fast path: 2 round trips (Wikipedia titles → wbgetentities); photos are shown as soon as it returns.
    const fast = await wikipediaPhotos(o.get, all, o.lang).catch(() => new Map<string, string | undefined>());
    if (fast.size) { await Promise.all([...fast].map(([n, r]) => apply(n, r))); emit(); }
    const names = all.filter((n) => !fast.has(n));
    if (!names.length) return out;
    let res: Map<string, string | undefined | Error>;
    try { res = await wikidataPhotos(o.get, names, o.lang, o.searchLimit ?? 6); } catch { return out; }
    await Promise.all(names.map(async (n) => {
      const r = res.get(n);
      if (r instanceof Error) return; // offline: no photo, nothing cached so it is retried next time
      if (r) pending.forEach((i) => { if (out[i]!.name === n) out[i]!.image = r; });
      await o.cache.set(`wd:${normName(n)}`, { v: r, t: now }).catch(() => undefined);
    }));
    emit();
  }
  return out;
}

/** The people of a title, in order: director(s) first, then the cast (limited to MAX_CAST in all). */
export function creditPeople(director: string | undefined, cast: string | undefined): CastPerson[] {
  const d = parseNames(director, 3).map((name) => ({ name, role: 'director' as const }));
  const c = parseNames(cast, MAX_CAST).map((name) => ({ name, role: 'cast' as const }));
  return [...d, ...c].slice(0, MAX_CAST);
}
