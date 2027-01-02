import { teamNameKey } from './sportsNames';

/**
 * Official football data from football-data.org (API v4, free plan) for the Sports hub: pure parsing, states, scores,
 * the matching of a provider's guide listing to an official fixture, and a crest index of the covered leagues' teams.
 *
 * It only ENRICHES events the hub built from the viewer's own guide (kick-off, score, state, competition, crests): the
 * games are still watched on the viewer's own channels, and nothing here adds a channel or a stream. The API key stays
 * in the Android shell (FootballDataClient.kt); the page asks for a date range or a competition's teams, nothing else.
 *
 * Shapes relied on (checked against the live API, free plan, January 2027):
 *   GET /v4/matches?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD → { filters, resultSet, matches: [{ id, utcDate, status,
 *     matchday, stage, group, competition: { code, name, emblem }, area: { code }, homeTeam / awayTeam: { id, name,
 *     shortName, tla, crest }, score: { winner, duration, fullTime: { home, away }, halfTime, regularTime?, extraTime?,
 *     penalties? } }] }. The period may not exceed 10 days ("Specified period must not exceed 10 days.") and dateTo is
 *     not included (a one-day range dateFrom = dateTo lists nothing).
 *   GET /v4/competitions/{code}/teams → { competition, teams: [{ id, name, shortName, tla, crest, area: { code } … }] }
 *     (the shell keeps only those fields).
 * Statuses: SCHEDULED, TIMED, IN_PLAY, PAUSED (half-time), FINISHED, AWARDED, POSTPONED, SUSPENDED, CANCELLED. The free
 * plan has no minute of play, and its scores and schedules are delayed.
 */

/** The attribution the API's terms require wherever its data is shown (verbatim). */
export const FD_ATTRIBUTION = 'Football data provided by the Football-Data.org API';

/** The free plan's competitions (TIER_ONE), with the country their clubs play in (ISO, as the bundled crests use). */
export const FD_COMPETITIONS: Readonly<Record<string, { name: string; country?: string }>> = {
  BSA: { name: 'Campeonato Brasileiro Série A', country: 'BR' },
  PPL: { name: 'Primeira Liga', country: 'PT' },
  PL: { name: 'Premier League', country: 'GB' },
  ELC: { name: 'Championship', country: 'GB' },
  PD: { name: 'Primera Division', country: 'ES' },
  SA: { name: 'Serie A', country: 'IT' },
  BL1: { name: 'Bundesliga', country: 'DE' },
  FL1: { name: 'Ligue 1', country: 'FR' },
  DED: { name: 'Eredivisie', country: 'NL' },
  CL: { name: 'UEFA Champions League' },
  EC: { name: 'European Championship' },
  WC: { name: 'FIFA World Cup' },
};
export const FD_COMPETITION_CODES: readonly string[] = Object.keys(FD_COMPETITIONS);

/** football-data's area codes (FIFA-like) → ISO country codes (England, Scotland, Wales: GB, as the bundled crests). */
const AREA_ISO: Readonly<Record<string, string>> = {
  POR: 'PT', ENG: 'GB', SCO: 'GB', WAL: 'GB', NIR: 'GB', ESP: 'ES', ITA: 'IT', GER: 'DE', FRA: 'FR', NED: 'NL', BRA: 'BR', BEL: 'BE',
  TUR: 'TR', AUT: 'AT', SUI: 'CH', CZE: 'CZ', UKR: 'UA', GRE: 'GR', CRO: 'HR', SRB: 'RS', DEN: 'DK', NOR: 'NO', SWE: 'SE', POL: 'PL',
  CYP: 'CY', AZE: 'AZ', KAZ: 'KZ', SVK: 'SK', SVN: 'SI', HUN: 'HU', ROU: 'RO', BUL: 'BG', ISR: 'IL', RUS: 'RU', IRL: 'IE', MON: 'MC',
  ARG: 'AR', URU: 'UY', MEX: 'MX', USA: 'US',
};
export const fdAreaCountry = (code: string | undefined): string | undefined => (code ? AREA_ISO[code.toUpperCase()] : undefined);

