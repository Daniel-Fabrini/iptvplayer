/**
 * Crests of football and basketball teams and competitions (Sports hub, Module 6), keyless, from Wikidata and
 * Wikimedia Commons — the same hosts and approach as castPhotos.ts. Only the names already read from the provider's
 * guide are sent (a team or competition name); nothing else.
 *
 * A wrong crest is worse than initials, so an entity is kept only when ALL of these hold:
 *  1. wbsearchentities finds it by the name, and one of its labels / aliases equals the name once normalised
 *     (case, accents, punctuation, club words such as FC / SC / CF / SAD / AC ignored for teams; a season or edition
 *     number ignored for competitions);
 *  2. it is an instance (P31) of a class allowed for the kind and the sport (football club, national football team,
 *     basketball team, sports club / league / competition…);
 *  3. it is the only such entity, or it clearly dominates the others by sitelinks (≥ 2× and ≥ 5 more); otherwise
 *     nothing is shown.
 * Its P154 (logo image) becomes a Commons thumbnail. Commons only hosts free-licensed files: most clubs' and leagues'
 * crests are non-free and are simply not found (initials are shown). Results, "not found" included, are cached by the
 * caller for 30 days.
 */
import { API_USER_AGENT, WIKIDATA, commonsThumb, limiter, normName, type JsonFetch } from './castPhotos';

export type CrestSport = 'football' | 'basketball';
export type CrestKind = 'team' | 'competition';
export interface CrestQuery { sport: CrestSport; kind: CrestKind; name: string }

/** Wikidata classes (P31) accepted per sport and kind. */
export const CREST_CLASSES: Record<CrestSport, Record<CrestKind, ReadonlySet<string>>> = {
  football: {
    // association football club, national association football team, sports club, sports team
    team: new Set(['Q476028', 'Q6979593', 'Q847017', 'Q12973014']),
    // association football league, sports league, sports competition, recurring sporting event, tournament
    competition: new Set(['Q15991303', 'Q623109', 'Q13406554', 'Q18608583', 'Q500834']),
  },
  basketball: {
    // basketball team, sports club, sports team
    team: new Set(['Q13393265', 'Q847017', 'Q12973014']),
    // sports league, sports competition, recurring sporting event, tournament
    competition: new Set(['Q623109', 'Q13406554', 'Q18608583', 'Q500834']),
  },
};

const CLUB_WORDS = new Set(['fc', 'sc', 'cf', 'sad', 'afc', 'cfc', 'ac', 'cd', 'ud', 'sl', 'fk', 'sk', 'sv', 'bk', 'ssc', 'as', 'rc', 'cp', 'club', 'clube', 'futebol', 'football', 'calcio', 'bc', 'kk']);

/** Matching form of a name: normName, then club words (teams) or a trailing season / edition (competitions) dropped. */
export function crestNameKey(kind: CrestKind, name: string): string {
  const n = normName(name.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, '$1').replace(/\b(\p{L}{1,2})\.(?=\s|$)/gu, '$1'));
  if (kind === 'competition') return n.replace(/(?:\s+\d{2,4}){1,2}$/, '').trim() || n;
  const words = n.split(' ').filter(Boolean);
  const kept = words.filter((w) => !CLUB_WORDS.has(w));
  const out = kept.length ? kept : words;
  while (out.length > 1 && /^(?:do|da|de|del|dos|das)$/.test(out[0]!)) out.shift();
  return out.join(' ');
}

/** Cache key of a query. */
export const crestCacheKey = (q: CrestQuery): string => `${q.sport}:${q.kind}:${crestNameKey(q.kind, q.name)}`;

type Claim = { mainsnak?: { datavalue?: { value?: unknown } } };
type Entity = { claims?: Record<string, Claim[]>; labels?: Record<string, { value?: string }>; aliases?: Record<string, { value?: string }[]>; sitelinks?: Record<string, unknown> };
type WdSearch = { search?: { id?: string; label?: string; match?: { text?: string }; aliases?: string[] }[] };
const claimIds = (claims: Claim[] | undefined) => (claims ?? []).map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id).filter(Boolean) as string[];

/** Candidate items whose search label / matched text equals the name (normalised, club words tolerated). */
async function searchCandidates(get: JsonFetch, q: CrestQuery, lang: string): Promise<string[]> {
  const want = crestNameKey(q.kind, q.name);
  if (!want) return [];
  const ids: string[] = [];
  for (const l of lang === 'en' ? ['en'] : [lang, 'en']) {
    const res = await get(`${WIKIDATA}?action=wbsearchentities&format=json&origin=*&type=item&limit=10&language=${l}&uselang=${l}&search=${encodeURIComponent(q.name)}`, { headers: { 'Api-User-Agent': API_USER_AGENT } }) as WdSearch;
    for (const r of res?.search ?? []) {
      const texts = [r.label, r.match?.text, ...(r.aliases ?? [])];
      if (r.id && !ids.includes(r.id) && texts.some((t) => t && crestNameKey(q.kind, t) === want)) ids.push(r.id);
    }
    if (ids.length) break;
  }
  return ids.slice(0, 8);
}

