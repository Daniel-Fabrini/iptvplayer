import { teamNameKey } from '@nexus/core';
import { competitionKey, fold, type Discipline, type EventCrests, type SportsEvent } from './sportsModel';

/**
 * The bundled football crests (the owner's game set, scripts/build-crests.py → public/crests/index.json): the name
 * index and the strict matching that turns a guide's team / competition name into a crest file. Pure: the index is
 * loaded by data/crestIndex.ts and the crests are resolved while the hub's data is built (sportsData.ts).
 *
 * A wrong crest is worse than initials, so a team's crest is used only when:
 *  - the guide's name has the same matching key (core teamNameKey: case, accents, club words, short forms, Brazilian
 *    states — "Atlético-MG" = "Atlético Mineiro", "Al-Ain" = "Al Ain FC") as exactly ONE team's full or short name;
 *  - several teams share it ("Nacional", "Atlético", "América"): the context picks one — the competition's country,
 *    state (a state championship) and division, else the other side's country — or nothing is shown;
 *  - a team matched only by its short name, or matched while a team with a LONGER name starting the same way plays in
 *    the context's country / state ("Botafogo" in the Campeonato Paulista is Botafogo-SP, not Botafogo RJ; "Inter"
 *    against a Brazilian side is not Inter de Milão), needs that context to agree;
 *  - a B team / youth / women's side never matches the first team (their marker stays in the key).
 * The football set is used for football only. The league logos the owner supplied are one set per league (NBA and
 * NBB → basketball, MLB → baseball, the Superliga → volleyball…), each used for its sport's events only and by the same rules — no football club can take
 * an NBA logo ("Orlando City" is not "Orlando Magic", "Inter Miami" not "Miami Heat"), "Giants" in baseball is never a
 * football or hockey team, and no team of one set takes another's logo. Their nicknames ("Lakers", "Red Sox", "OKC")
 * are unique within their league, so they need no context; a city alone with two teams ("Los Angeles", "New York") is
 * no team's name. A listing of ANOTHER league of that sport (KBO, NBL, college…) gets none of them: its "Twins",
 * "Tigers" or "Kings" are other teams.
 */

/** index.json as the generator writes it. */
export interface CrestIndexData {
  v: number;
  /** [full name, short name, ISO country, division (0 = first, -1 = none), Brazilian state, file, aliases?, plate ("dark" / "#rrggbb")?]. */
  teams: ([string, string, string, number, string, string] | [string, string, string, number, string, string, string[]] | [string, string, string, number, string, string, string[], string])[];
  /** [key, ISO country, division, state, file, ...names]. */
  comps: (string | number)[][];
  /** The owner's league sets by league id (nba, nbb, mlb…): the sport they are for and their teams in the form of `teams`. */
  leagues?: Record<string, { sport: string; teams: CrestIndexData['teams'] }>;
}

export interface TeamEntry {
  full: string; short: string; country: string; level: number; state: string; file: string; fullKey: string; shortKey: string; aliasKeys: string[];
  /**
   * A mostly white logo's plate: its poster tile's colour ("#0e2c55") or the dark plate ("dark"). Its URL carries it to
   * the badge ("…#plate=0e2c55", "…#dark"; a fragment does not change what is loaded).
   */
  plate?: string;
}
export interface CompEntry { key: string; country: string; level: number; state: string; file: string; names: string[]; nameKeys: string[] }
/** One sport's teams. */
export interface TeamSet {
  teams: TeamEntry[];
  /** Teams by the key of their full or short name or an alias. */
  byKey: Map<string, TeamEntry[]>;
  /** Teams by the first word of their keys (longer namesakes). */
  byFirstWord: Map<string, TeamEntry[]>;
}
/** One league's set (the owner's league logos): for its sport's events only, never for another league of that sport. */
export interface LeagueSet extends TeamSet { id: string; sport: Discipline; other: RegExp; family: string }
/** The football set (its teams at the top level) and the league sets. */
export interface CrestIndex extends TeamSet {
  leagues: LeagueSet[];
  comps: CompEntry[];
  /** Base URL of the files ("./crests/"). */
  base: string;
}
/** Where the crests are served from (Vite copies public/ as is; the app's base is relative). */
export const CRESTS_BASE = './crests/';

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (!l) m.set(k, [v]); else if (!l.includes(v)) l.push(v); };