export type FdStatus = 'SCHEDULED' | 'TIMED' | 'IN_PLAY' | 'PAUSED' | 'FINISHED' | 'AWARDED' | 'POSTPONED' | 'SUSPENDED' | 'CANCELLED';
/** The hub's view of a status: on now, half-time, over, or not played as planned. */
export type FdState = 'scheduled' | 'live' | 'halftime' | 'finished' | 'postponed' | 'suspended' | 'cancelled';

export interface FdTeam {
  id: number; name: string; shortName?: string; tla?: string; crest?: string;
  /** Its country (ISO), from its own area or its match's. */
  country?: string;
  /** The covered competitions whose team lists have it (crest index only). */
  comps?: string[];
}
export interface FdScore { home: number; away: number }
export interface FdMatch {
  id: number;
  /** Kick-off (epoch ms, from the API's UTC date). */
  kickoff: number;
  status: FdStatus;
  state: FdState;
  competition: { code: string; name: string; emblem?: string };
  matchday?: number;
  stage?: string;
  group?: string;
  home: FdTeam;
  away: FdTeam;
  /** The result so far (regular time and extra time), when the match has one. */
  score?: FdScore;
  /** A penalty shoot-out's own result. */
  penalties?: FdScore;
}

const STATUSES: ReadonlySet<string> = new Set(['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED', 'FINISHED', 'AWARDED', 'POSTPONED', 'SUSPENDED', 'CANCELLED']);

export function fdState(status: FdStatus): FdState {
  switch (status) {
    case 'IN_PLAY': return 'live';
    case 'PAUSED': return 'halftime';
    case 'FINISHED': case 'AWARDED': return 'finished';
    case 'POSTPONED': return 'postponed';
    case 'SUSPENDED': return 'suspended';
    case 'CANCELLED': return 'cancelled';
    default: return 'scheduled';
  }
}

/** States whose score is worth showing (the match has started). */
export const fdHasScore = (s: FdState): boolean => s === 'live' || s === 'halftime' || s === 'finished' || s === 'suspended';

const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);
const str = (v: unknown, max = 120): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : undefined);
/** Crests and emblems: https only, from the API's crest host. */
const crestUrl = (v: unknown): string | undefined => {
  const s = str(v, 300);
  return s && /^https:\/\/crests\.football-data\.org\/[\w./-]+\.(?:png|svg|gif|jpe?g|webp)$/i.test(s) ? s : undefined;
};

function team(v: unknown, area?: string): FdTeam | undefined {
  const t = obj(v);
  const id = int(t?.id);
  const name = str(t?.name);
  if (!t || id === undefined || !name) return undefined;
  const shortName = str(t.shortName), tla = str(t.tla, 5)?.toUpperCase(), crest = crestUrl(t.crest);
  const country = fdAreaCountry(str(obj(t.area)?.code, 5) ?? area);
  return { id, name, ...(shortName ? { shortName } : {}), ...(tla && /^[A-Z0-9]{2,5}$/.test(tla) ? { tla } : {}), ...(crest ? { crest } : {}), ...(country ? { country } : {}) };
}

const pair = (v: unknown): FdScore | undefined => {
  const o = obj(v);
  const home = int(o?.home), away = int(o?.away);
  return home !== undefined && away !== undefined ? { home, away } : undefined;
};

/** The score to show: the full-time result without a shoot-out's goals (regular + extra time when the API gives them). */
function scoreOf(s: Record<string, unknown> | undefined): { score?: FdScore; penalties?: FdScore } {
  if (!s) return {};
  const full = pair(s.fullTime), regular = pair(s.regularTime), extra = pair(s.extraTime), pens = pair(s.penalties);
  if (s.duration === 'PENALTY_SHOOTOUT' && regular) {
    const score = extra ? { home: regular.home + extra.home, away: regular.away + extra.away } : regular;
    return { score, ...(pens ? { penalties: pens } : {}) };
  }
  if (s.duration === 'PENALTY_SHOOTOUT' && full && pens) {
    // The full time result counts the shoot-out's goals: take them off.
    return { score: { home: Math.max(0, full.home - pens.home), away: Math.max(0, full.away - pens.away) }, penalties: pens };
  }
  return full ? { score: full } : {};
}

