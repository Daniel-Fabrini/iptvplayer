/**
 * Crests of teams and competitions (Sports hub, Module 6), keyless, from Wikidata and Wikimedia Commons — the same
 * hosts and approach as castPhotos.ts — and, from the same lookups, the sport a team plays (to tell which sport a match
 * is when the guide does not say). Only the names already read from the provider's guide are sent (a team or a
 * competition name); nothing else.
 *
 * Team sports covered: football, futsal, basketball, volleyball, handball, ice hockey, roller hockey, American
 * football, baseball and rugby. National teams are not looked up (the app draws their country's flag).
 *
 * A wrong crest is worse than initials, so an entity is kept only when ALL of these hold:
 *  1. wbsearchentities finds it by the name (or by the long form of a short one: "Man. City" → "Manchester City",
 *     "Atlético-MG" → "Atlético Mineiro"), and one of its labels / aliases has the same matching key (sportsNames.ts:
 *     case, accents, punctuation, club words, short forms and Brazilian state suffixes; a season or edition number for
 *     competitions);
 *  2. it is an instance (P31) of a team class (a club / team of a sport, or a sports club / team) — or a competition
 *     class (league, competition, tournament, cup…) for a competition. Classes are read from Wikidata's own English
 *     label of the class (a few well-known ones are built in), so no unverified identifiers are hard-coded;
 *  3. its sport — implied by its class ("volleyball club") or its P641 (sport) — is the one asked for. A sports club
 *     that names no sport, or a multi-sport club, is accepted for any sport (its sections wear its crest); an entity
 *     of another sport never is;
 *  4. a team: it is the ONLY such entity — whether or not the others have an image — or the competition's country picks
 *     exactly one; and no more prominent club whose name is a longer form of the same name ("América" → América-MG
 *     beside Club América) is in the way. A competition: the only one, or it clearly dominates by sitelinks (≥ 2× and ≥
 *     5 more). When the chosen entity has no free image, there is no crest: never a less prominent namesake's.
 * Its image becomes a Commons thumbnail: P154 (logo image), else P8972 (small logo or icon), else P94 (coat of arms
 * image). Commons only hosts free-licensed files: most clubs' and leagues' crests are non-free and are simply not
 * found (initials are shown). Results, "not found" included, are cached by the caller for 30 days.
 */
import { API_USER_AGENT, WIKIDATA, commonsThumb, limiter, normName, type JsonFetch } from './castPhotos';
import { teamNameKey, teamSearchNames } from './sportsNames';

export type CrestSport = 'football' | 'futsal' | 'basketball' | 'volleyball' | 'handball' | 'icehockey' | 'rollerhockey' | 'americanfootball' | 'baseball' | 'rugby';
export const CREST_SPORTS: readonly CrestSport[] = ['football', 'futsal', 'basketball', 'volleyball', 'handball', 'icehockey', 'rollerhockey', 'americanfootball', 'baseball', 'rugby'];
export type CrestKind = 'team' | 'competition';
/**
 * `country`: ISO 3166-1 code of the competition the event belongs to, when its name says it ("Brasileirão" → BR,
 * "Liga Portugal" → PT): it picks one club among namesakes (Botafogo RJ / Botafogo SP, Nacional PT / URU…). Never the
 * channel's country (a Brazilian channel shows the Premier League).
 */
export interface CrestQuery { sport: CrestSport; kind: CrestKind; name: string; country?: string }

/** English labels of a few classes, known without a lookup (the classes the first version of this module accepted). */
const KNOWN_LABELS: Readonly<Record<string, string>> = {
  Q476028: 'association football club', Q6979593: 'national association football team', Q13393265: 'basketball team',
  Q847017: 'sports club', Q12973014: 'sports team', Q15991303: 'association football league', Q623109: 'sports league',
  Q13406554: 'sports competition', Q18608583: 'recurring sporting event', Q500834: 'tournament',
};
/** English labels of classes (P31) and sports (P641) already read this session (they never change meaning). */
const labelCache = new Map<string, string>(Object.entries(KNOWN_LABELS));
/** Tests. */
export function _resetWikidataLabels(): void { labelCache.clear(); for (const [k, v] of Object.entries(KNOWN_LABELS)) labelCache.set(k, v); }