/**
 * Picks the crest among verified candidates: label / alias equality, an allowed class, then the uniqueness /
 * dominance rule. Exported for tests.
 */
export function pickCrest(q: CrestQuery, ids: readonly string[], entities: Readonly<Record<string, Entity>>, width = 250): string | undefined {
  const want = crestNameKey(q.kind, q.name);
  const allowed = CREST_CLASSES[q.sport][q.kind];
  const ok = ids.flatMap((id) => {
    const e = entities[id];
    if (!e?.claims || !claimIds(e.claims.P31).some((c) => allowed.has(c))) return [];
    const texts = [...Object.values(e.labels ?? {}).map((x) => x.value), ...Object.values(e.aliases ?? {}).flat().map((x) => x.value)];
    if (!texts.some((t) => t && crestNameKey(q.kind, t) === want)) return [];
    return [{ id, e, links: Object.keys(e.sitelinks ?? {}).length }];
  });
  if (!ok.length) return undefined;
  ok.sort((a, b) => b.links - a.links);
  const [top, second] = ok;
  if (second && !(top!.links >= 2 * second.links && top!.links - second.links >= 5)) return undefined; // ambiguous: initials
  const file = top!.e.claims?.P154?.[0]?.mainsnak?.datavalue?.value;
  return typeof file === 'string' && file ? commonsThumb(file, width) : undefined;
}

/**
 * Batched lookup: the searches run in parallel (at most `searchLimit`), then wbgetentities (20 ids per call) checks
 * every candidate. Result per cache key: a thumbnail URL, undefined (no confident match, or no free crest) or an
 * Error (a request failed: not to be cached).
 */
export async function wikidataCrests(get: JsonFetch, queries: readonly CrestQuery[], lang = 'pt', searchLimit = 3): Promise<Map<string, string | undefined | Error>> {
  const lim = limiter(searchLimit);
  const out = new Map<string, string | undefined | Error>();
  const cands = await Promise.all(queries.map((q) => lim(() => searchCandidates(get, q, lang)).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))));
  const all = [...new Set(cands.flatMap((c) => (Array.isArray(c) ? c : [])))];
  const entities: Record<string, Entity> = {};
  let failed: Error | undefined;
  const languages = [...new Set(['en', 'pt', 'es', lang])].join('|');
  await Promise.all(Array.from({ length: Math.ceil(all.length / 20) }, (_, i) => all.slice(i * 20, i * 20 + 20)).map(async (chunk) => {
    try {
      const r = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=claims|labels|aliases|sitelinks&languages=${languages}&ids=${chunk.join('|')}`, { headers: { 'Api-User-Agent': API_USER_AGENT } }) as { entities?: Record<string, Entity> };
      Object.assign(entities, r?.entities ?? {});
    } catch (e) { failed = e instanceof Error ? e : new Error(String(e)); }
  }));
  queries.forEach((q, i) => {
    const key = crestCacheKey(q);
    const c = cands[i]!;
    if (c instanceof Error) out.set(key, c);
    else if (!c.length) out.set(key, undefined);
    else if (failed && !c.some((id) => entities[id])) out.set(key, failed);
    else out.set(key, pickCrest(q, c, entities));
  });
  return out;
}

export type CrestCache = {
  get: (key: string) => Promise<{ v?: string; t: number } | undefined>;
  set: (key: string, value: { v?: string; t: number }) => Promise<void>;
};
/** Crests and "no crest" are both kept 30 days. */
export const CREST_TTL = 30 * 24 * 3600_000;

/**
 * Crests for `queries` (deduplicated by cache key): fresh cache entries first, then one network batch for the rest.
 * Never throws; failed requests are not cached (retried next time).
 */
export async function resolveCrests(queries: readonly CrestQuery[], o: { get: JsonFetch; cache: CrestCache; lang?: string; now?: number }): Promise<Map<string, string | undefined>> {
  const now = o.now ?? Date.now();
  const out = new Map<string, string | undefined>();
  const pending: CrestQuery[] = [];
  const seen = new Set<string>();
  for (const q of queries) {
    const key = crestCacheKey(q);
    if (seen.has(key) || !crestNameKey(q.kind, q.name)) continue;
    seen.add(key);
    const cached = await o.cache.get(key).catch(() => undefined);
    if (cached && now - cached.t < CREST_TTL) out.set(key, cached.v);
    else pending.push(q);
  }
  if (!pending.length) return out;
  let res: Map<string, string | undefined | Error>;
  try { res = await wikidataCrests(o.get, pending, o.lang); } catch { return out; }
  await Promise.all(pending.map(async (q) => {
    const key = crestCacheKey(q);
    const r = res.get(key);
    if (r instanceof Error) return;
    out.set(key, r);
    await o.cache.set(key, { v: r, t: now }).catch(() => undefined);
  }));
  return out;
}