/** One match from the API, or undefined when it lacks what the hub needs (ids, kick-off, both teams, a known status). */
export function parseFdMatch(v: unknown): FdMatch | undefined {
  const m = obj(v);
  if (!m) return undefined;
  const id = int(m.id);
  const kickoff = typeof m.utcDate === 'string' ? Date.parse(m.utcDate) : NaN;
  const status = typeof m.status === 'string' && STATUSES.has(m.status) ? m.status as FdStatus : undefined;
  const c = obj(m.competition);
  const code = str(c?.code, 8);
  const area = str(obj(m.area)?.code, 5);
  const home = team(m.homeTeam, area), away = team(m.awayTeam, area);
  if (id === undefined || !Number.isFinite(kickoff) || !status || !code || !home || !away) return undefined;
  const state = fdState(status);
  const { score, penalties } = scoreOf(obj(m.score));
  const emblem = crestUrl(c?.emblem);
  const matchday = int(m.matchday), stage = str(m.stage, 40), group = str(m.group, 40);
  return {
    id, kickoff, status, state,
    competition: { code, name: str(c?.name) ?? FD_COMPETITIONS[code]?.name ?? code, ...(emblem ? { emblem } : {}) },
    ...(matchday ? { matchday } : {}), ...(stage ? { stage } : {}), ...(group ? { group } : {}),
    home, away,
    ...(score && fdHasScore(state) ? { score } : {}), ...(penalties && fdHasScore(state) ? { penalties } : {}),
  };
}

/** The matches of a /matches (or /competitions/{code}/matches) answer; anything malformed is left out. */
export function parseFdMatches(json: unknown): FdMatch[] {
  const list = obj(json)?.matches;
  if (!Array.isArray(list)) return [];
  const out: FdMatch[] = [];
  for (const v of list.slice(0, 2000)) { const m = parseFdMatch(v); if (m) out.push(m); }
  return out.sort((a, b) => a.kickoff - b.kickoff || a.id - b.id);
}

/** The teams of a /competitions/{code}/teams answer (the shell's compact form or the API's own). */
export function parseFdTeams(json: unknown): { code?: string; teams: FdTeam[] } {
  const o = obj(json);
  const list = o?.teams;
  const code = str(obj(o?.competition)?.code, 8);
  const teams: FdTeam[] = [];
  if (Array.isArray(list)) for (const v of list.slice(0, 200)) { const t = team(v); if (t) teams.push(t); }
  return { ...(code ? { code } : {}), teams };
}

/** "2–1" (an en dash, as sports pages write scores). */
export const formatFdScore = (s: FdScore): string => `${s.home}–${s.away}`;

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/**
 * The one request's period: yesterday to a week ahead (the viewer's days). The API does not include dateTo, so it is the
 * day after: 9 days, under the 10-day limit.
 */
export function fdDateRange(now: number): { dateFrom: string; dateTo: string } {
  const d = new Date(now);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 8, 12);
  return { dateFrom: ymd(from), dateTo: ymd(to) };
}

// ---------------------------------------------------------------- matching a guide listing to a fixture

/** The guide's airing may start this far from the official kick-off (guides are often off, or start with the build-up). */
export const FD_MATCH_WINDOW = 3 * 3600_000;