function buildTeamSet(rows: CrestIndexData['teams'] | undefined): TeamSet {
  const teams: TeamEntry[] = [];
  const byKey = new Map<string, TeamEntry[]>();
  const byFirstWord = new Map<string, TeamEntry[]>();
  for (const row of rows ?? []) {
    const [full, short, country, level, state, file, aliases, plate] = row as unknown as [string, string, string, number, string, string, string[]?, string?];
    if (typeof full !== 'string' || typeof file !== 'string') continue;
    const e: TeamEntry = {
      full, short: short || full, country: country || '', level: typeof level === 'number' ? level : -1, state: state || '', file,
      fullKey: teamNameKey(full), shortKey: teamNameKey(short || full), aliasKeys: (Array.isArray(aliases) ? aliases : []).map(teamNameKey).filter(Boolean),
      ...(plate === 'dark' || (typeof plate === 'string' && /^#[0-9a-f]{6}$/.test(plate)) ? { plate } : {}),
    };
    teams.push(e);
    for (const k of new Set([e.fullKey, e.shortKey, ...e.aliasKeys])) {
      if (!k) continue;
      push(byKey, k, e);
      push(byFirstWord, k.split(' ')[0]!, e);
    }
  }
  return { teams, byKey, byFirstWord };
}

export function buildCrestIndex(data: CrestIndexData, base = CRESTS_BASE): CrestIndex {
  const comps: CompEntry[] = (data.comps ?? []).flatMap((row) => {
    const [key, country, level, state, file, ...names] = row as [string, string, number, string, string, ...string[]];
    if (typeof key !== 'string' || typeof file !== 'string') return [];
    return [{ key, country: country || '', level: typeof level === 'number' ? level : -1, state: state || '', file, names, nameKeys: names.map(competitionKey) }];
  });
  // Only the leagues this build knows (their sport, family and the leagues they must never be used for), in its order.
  const leagues = Object.entries(LEAGUES).flatMap(([id, known]) => {
    const l = data.leagues?.[id];
    return l && known.sport === l.sport ? [{ id, family: id, ...known, ...buildTeamSet(l.teams) }] : [];
  });
  return { ...buildTeamSet(data.teams), leagues, comps, base };
}

/** The URL fragment that tells the badge a logo's plate ("" for the usual light one). */
const plateFragment = (plate: string | undefined) => (plate === 'dark' ? '#dark' : plate ? `#plate=${plate.slice(1)}` : '');

/** Where an event is played, as far as its competition / other side tells. */
export interface CrestContext { country?: string; state?: string; level?: number }

/** Words after a name that make another team (B side, youth, women's), not a longer name of a namesake. */
const VARIANT = /^(?:b|c|ii|iii|sub|u|f|w|fem|feminino|feminina|femenino|femenina|women|womens|reservas|reserves|juniores|juvenil|youth|academy|\d{1,2})$/;
const longer = (k: string, key: string) => k.startsWith(`${key} `) && !k.slice(key.length + 1).split(' ').some((w) => VARIANT.test(w));
/** A division as a rank (no national division counts as below the fourth). */
const rank = (level: number) => (level >= 0 ? level : 4);

/** The team a guide's name stands for in one sport's set (the index itself: football), under the file's rules, or undefined. */
export function matchTeam(index: TeamSet, name: string, ctx: CrestContext = {}): TeamEntry | undefined {
  const key = teamNameKey(name);
  if (!key) return undefined;
  let cands = index.byKey.get(key) ?? [];
  if (!cands.length) return undefined;
  if (cands.length > 1) {
    // Namesakes all of one country ("Fluminense" RJ / PI): that country is the context.
    const country = ctx.country ?? (cands.every((e) => e.country === cands[0]!.country) ? cands[0]!.country : undefined);
    let pick = country ? cands.filter((e) => e.country === country) : [];
    if (pick.length > 1 && ctx.state) pick = pick.filter((e) => e.state === ctx.state);
    if (pick.length > 1 && ctx.level !== undefined) { const same = pick.filter((e) => e.level === ctx.level); if (same.length) pick = same; }
    // Still two in the same country: one clearly higher (two divisions or more) is the one guides mean ("Internacional").
    if (pick.length > 1) {
      const sorted = [...pick].sort((a, b) => rank(a.level) - rank(b.level));
      pick = rank(sorted[1]!.level) - rank(sorted[0]!.level) >= 2 ? [sorted[0]!] : [];
    }
    if (pick.length !== 1) return undefined;
    cands = pick;
  }
  const e = cands[0]!;
  const near = (index.byFirstWord.get(key.split(' ')[0]!) ?? []).filter((x) => x !== e && (longer(x.fullKey, key) || longer(x.shortKey, key)));
  const byShortOnly = e.fullKey !== key && !e.aliasKeys.includes(key);
  if (near.length || byShortOnly) {
    // A short name, or a name that longer namesakes share: the context must not point elsewhere.
    if (ctx.country && e.country !== ctx.country && (near.some((x) => x.country === ctx.country) || byShortOnly)) return undefined;
    if (ctx.state && e.state !== ctx.state && near.some((x) => x.state === ctx.state)) return undefined;
    // "Inter" alone, with "Inter Miami" / "Inter de Limeira" around: not sure — unless every longer namesake is a club of
    // the same country two divisions or more below ("Vasco" beside "Vasco AC").
    const minor = near.every((x) => x.country === e.country && rank(x.level) - rank(e.level) >= 2);
    if (byShortOnly && near.length && !ctx.country && !minor) return undefined;
  }
  return e;
}

/**
 * Whether the set has a team of this name, picked or not: a football side the set knows but cannot pick ("Botafogo" in
 * a Campeonato Paulista match) keeps its initials — no other source may choose a namesake for it.
 */
export const knowsTeam = (index: TeamSet, name: string): boolean => index.byKey.has(teamNameKey(name));

/**
 * The league sets this build knows, in order: the sport each is for, and the other leagues of that sport (as
 * competitions and guide titles name them, folded) whose teams share its names — a listing of one of those gets none
 * of its logos. Sets of one `family` are the same clubs in two competitions (the Superliga's women's and men's): a
 * club both have takes the first set's logo when the listing does not say which; across families a name two sets
 * claim gets neither.
 */
const LEAGUES: Record<string, { sport: Discipline; other: RegExp; family?: string }> = {
  nba: { sport: 'basketball', other: /\b(?:wnba|nbb|novo basquete|lbf|ncaa|college|universit\w*|euro ?(?:league|liga|cup|copa)|eurocup|acb|liga endesa|lnb|lba|lpb|bsl|nbl|g league|fiba|basketball champions|champions league|liga nacional|lnbp|bbl|vtb|aba|cbb)\b/ },
  nbb: { sport: 'basketball', other: /\b(?:nba|wnba|lbf|feminin[oa]s?|women|ncaa|college|euro ?(?:league|liga|cup|copa)|eurocup|acb|liga endesa|nbl|g league)\b/ },
  mlb: { sport: 'baseball', other: /\b(?:kbo|npb|lmb|lmp|lvbp|lidom|cpbl|abl|liga mexicana|serie del caribe|caribbean series|nippon|japao|japan|korea|coreia|venezuel\w*|dominican\w*|cuba\w*|ncaa|college|universit\w*|world baseball classic|classico mundial|clasico mundial|wbc)\b/ },
  nhl: { sport: 'icehockey', other: /\b(?:khl|shl|liiga|ahl|echl|ohl|whl|qmjhl|chl|ncaa|college|universit\w*|pwhl|iihf|olymp\w*|extraliga|elitserien|deutsche eishockey|national league)\b/ },
  nfl: { sport: 'americanfootball', other: /\b(?:ncaa|college|universit\w*|cfl|ufl|xfl|usfl|elf|european league of football|arena football|high school)\b/ },
  // The Superliga's women's and men's clubs (Minas, Praia Clube, Sesi play both): a listing that says which uses its set.
  'superliga-f': { sport: 'volleyball', family: 'superliga', other: /\b(?:masculin[oa]s?|men'?s|superliga b|vnl|liga das nacoes|liga de las naciones|nations league|superlega|serie a1|ncaa|college)\b/ },
  'superliga-m': { sport: 'volleyball', family: 'superliga', other: /\b(?:feminin[oa]s?|women'?s|superliga b|vnl|liga das nacoes|liga de las naciones|nations league|superlega|serie a1|ncaa|college)\b/ },
  // The men's Superliga B, after the main sets: a club both have takes the main set's logo unless the listing says
  // "Superliga B" (then only this set is used).
  'superliga-b': { sport: 'volleyball', family: 'superliga', other: /\b(?:feminin[oa]s?|women'?s|vnl|liga das nacoes|liga de las naciones|nations league|superlega|serie a1|ncaa|college)\b/ },
};

/** Whether an event is of another league than a league set's (its competition, or the guide's title naming one). */
export const otherLeague = (set: Pick<LeagueSet, 'other'>, ...names: (string | undefined)[]): boolean => names.some((n) => !!n && set.other.test(fold(n)));

/**
 * The sets of bundled crests an event may use: football's for football; for another sport, the league sets of that
 * sport whose league the listing does not exclude ("KBO: Twins x Tigers" none of the MLB's; "NBB: …" not the NBA's).
 */
export function teamSetsFor(index: CrestIndex, e: Pick<SportsEvent, 'discipline' | 'competition'> & { rawTitle?: string }): TeamSet[] {
  if (e.discipline === 'football') return [index];
  return leagueSetsFor(index, e);
}
const leagueSetsFor = (index: CrestIndex, e: Pick<SportsEvent, 'discipline' | 'competition'> & { rawTitle?: string }): LeagueSet[] =>
  index.leagues.filter((l) => l.sport === e.discipline && l.teams.length && !otherLeague(l, e.competition, e.rawTitle));
/**
 * A team's identity in a sport when the bundled sets know it surely (one family of sets claims the name): "Minas",
 * "KTO Minas" and "Minas Tênis Clube" in basketball are the same club. Undefined when unknown or ambiguous.
 */
export function teamIdentity(index: CrestIndex, name: string, discipline: SportsEvent['discipline']): string | undefined {
  if (discipline === 'football') { const t = matchTeam(index, name); return t && `football:${t.file}`; }
  const found = index.leagues.filter((l) => l.sport === discipline).flatMap((l) => { const t = matchTeam(l, name); return t ? [{ family: l.family, id: `${l.id}:${t.file}` }] : []; });
  return found.length && found.every((f) => f.family === found[0]!.family) ? found[0]!.id : undefined;
}

/** The sports whose bundled sets know a team of this name ("Pinheiros": basketball and volleyball). */
export function sportsKnowing(index: CrestIndex, name: string): Set<string> {
  const out = new Set<string>();
  if (knowsTeam(index, name)) out.add('football');
  for (const l of index.leagues) if (knowsTeam(l, name)) out.add(l.sport);
  return out;
}

/** A league set by its id (tests, tools). */
export const leagueSet = (index: CrestIndex, id: string): LeagueSet | undefined => index.leagues.find((l) => l.id === id);

/** The competition a guide's competition name stands for: its own name or a longer (sponsored) form of it; one only. */
export function matchCompetition(index: CrestIndex, name: string | undefined, ctx: CrestContext = {}): CompEntry | undefined {
  if (!name) return undefined;
  const key = competitionKey(name);
  if (!key) return undefined;
  const exact = index.comps.filter((c) => c.nameKeys.includes(key));
  let cands = exact.length ? exact : index.comps.filter((c) => c.nameKeys.some((k) => k && key.startsWith(`${k} `)));
  if (cands.length > 1 && ctx.country) cands = cands.filter((c) => c.country === ctx.country);
  return cands.length === 1 ? cands[0] : undefined;
}


/**
 * The bundled crests of an event. Football: the competition first (it gives the context: country, state, division),
 * then each side, then a side still unresolved again with the other side's country. Another sport: each side among the
 * logos of that sport's league sets (no context needed; never for a listing of another league; the competition logos
 * are football's).
 */
export function eventCrests(index: CrestIndex, e: Pick<SportsEvent, 'participants' | 'competition' | 'country' | 'discipline'> & { rawTitle?: string }): EventCrests | undefined {
  if (e.discipline !== 'football') {
    const sets = leagueSetsFor(index, e);
    if (e.participants.length !== 2 || !sets.length) return undefined;
    // Each side among the league sets left: one family only (its first set's logo); two families claiming it: neither.
    const [a, b] = e.participants.map((n) => {
      const found = sets.flatMap((s) => { const t = matchTeam(s, n); return t ? [{ family: s.family, file: t.file + plateFragment(t.plate) }] : []; });
      return found.length && found.every((f) => f.family === found[0]!.family) ? found[0]!.file : undefined;
    });
    return a || b ? { sides: [a && index.base + a, b && index.base + b] } : undefined;
  }
  if (e.discipline !== 'football') return undefined;
  const comp = matchCompetition(index, e.competition, { country: e.country });
  const ctx: CrestContext = comp ? { country: comp.country || e.country, state: comp.state || undefined, level: comp.level >= 0 ? comp.level : undefined } : { country: e.country };
  const out: EventCrests = {};
  if (comp) out.comp = index.base + comp.file;
  if (e.participants.length === 2) {
    let a = matchTeam(index, e.participants[0]!, ctx);
    let b = matchTeam(index, e.participants[1]!, ctx);
    if (!ctx.country) {
      if (!a && b?.country) a = matchTeam(index, e.participants[0]!, { country: b.country });
      if (!b && a?.country) b = matchTeam(index, e.participants[1]!, { country: a.country });
    }
    if (a || b) out.sides = [a && index.base + a.file, b && index.base + b.file];
  }
  return out.comp || out.sides ? out : undefined;
}

/** The bundled logo of each football-data competition (by its code): the owner's files come first, as for teams. */
const FD_COMP_KEYS: Readonly<Record<string, string>> = {
  BSA: 'L:BRA:0', PPL: 'L:POR:0', PL: 'L:ENG:0', ELC: 'L:ENG:1', PD: 'L:ESP:0', SA: 'L:ITA:0', BL1: 'L:GER:0', FL1: 'L:FRA:0', DED: 'L:NED:0',
  CL: 'UCL', EC: 'i:euro', WC: 'i:wc',
};
/** A covered competition's logo: the bundled one, else football-data's emblem (`fallback`). */
export function competitionLogo(index: CrestIndex | undefined, code: string, fallback?: string): string | undefined {
  const key = FD_COMP_KEYS[code];
  const c = key && index ? index.comps.find((x) => x.key === key) : undefined;
  return c ? index!.base + c.file : fallback;
}
