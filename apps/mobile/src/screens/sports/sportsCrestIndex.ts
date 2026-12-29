import { teamNameKey } from '@nexus/core';
import { competitionKey, type EventCrests, type SportsEvent } from './sportsModel';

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
 * The football set is used for football only. The NBA logos the owner supplied are a separate set ("basketball"), used
 * for basketball events only and by the same rules — no football club can take an NBA logo ("Orlando City" is not
 * "Orlando Magic", "Inter Miami" not "Miami Heat") and no basketball team a football crest. Their nicknames ("Lakers",
 * "Sixers", "OKC") are unique among them, so they need no context; a city alone with two teams ("Los Angeles") is no
 * team's name.
 */

/** index.json as the generator writes it. */
export interface CrestIndexData {
  v: number;
  /** [full name, short name, ISO country, division (0 = first, -1 = none), Brazilian state, file, aliases?]. */
  teams: ([string, string, string, number, string, string] | [string, string, string, number, string, string, string[]])[];
  /** [key, ISO country, division, state, file, ...names]. */
  comps: (string | number)[][];
  /** The NBA teams, in the form of `teams` (basketball events only). */
  basketball?: CrestIndexData['teams'];
}

export interface TeamEntry { full: string; short: string; country: string; level: number; state: string; file: string; fullKey: string; shortKey: string; aliasKeys: string[] }
export interface CompEntry { key: string; country: string; level: number; state: string; file: string; names: string[]; nameKeys: string[] }
/** One sport's teams. */
export interface TeamSet {
  teams: TeamEntry[];
  /** Teams by the key of their full or short name or an alias. */
  byKey: Map<string, TeamEntry[]>;
  /** Teams by the first word of their keys (longer namesakes). */
  byFirstWord: Map<string, TeamEntry[]>;
}
/** The football set (its teams at the top level) and the basketball one. */
export interface CrestIndex extends TeamSet {
  basketball: TeamSet;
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
    const [full, short, country, level, state, file, aliases] = row as [string, string, string, number, string, string, string[]?];
    if (typeof full !== 'string' || typeof file !== 'string') continue;
    const e: TeamEntry = {
      full, short: short || full, country: country || '', level: typeof level === 'number' ? level : -1, state: state || '', file,
      fullKey: teamNameKey(full), shortKey: teamNameKey(short || full), aliasKeys: (Array.isArray(aliases) ? aliases : []).map(teamNameKey).filter(Boolean),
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
  return { ...buildTeamSet(data.teams), basketball: buildTeamSet(data.basketball), comps, base };
}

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

/** The set of bundled crests for an event's sport (football, basketball), if there is one. */
export function teamSetFor(index: CrestIndex, discipline: SportsEvent['discipline']): TeamSet | undefined {
  return discipline === 'football' ? index : discipline === 'basketball' ? index.basketball : undefined;
}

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
 * then each side, then a side still unresolved again with the other side's country. Basketball: each side among the
 * NBA logos (no context needed; the competition logos are football's).
 */
export function eventCrests(index: CrestIndex, e: Pick<SportsEvent, 'participants' | 'competition' | 'country' | 'discipline'>): EventCrests | undefined {
  if (e.discipline === 'basketball') {
    if (e.participants.length !== 2 || !index.basketball.teams.length) return undefined;
    const [a, b] = e.participants.map((n) => matchTeam(index.basketball, n));
    return a || b ? { sides: [a && index.base + a.file, b && index.base + b.file] } : undefined;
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