/** Words after a shorter name that make another team (B side, youth, women's), not a longer spelling of the same one. */
const VARIANT = /^(?:b|c|ii|iii|sub|u|u\d{2}|f|w|fem|feminino|feminina|femenino|femenina|women|womens|reservas|reserves|juniores|juvenil|youth|academy|primavera|\d{1,2})$/;
/** A listing of a women's, youth or reserve game: never a first-team fixture of these leagues. */
const NOT_FIRST_TEAM = /\b(?:feminin[oa]|femenin[oa]|women'?s?|woman|ladies|frauen|femminile|feminine|sub-?\d{2}|u-?\d{2}|juniores|juvenil|youth|reservas|reserves|primavera|next gen)\b|\((?:f|fem)\)/i;

/** "Sporting Clube de Braga" and "Sporting Braga" alike: a key without joiners, for a second comparison. */
const loose = (key: string) => key.split(' ').filter((w) => !/^(?:de|da|do|dos|das|del|di|and|e|y|of|the)$/.test(w)).join(' ');

/** The matching keys of an official team: its name and short name (core teamNameKey), each also without joiners. */
export function fdTeamKeys(t: Pick<FdTeam, 'name' | 'shortName'>): string[] {
  const out = new Set<string>();
  for (const n of [t.name, t.shortName]) {
    if (!n) continue;
    const k = teamNameKey(n);
    if (k) { out.add(k); out.add(loose(k)); }
  }
  out.delete('');
  return [...out];
}

/**
 * How surely a guide's name is an official team: 2 the same team (the same key as its name or short name, the same
 * team in the app's crest index, or its three-letter code written as such — "COR"); 1 a shorter or longer spelling of
 * it ("Brighton" / "Brighton Hove", "Vasco" / "Vasco da Gama"), never a B / youth / women's side; 0 another team.
 */
export function fdSideAgreement(guideName: string, t: FdTeam, sameTeam?: (name: string, team: FdTeam) => boolean): 0 | 1 | 2 {
  const key = teamNameKey(guideName);
  if (!key) return 0;
  const keys = fdTeamKeys(t);
  if (keys.includes(key) || keys.includes(loose(key))) return 2;
  if (t.tla && guideName.trim() === t.tla) return 2;
  if (sameTeam?.(guideName, t)) return 2;
  for (const k of keys) {
    const [s, l] = key.length < k.length ? [key, k] : [k, key];
    if (s.length >= 4 && l.startsWith(`${s} `) && !l.slice(s.length + 1).split(' ').some((w) => VARIANT.test(w))) return 1;
  }
  return 0;
}

/** A women's, youth or reserve game by its competition, title or sides ("Liga BPI Feminina", "Sporting U23", "… (F)"). */
export function isNotFirstTeam(e: { competition?: string; rawTitle?: string; participants: readonly string[] }): boolean {
  return NOT_FIRST_TEAM.test(e.competition ?? '') || NOT_FIRST_TEAM.test(e.rawTitle ?? '') || e.participants.some((p) => NOT_FIRST_TEAM.test(p));
}

/** What matching needs of a Sports event. */
export interface FdEventLike {
  participants: readonly string[];
  start: number;
  sport: string;
  discipline: string;
  replay?: string;
  competition?: string;
  rawTitle?: string;
}

export interface FdFound { match: FdMatch; /** The guide names the away team first. */ swapped: boolean }

/** Matches sorted by kick-off (parseFdMatches' order) from `from` to `to`. */
function near(matches: readonly FdMatch[], from: number, to: number): FdMatch[] {
  let lo = 0, hi = matches.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (matches[mid]!.kickoff < from) lo = mid + 1; else hi = mid; }
  const out: FdMatch[] = [];
  for (let i = lo; i < matches.length && matches[i]!.kickoff <= to; i++) out.push(matches[i]!);
  return out;
}

export interface FdMatchOptions {
  /** The app's own team identity (the bundled crest index: "Inter de Milão" = "FC Internazionale Milano"). */
  sameTeam?: (name: string, team: FdTeam) => boolean;
  /** The kick-off may be this far from the guide's start, either way (default FD_MATCH_WINDOW). */
  window?: number;
  /** …or, instead, from `before` before the guide's start to `after` after it (a TV listing's kick-off). */
  before?: number;
  after?: number;
  /** The caller compares women's or youth games with their own kind (core listings.ts): not refused here. */
  anyTeam?: boolean;
}