/** Words of a sport in an English label (a class or a sport item). */
const SPORTY = /\b(?:sports?|multi-sport|association football|football|soccer|futsal|basketball|volleyball|handball|hockey|bandy|baseball|softball|rugby|cricket|water polo|lacrosse|e-?sports?)\b/;
const TEAM_CLASS = /\b(?:club|team|franchise|section)$/;
const COMPETITION_CLASS = /\b(?:league|competition|tournament|cup|championship|sporting event|series)$/;
/** The team sport an English label names ("association football club", "volleyball", "rugby union"); beach volleyball is not a team crest sport. */
const LABEL_SPORTS: readonly [RegExp, CrestSport | null][] = [
  [/\bfutsal\b/, 'futsal'],
  [/\bbeach volleyball\b/, null],
  [/\b(?:association football|soccer)\b/, 'football'],
  [/\b(?:american|canadian|gridiron) football\b/, 'americanfootball'],
  [/\bbasketball\b/, 'basketball'],
  [/\bvolleyball\b/, 'volleyball'],
  [/\bhandball\b/, 'handball'],
  [/\bice hockey\b/, 'icehockey'],
  [/\b(?:roller|rink|quad) hockey\b/, 'rollerhockey'],
  [/\bbaseball\b/, 'baseball'],
  [/\brugby\b/, 'rugby'],
];
const sportOfLabel = (label: string): CrestSport | null | undefined => LABEL_SPORTS.find(([re]) => re.test(label))?.[1];

/** Matching form of a name: a team's key (sportsNames.ts), or a competition without a trailing season / edition. */
export function crestNameKey(kind: CrestKind, name: string): string {
  if (kind === 'team') return teamNameKey(name);
  const n = normName(name.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, '$1').replace(/\b(\p{L}{1,2})\.(?=\s|$)/gu, '$1'));
  return n.replace(/(?:\s+\d{2,4}){1,2}$/, '').trim() || n;
}

/** Cache key of a query (its country context included: the answer depends on it). */
export const crestCacheKey = (q: CrestQuery): string => `${q.sport}:${q.kind}:${q.country ? `${q.country.toUpperCase()}:` : ''}${crestNameKey(q.kind, q.name)}`;

type Claim = { mainsnak?: { datavalue?: { value?: unknown } } };
type Entity = { claims?: Record<string, Claim[]>; labels?: Record<string, { value?: string }>; aliases?: Record<string, { value?: string }[]>; sitelinks?: Record<string, unknown> };
type WdSearch = { search?: { id?: string; label?: string; match?: { text?: string }; aliases?: string[] }[] };
const claimIds = (claims: Claim[] | undefined) => (claims ?? []).map((c) => (c.mainsnak?.datavalue?.value as { id?: string } | undefined)?.id).filter(Boolean) as string[];
const headers = { 'Api-User-Agent': API_USER_AGENT };

/** What an entity is, read from its classes (P31) and sports (P641) through their English labels. */
interface EntityInfo {
  team: boolean;
  competition: boolean;
  /** Sports named (team sports as CrestSport, any other sport by its label). */
  sports: Set<string>;
  /** A sports club / team class that names no sport, or a multi-sport club. */
  generic: boolean;
  multi: boolean;
  /** Some class or sport could not be read (its label lookup failed). */
  unknown: boolean;
  /** English labels of its countries (P17), lower case. */
  countries: string[];
}

function entityInfo(e: Entity, labels: ReadonlyMap<string, string>): EntityInfo {
  const info: EntityInfo = { team: false, competition: false, sports: new Set(), generic: false, multi: false, unknown: false, countries: [] };
  for (const id of claimIds(e.claims?.P17)) { const label = labels.get(id); if (label) info.countries.push(label); }
  for (const id of claimIds(e.claims?.P31)) {
    const label = labels.get(id);
    if (label === undefined) { info.unknown = true; continue; }
    if (/\bseason\b/.test(label)) continue;
    if (TEAM_CLASS.test(label) && SPORTY.test(label)) {
      info.team = true;
      const sport = sportOfLabel(label);
      if (sport) info.sports.add(sport);
      else if (/multi-sport/.test(label)) info.multi = true;
      else if (sport === undefined && /\bsports?\b/.test(label)) info.generic = true;
    } else if (COMPETITION_CLASS.test(label)) {
      info.competition = true;
      const sport = sportOfLabel(label);
      if (sport) info.sports.add(sport);
    }
  }
  for (const id of claimIds(e.claims?.P641)) {
    const label = labels.get(id);
    if (label === undefined) { info.unknown = true; continue; }
    const sport = sportOfLabel(label);
    info.sports.add(sport ?? `~${label}`);
  }
  return info;
}

/** Whether one of an entity's labels / aliases has the name's matching key. */
function namesMatch(kind: CrestKind, e: Entity, want: string): boolean {
  const texts = [...Object.values(e.labels ?? {}).map((x) => x.value), ...Object.values(e.aliases ?? {}).flat().map((x) => x.value)];
  return texts.some((t) => !!t && crestNameKey(kind, t) === want);
}

/** The Commons file of an entity's crest: logo image, else small logo or icon, else coat of arms image. */
function crestFile(e: Entity): string | undefined {
  for (const p of ['P154', 'P8972', 'P94']) {
    const v = e.claims?.[p]?.[0]?.mainsnak?.datavalue?.value;
    if (typeof v === 'string' && v) return v;
  }
  return undefined;
}

/** Words after a name that make another team (B side, women's, youth), not a longer name of a namesake. */
const VARIANT_WORD = /^(?:b|c|ii|iii|sub|u|u\d+|w|f|women|womens|feminino|feminina|femenino|femenina|reserves|reservas|youth|juniors|juniores|juvenil|academy)$/;
/** A team key that is a longer form of `want` ("america mg" for "america"), not a variant of the same team. */
const nearKey = (key: string, want: string) => key.startsWith(`${want} `) && !key.slice(want.length + 1).split(' ').some((w) => VARIANT_WORD.test(w));

/** Candidates whose search label / matched text / alias has the name's key (exact), or for teams a longer form of it (near); long forms of short spellings are searched when nothing matches. */
async function searchCandidates(get: JsonFetch, kind: CrestKind, name: string, lang: string): Promise<{ exact: string[]; near: string[] }> {
  const want = crestNameKey(kind, name);
  if (!want) return { exact: [], near: [] };
  const exact: string[] = [], near: string[] = [];
  const terms = [name, ...(kind === 'team' ? teamSearchNames(name) : [])];
  for (const term of terms) {
    for (const l of lang === 'en' ? ['en'] : [lang, 'en']) {
      const res = await get(`${WIKIDATA}?action=wbsearchentities&format=json&origin=*&type=item&limit=10&language=${l}&uselang=${l}&search=${encodeURIComponent(term)}`, { headers }) as WdSearch;
      for (const r of res?.search ?? []) {
        if (!r.id || exact.includes(r.id)) continue;
        const keys = [r.label, r.match?.text, ...(r.aliases ?? [])].filter(Boolean).map((t) => crestNameKey(kind, t!));
        if (keys.includes(want)) { exact.push(r.id); const i = near.indexOf(r.id); if (i >= 0) near.splice(i, 1); }
        else if (kind === 'team' && !near.includes(r.id) && keys.some((k) => nearKey(k, want))) near.push(r.id);
      }
      if (exact.length) break;
    }
    if (exact.length) break;
  }
  return { exact: exact.slice(0, 8), near: near.slice(0, 6) };
}

/** English names of a country code (Intl), to compare with Wikidata's English country labels. */
const countryNames = new Map<string, string[]>();
function englishCountry(code: string): string[] {
  const c = code.toUpperCase();
  let names = countryNames.get(c);
  if (!names) {
    let n = '';
    try { n = new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? ''; } catch { /* no Intl: no context */ }
    names = n ? [n.toLowerCase(), ...(c === 'US' ? ['united states of america'] : []), ...(c === 'GB' ? ['england', 'scotland', 'wales'] : [])] : [];
    countryNames.set(c, names);
  }
  return names;
}
const inCountry = (info: EntityInfo, code: string | undefined) => !!code && info.countries.some((l) => englishCountry(code).includes(l));

/**
 * Picks the crest among verified candidates: name, class and sport, then the uniqueness / dominance rule. `labels`:
 * English labels of the classes / sports read (the built-in ones are always known). Exported for tests.
 */