/**
 * The official fixture a guide listing is, or undefined. Conservative — no match is better than a wrong one:
 *  - football listings only (not futsal, not a sport nobody named), with two sides; never a replay, highlights or a
 *    delayed broadcast (an old game replayed must not take a live score), never a women's, youth or reserve game;
 *  - the same two teams, in either order: one side the same team (fdSideAgreement 2), the other the same or a shorter /
 *    longer spelling of it;
 *  - the official kick-off within ±3 h of the guide's start;
 *  - one candidate only: two fixtures that fit equally well give none.
 * `matches` must be in kick-off order (parseFdMatches).
 */
export function findFdMatch(e: FdEventLike, matches: readonly FdMatch[], opts: FdMatchOptions = {}): FdFound | undefined {
  if (e.sport !== 'football' || e.discipline !== 'football' || e.participants.length !== 2 || e.replay) return undefined;
  if (!opts.anyTeam && isNotFirstTeam(e)) return undefined;
  const [a, b] = e.participants as [string, string];
  let best: FdFound | undefined, bestScore = 0, tie = false;
  const window = opts.window ?? FD_MATCH_WINDOW;
  for (const m of near(matches, e.start - (opts.before ?? window), e.start + (opts.after ?? window))) {
    for (const swapped of [false, true]) {
      const x = fdSideAgreement(a, swapped ? m.away : m.home, opts.sameTeam);
      const y = fdSideAgreement(b, swapped ? m.home : m.away, opts.sameTeam);
      if (!x || !y || (x < 2 && y < 2)) continue;
      const score = x + y;
      if (score > bestScore) { best = { match: m, swapped }; bestScore = score; tie = false; }
      else if (score === bestScore && best?.match !== m) tie = true;
    }
  }
  return tie ? undefined : best;
}

// ---------------------------------------------------------------- crests of the covered leagues' teams

export interface FdTeamIndex {
  /** Teams by the keys of their name and short name (fdTeamKeys), and by their three-letter code ("tla:COR"). */
  byKey: Map<string, FdTeam[]>;
  size: number;
}

/** The index of every team of the covered competitions (by competition code); a team in two competitions once, with both. */
export function buildFdTeamIndex(lists: Readonly<Record<string, readonly FdTeam[]>>): FdTeamIndex {
  const byId = new Map<number, FdTeam>();
  for (const [code, list] of Object.entries(lists)) {
    for (const t of list) {
      if (!t.crest) continue;
      const known = byId.get(t.id);
      if (known) { if (!known.comps!.includes(code)) known.comps!.push(code); } else byId.set(t.id, { ...t, comps: [code] });
    }
  }
  const byKey = new Map<string, FdTeam[]>();
  const add = (k: string, t: FdTeam) => { const l = byKey.get(k); if (!l) byKey.set(k, [t]); else if (!l.includes(t)) l.push(t); };
  for (const t of byId.values()) {
    for (const k of fdTeamKeys(t)) add(k, t);
    if (t.tla) add(`tla:${t.tla}`, t);
  }
  return { byKey, size: byId.size };
}

/** The index's team for a guide's name: one team with that key (or three-letter code written as such), else none. */
export function fdIndexTeam(index: FdTeamIndex, name: string): FdTeam | undefined {
  const key = teamNameKey(name);
  if (!key) return undefined;
  const found = new Set<FdTeam>([...(index.byKey.get(key) ?? []), ...(index.byKey.get(loose(key)) ?? [])]);
  if (!found.size && /^[A-Z]{3}$/.test(name.trim())) for (const t of index.byKey.get(`tla:${name.trim()}`) ?? []) found.add(t);
  return found.size === 1 ? [...found][0] : undefined;
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** The covered international competition a guide's competition name is (the domestic ones go by their country). */
export function fdInternationalCode(name: string | undefined): 'CL' | 'EC' | 'WC' | undefined {
  if (!name) return undefined;
  const f = fold(name);
  if (/\b(?:afc|caf|concacaf|asia\w*|africa\w*|ofc|women'?s?|feminin\w*|femenin\w*|youth|juvenil|sub-?\d{2}|u-?\d{2})\b/.test(f)) return undefined;
  if (/\b(?:uefa )?(?:champions league|liga dos campeoes|liga de campeones|ligue des champions)\b/.test(f)) return 'CL';
  if (/\b(?:euro \d{4}|uefa euro|campeonato europeu|eurocopa|european championship)\b/.test(f)) return 'EC';
  if (/\b(?:fifa world cup|world cup|copa do mundo|copa del mundo|copa mundial|mundial \d{4}|campeonato do mundo)\b/.test(f) && !/\b(?:club|clubes|clubs|qualif\w*|eliminatorias)\b/.test(f)) return 'WC';
  return undefined;
}

/**
 * The crests of a football listing's sides from the covered leagues' teams, for sides without a bundled crest. As strict
 * as the bundled set: a side takes a crest only when exactly one team has its name AND the context agrees — the event's
 * competition country is that team's, the event's competition is a covered international one whose list has the team,
 * or the other side is known (here or by `otherCountry`, the bundled set) to be of the same country. "Nacional x
 * Peñarol" (Uruguay) never takes CD Nacional's crest; "Nacional x Benfica" does.
 */
export function fdIndexCrests(index: FdTeamIndex, e: { participants: readonly string[]; discipline: string; country?: string; competition?: string },
  otherCountry: (name: string) => string | undefined = () => undefined): [string | undefined, string | undefined] | undefined {
  if (e.discipline !== 'football' || e.participants.length !== 2 || !index.size) return undefined;
  const code = fdInternationalCode(e.competition);
  const teams = e.participants.map((p) => fdIndexTeam(index, p));
  const out = teams.map((t, i) => {
    if (!t?.crest) return undefined;
    if (code) return t.comps?.includes(code) ? t.crest : undefined;
    if (!t.country) return undefined;
    const otherC = teams[1 - i]?.country ?? otherCountry(e.participants[1 - i]!);
    return (e.country ? e.country === t.country : otherC === t.country) ? t.crest : undefined;
  }) as [string | undefined, string | undefined];
  return out[0] || out[1] ? out : undefined;
}

// ---------------------------------------------------------------- standings and top scorers

export interface FdSeason { start?: string; end?: string; currentMatchday?: number }
export interface FdStandingRow {
  position: number;
  team: FdTeam;
  played: number; won: number; draw: number; lost: number;
  goalsFor: number; goalsAgainst: number; goalDifference: number;
  points: number;
  /** The last results, oldest first ("W", "D", "L"), when the API gives them (not on the free plan so far). */
  form?: ('W' | 'D' | 'L')[];
}
export interface FdTable {
  stage: string;
  /** The group of a competition played in groups ("GROUP_A"); none for a league or a single league phase. */
  group?: string;
  rows: FdStandingRow[];
}
export interface FdStandings { code: string; name: string; emblem?: string; season?: FdSeason; tables: FdTable[] }

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

function seasonOf(v: unknown): FdSeason | undefined {
  const s = obj(v);
  if (!s) return undefined;
  const start = str(s.startDate, 10), end = str(s.endDate, 10), currentMatchday = int(s.currentMatchday);
  return { ...(start ? { start } : {}), ...(end ? { end } : {}), ...(currentMatchday ? { currentMatchday } : {}) };
}

/** "2026/27" for a season over two years, "2026" for one within a year. */
export function fdSeasonLabel(s: FdSeason | undefined): string | undefined {
  const a = s?.start?.slice(0, 4), b = s?.end?.slice(0, 4);
  if (!a) return undefined;
  return b && b !== a ? `${a}/${b.slice(2)}` : a;
}

/** A group worth naming ("GROUP_A", "Group A"); a league's single table has none (the API may put "Matchday 18" there). */
const groupName = (g: string | undefined): string | undefined => (g && /^group[ _-]?[a-z0-9]{1,2}$/i.test(g.trim()) ? g.trim().toUpperCase().replace(/[ -]/g, '_') : undefined);

/** A /competitions/{code}/standings answer: the overall tables (not home / away), one per stage / group, in the API's order. */
export function parseFdStandings(json: unknown): FdStandings | undefined {
  const o = obj(json);
  const c = obj(o?.competition);
  const code = str(c?.code, 8);
  if (!o || !code || !Array.isArray(o.standings)) return undefined;
  const tables: FdTable[] = [];
  for (const v of o.standings.slice(0, 40)) {
    const s = obj(v);
    if (!s || (s.type !== undefined && s.type !== 'TOTAL') || !Array.isArray(s.table)) continue;
    const rows: FdStandingRow[] = [];
    for (const r of s.table.slice(0, 60)) {
      const x = obj(r);
      const t = team(x?.team);
      const position = int(x?.position);
      if (!x || !t || !position) continue;
      const form = typeof x.form === 'string' ? x.form.split(/[,\s]+/).filter((f): f is 'W' | 'D' | 'L' => f === 'W' || f === 'D' || f === 'L').slice(-5) : [];
      rows.push({
        position, team: t, played: num(x.playedGames), won: num(x.won), draw: num(x.draw), lost: num(x.lost),
        goalsFor: num(x.goalsFor), goalsAgainst: num(x.goalsAgainst), goalDifference: num(x.goalDifference), points: num(x.points),
        ...(form.length ? { form } : {}),
      });
    }
    if (!rows.length) continue;
    const group = groupName(str(s.group, 40));
    tables.push({ stage: str(s.stage, 40) ?? 'REGULAR_SEASON', ...(group ? { group } : {}), rows: rows.sort((a, b) => a.position - b.position) });
  }
  const emblem = crestUrl(c?.emblem), season = seasonOf(o.season);
  return { code, name: str(c?.name) ?? FD_COMPETITIONS[code]?.name ?? code, ...(emblem ? { emblem } : {}), ...(season ? { season } : {}), tables };
}

export interface FdScorer {
  rank: number;
  player: string;
  team: FdTeam;
  goals: number;
  assists?: number;
  penalties?: number;
  played?: number;
}
export interface FdScorers { code: string; name: string; emblem?: string; season?: FdSeason; scorers: FdScorer[] }

/** A /competitions/{code}/scorers answer; players with as many goals share a rank ("1, 2, 2, 4"). */
export function parseFdScorers(json: unknown): FdScorers | undefined {
  const o = obj(json);
  const c = obj(o?.competition);
  const code = str(c?.code, 8);
  if (!o || !code || !Array.isArray(o.scorers)) return undefined;
  const list: Omit<FdScorer, 'rank'>[] = [];
  for (const v of o.scorers.slice(0, 100)) {
    const x = obj(v);
    const player = str(obj(x?.player)?.name, 80);
    const t = team(x?.team);
    const goals = int(x?.goals);
    if (!x || !player || !t || goals === undefined) continue;
    const assists = int(x.assists), penalties = int(x.penalties), played = int(x.playedMatches);
    list.push({ player, team: t, goals, ...(assists !== undefined ? { assists } : {}), ...(penalties !== undefined ? { penalties } : {}), ...(played !== undefined ? { played } : {}) });
  }
  list.sort((a, b) => b.goals - a.goals);
  const scorers = list.map((s, i) => ({ ...s, rank: i > 0 && list[i - 1]!.goals === s.goals ? 0 : i + 1 }));
  for (let i = 1; i < scorers.length; i++) if (!scorers[i]!.rank) scorers[i]!.rank = scorers[i - 1]!.rank;
  const emblem = crestUrl(c?.emblem), season = seasonOf(o.season);
  return { code, name: str(c?.name) ?? FD_COMPETITIONS[code]?.name ?? code, ...(emblem ? { emblem } : {}), ...(season ? { season } : {}), scorers };
}

/** A team's place in a competition's standings ("3.º · 33 pts"), by team id; the first table that has it. */
export function fdStandingOf(s: FdStandings | undefined, teamId: number): FdStandingRow | undefined {
  for (const t of s?.tables ?? []) { const r = t.rows.find((x) => x.team.id === teamId); if (r) return r; }
  return undefined;
}

/**
 * What a position means, only where it is fixed by the competition's format (not by a season's UEFA / CONMEBOL places,
 * which change): promotion and its play-offs (Championship), relegation and its play-off, and the Champions League's
 * league phase (1–8 last 16, 9–24 knockout play-offs, 25–36 out). Applied only to a table of the expected size.
 */
export type FdZone = 'promotion' | 'promotionPlayoff' | 'relegationPlayoff' | 'relegation' | 'knockout' | 'knockoutPlayoff' | 'eliminated';
interface ZoneRule { size: number; stage?: string; zones: [from: number, to: number, zone: FdZone][] }
export const FD_ZONES: Readonly<Record<string, ZoneRule>> = {
  PL: { size: 20, zones: [[18, 20, 'relegation']] },
  PD: { size: 20, zones: [[18, 20, 'relegation']] },
  SA: { size: 20, zones: [[18, 20, 'relegation']] },
  BSA: { size: 20, zones: [[17, 20, 'relegation']] },
  BL1: { size: 18, zones: [[16, 16, 'relegationPlayoff'], [17, 18, 'relegation']] },
  FL1: { size: 18, zones: [[16, 16, 'relegationPlayoff'], [17, 18, 'relegation']] },
  PPL: { size: 18, zones: [[16, 16, 'relegationPlayoff'], [17, 18, 'relegation']] },
  DED: { size: 18, zones: [[16, 17, 'relegationPlayoff'], [18, 18, 'relegation']] },
  ELC: { size: 24, zones: [[1, 2, 'promotion'], [3, 6, 'promotionPlayoff'], [22, 24, 'relegation']] },
  CL: { size: 36, stage: 'LEAGUE_STAGE', zones: [[1, 8, 'knockout'], [9, 24, 'knockoutPlayoff'], [25, 36, 'eliminated']] },
};

/** The zone of a position in a competition's table, or undefined (no fixed meaning, another stage, or an unexpected size). */
export function fdZone(code: string, table: Pick<FdTable, 'stage' | 'rows' | 'group'>, position: number): FdZone | undefined {
  const rule = FD_ZONES[code];
  if (!rule || table.group || table.rows.length !== rule.size || (rule.stage ? table.stage !== rule.stage : table.stage !== 'REGULAR_SEASON')) return undefined;
  return rule.zones.find(([from, to]) => position >= from && position <= to)?.[2];
}

/** The zones a table shows, in order (its legend). */
export function fdZonesOf(code: string, table: Pick<FdTable, 'stage' | 'rows' | 'group'>): FdZone[] {
  const out: FdZone[] = [];
  for (const r of table.rows) { const z = fdZone(code, table, r.position); if (z && !out.includes(z)) out.push(z); }
  return out;
}

/** A table's columns, beyond position, crest and team (always shown). */
export type FdColumn = 'played' | 'won' | 'draw' | 'lost' | 'goalDifference' | 'points' | 'form';
/**
 * The columns that fit a table `width` CSS px wide: played and points always; won / drawn / lost from ~360 px (a phone
 * held upright); goal difference from ~460 px; the form (only when the table has it) from ~640 px. A phone's table never
 * scrolls sideways.
 */
export function fdTableColumns(width: number, hasForm = false): FdColumn[] {
  const out: FdColumn[] = ['played'];
  if (width >= 360) out.push('won', 'draw', 'lost');
  if (width >= 460) out.push('goalDifference');
  out.push('points');
  if (hasForm && width >= 640) out.push('form');
  return out;
}