export function pickCrest(q: CrestQuery, ids: readonly string[], entities: Readonly<Record<string, Entity>>, labels: ReadonlyMap<string, string> = labelCache, width = 250, near: readonly string[] = []): string | undefined {
  const want = crestNameKey(q.kind, q.name);
  const fits = (id: string, nameOk: (e: Entity) => boolean) => {
    const e = entities[id];
    if (!e?.claims || !nameOk(e)) return [];
    const info = entityInfo(e, labels);
    if (q.kind === 'team' ? !info.team : !info.competition) return [];
    const named = [...info.sports];
    const sportOk = info.sports.has(q.sport) || info.multi || (!named.length && (info.generic || q.kind === 'competition'));
    return sportOk ? [{ id, e, info, links: Object.keys(e.sitelinks ?? {}).length }] : [];
  };
  // Every namesake counts, with or without an image: a famous club without a free crest must not lose to a small one with one.
  const ok = ids.flatMap((id) => fits(id, (e) => namesMatch(q.kind, e, want)));
  if (!ok.length) return undefined;
  ok.sort((a, b) => b.links - a.links);
  let top: (typeof ok)[number] | undefined;
  if (q.kind === 'competition') {
    const [first, second] = ok;
    if (second && !(first!.links >= 2 * second.links && first!.links - second.links >= 5)) return undefined; // ambiguous: initials
    top = first;
  } else {
    const local = q.country ? ok.filter((x) => inCountry(x.info, q.country)) : [];
    top = ok.length === 1 ? ok[0] : local.length === 1 ? local[0] : undefined;
    if (!top) return undefined; // namesakes the context cannot tell apart: initials
    // A club whose name is a longer form of this one ("América-MG" for "América") and at least a third as prominent is
    // in the way — unless the competition's country rules it out and keeps this one.
    const keep = q.country && inCountry(top.info, q.country);
    const blockers = near.flatMap((id) => fits(id, (e) => {
      const texts = [...Object.values(e.labels ?? {}).map((x) => x.value), ...Object.values(e.aliases ?? {}).flat().map((x) => x.value)];
      return texts.some((t) => !!t && nearKey(crestNameKey('team', t), want));
    })).filter((b) => b.links * 3 >= top!.links && (!keep || inCountry(b.info, q.country)));
    if (blockers.length) return undefined;
  }
  const file = crestFile(top!.e);
  return file ? commonsThumb(file, width) : undefined; // the right club has no free image: initials, never a namesake's
}

/**
 * The one team sport a name stands for, or null. Every candidate with the name's key and a team class must be a club /
 * team of a single, named sport, and all of them the same sport ("Flamengo" with a football club and a basketball team
 * of that name says nothing; a multi-sport club or a sports club naming no sport says nothing either). Exported for tests.
 */
export function pickTeamSport(name: string, ids: readonly string[], entities: Readonly<Record<string, Entity>>, labels: ReadonlyMap<string, string> = labelCache, near: readonly string[] = []): CrestSport | null {
  const want = crestNameKey('team', name);
  const sports = new Set<string>();
  let teams = 0;
  // A team with a longer form of the name ("Minas Tênis Clube" for "Minas") that plays something else: not sure.
  for (const id of near) {
    const e = entities[id];
    if (!e?.claims) continue;
    const info = entityInfo(e, labels);
    if (info.team) info.sports.forEach((s) => sports.add(s));
    if (info.team && (info.multi || info.generic)) return null;
  }
  for (const id of ids) {
    const e = entities[id];
    if (!e?.claims || !namesMatch('team', e, want)) continue;
    const info = entityInfo(e, labels);
    if (!info.team) continue;
    if (info.multi || info.generic || info.unknown || info.sports.size !== 1) return null;
    teams++;
    info.sports.forEach((s) => sports.add(s));
  }
  if (!teams || sports.size !== 1) return null;
  const [sport] = sports;
  return (CREST_SPORTS as readonly string[]).includes(sport!) ? sport as CrestSport : null;
}

interface Lookup { cands: ({ exact: string[]; near: string[] } | Error)[]; entities: Record<string, Entity>; labels: ReadonlyMap<string, string>; failed?: Error; labelsFailed?: Error }

/**
 * The shared lookup: searches (at most `searchLimit` at a time), then wbgetentities for every candidate (20 ids per
 * call), then — only for classes / sports not read yet — their English labels (50 per call, kept for the session).
 */
async function lookup(get: JsonFetch, items: readonly { kind: CrestKind; name: string }[], lang: string, searchLimit: number): Promise<Lookup> {
  const lim = limiter(searchLimit);
  const cands = await Promise.all(items.map((q) => lim(() => searchCandidates(get, q.kind, q.name, lang)).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))));
  const all = [...new Set(cands.flatMap((c) => (c instanceof Error ? [] : [...c.exact, ...c.near])))];
  const entities: Record<string, Entity> = {};
  let failed: Error | undefined;
  let labelsFailed: Error | undefined;
  const languages = [...new Set(['en', 'pt', 'es', lang])].join('|');
  const chunks = <T>(xs: readonly T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  await Promise.all(chunks(all, 20).map(async (chunk) => {
    try {
      const r = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=claims|labels|aliases|sitelinks&languages=${languages}&ids=${chunk.join('|')}`, { headers }) as { entities?: Record<string, Entity> };
      Object.assign(entities, r?.entities ?? {});
    } catch (e) { failed = e instanceof Error ? e : new Error(String(e)); }
  }));
  const missing = [...new Set(Object.values(entities).flatMap((e) => [...claimIds(e.claims?.P31), ...claimIds(e.claims?.P641), ...claimIds(e.claims?.P17)]))].filter((id) => !labelCache.has(id));
  await Promise.all(chunks(missing, 50).map(async (chunk) => {
    try {
      const r = await get(`${WIKIDATA}?action=wbgetentities&format=json&origin=*&props=labels&languages=en&ids=${chunk.join('|')}`, { headers }) as { entities?: Record<string, Entity> };
      for (const id of chunk) {
        const label = r?.entities?.[id]?.labels?.en?.value;
        // An item without an English label is remembered as "nothing known" (never a team, a competition or a sport).
        labelCache.set(id, label ? label.toLowerCase() : '');
      }
    } catch (e) { labelsFailed = e instanceof Error ? e : new Error(String(e)); }
  }));
  return { cands, entities, labels: labelCache, failed, labelsFailed };
}

/** The result for one query: its candidates' verdict, or an Error when a request it depends on failed (not to be cached). */
function settle<T>(c: { exact: string[]; near: string[] } | Error, l: Lookup, pick: (ids: string[], near: string[]) => T, none: T): T | Error {
  if (c instanceof Error) return c;
  if (!c.exact.length) return none;
  if (l.failed && !c.exact.some((id) => l.entities[id])) return l.failed;
  if (l.labelsFailed && [...c.exact, ...c.near].some((id) => l.entities[id] && entityInfo(l.entities[id]!, l.labels).unknown)) return l.labelsFailed;
  return pick(c.exact, c.near);
}

/**
 * Batched crest lookup. Result per cache key: a thumbnail URL, undefined (no confident match, or no free crest) or an
 * Error (a request failed: not to be cached).
 */
export async function wikidataCrests(get: JsonFetch, queries: readonly CrestQuery[], lang = 'pt', searchLimit = 3): Promise<Map<string, string | undefined | Error>> {
  const l = await lookup(get, queries, lang, searchLimit);
  const out = new Map<string, string | undefined | Error>();
  queries.forEach((q, i) => out.set(crestCacheKey(q), settle<string | undefined>(l.cands[i]!, l, (ids, near) => pickCrest(q, ids, l.entities, l.labels, 250, near), undefined)));
  return out;
}

/**
 * Batched team → sport lookup (see pickTeamSport). Result per team key (teamNameKey): the sport, null (Wikidata does not
 * say one sport for that name) or an Error (a request failed: not to be cached).
 */
export async function wikidataTeamSports(get: JsonFetch, names: readonly string[], lang = 'pt', searchLimit = 2): Promise<Map<string, CrestSport | null | Error>> {
  const items = names.map((name) => ({ kind: 'team' as const, name }));
  const l = await lookup(get, items, lang, searchLimit);
  const out = new Map<string, CrestSport | null | Error>();
  names.forEach((name, i) => out.set(teamNameKey(name), settle<CrestSport | null>(l.cands[i]!, l, (ids, near) => pickTeamSport(name, ids, l.entities, l.labels, near), null)));
  return out;
}

export type CrestCache = {
  get: (key: string) => Promise<{ v?: string; t: number } | undefined>;
  set: (key: string, value: { v?: string; t: number }) => Promise<void>;
};
/** Crests, sports and "nothing found" are all kept 30 days. */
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

/** Cache key of a team's sport. */
export const teamSportCacheKey = (name: string): string => `sport:${teamNameKey(name)}`;

/**
 * The sport of each team name (by team key; absent: unknown), from the cache first, then one network batch. Never
 * throws; failed requests are not cached. Same privacy as crests: only the names are sent.
 */
export async function resolveTeamSports(names: readonly string[], o: { get: JsonFetch; cache: CrestCache; lang?: string; now?: number }): Promise<Map<string, CrestSport>> {
  const now = o.now ?? Date.now();
  const out = new Map<string, CrestSport>();
  const pending: string[] = [];
  const seen = new Set<string>();
  const valid = (v: string | undefined): v is CrestSport => !!v && (CREST_SPORTS as readonly string[]).includes(v);
  for (const name of names) {
    const key = teamNameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const cached = await o.cache.get(teamSportCacheKey(name)).catch(() => undefined);
    if (cached && now - cached.t < CREST_TTL) { if (valid(cached.v)) out.set(key, cached.v); } else pending.push(name);
  }
  if (!pending.length) return out;
  let res: Map<string, CrestSport | null | Error>;
  try { res = await wikidataTeamSports(o.get, pending, o.lang); } catch { return out; }
  await Promise.all(pending.map(async (name) => {
    const r = res.get(teamNameKey(name));
    if (r === undefined || r instanceof Error) return;
    if (r) out.set(teamNameKey(name), r);
    await o.cache.set(teamSportCacheKey(name), { v: r ?? undefined, t: now }).catch(() => undefined);
  }));
  return out;
}
