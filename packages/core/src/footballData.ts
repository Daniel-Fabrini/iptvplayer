/**
 * football-data.org v4 adapter (https://docs.football-data.org/general/v4/match.html).
 * The adapter never holds the API token: `get` is a transport supplied by the app that adds it
 * (the Android shell's /__nexus/sports proxy with the token from the Keystore, or a relay that
 * keeps the token on a server). Everything the provider does not send stays undefined: no score
 * before kick-off, no events or statistics unless the plan includes them.
 */
import type { SportsMatch, SportsMatchEvent, SportsProvider, SportsScore, MatchStatus } from './sports';
import { addDaysYmd, utcDatesCovering } from './sportsTime';

export type SportsApiErrorKind = 'no_key' | 'auth' | 'restricted' | 'rate_limit' | 'not_found' | 'bad_request' | 'server' | 'bad_response';

export class SportsApiError extends Error {
  constructor(readonly kind: SportsApiErrorKind, readonly status?: number, readonly retryAfterSec?: number) {
    super(`Sports data request failed (${kind}${status ? `, HTTP ${status}` : ''})`);
    this.name = 'SportsApiError';
  }
}

export interface FootballDataOptions {
  /** GET a path relative to the API version root, e.g. "/matches?dateFrom=2026-12-03&dateTo=2026-12-04". */
  get: (path: string, signal?: AbortSignal) => Promise<Response>;
}

export const FOOTBALL_DATA_ATTRIBUTION = 'Football data provided by the Football-Data.org API';
export const FOOTBALL_DATA_PREFIX = 'fd:';

const STATUS: Record<string, MatchStatus> = {
  SCHEDULED: 'scheduled', TIMED: 'scheduled',
  IN_PLAY: 'live', LIVE: 'live', PAUSED: 'halftime',
  EXTRA_TIME: 'extra_time', PENALTY_SHOOTOUT: 'penalties',
  FINISHED: 'finished', AWARDED: 'awarded',
  SUSPENDED: 'suspended', POSTPONED: 'postponed', CANCELLED: 'cancelled',
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const idOf = (v: unknown): string | undefined => { const n = num(v); return n !== undefined ? String(n) : str(v); };

function pair(v: unknown): SportsScore | undefined {
  const o = obj(v);
  const home = num(o?.home), away = num(o?.away);
  return home !== undefined && away !== undefined ? { home, away } : undefined;
}

function team(v: unknown): SportsMatch['home'] | undefined {
  const o = obj(v);
  const id = idOf(o?.id);
  const name = str(o?.name) ?? '';
  // Knock-out fixtures can list an opponent as unknown (null id/name): keep the match, empty name.
  return { id: id ?? '', name, short: str(o?.shortName) ?? str(o?.tla) ?? name, ...(str(o?.tla) ? { tla: str(o?.tla) } : {}), ...(str(o?.crest) ? { crest: str(o?.crest) } : {}) };
}

function stats(v: unknown): Record<string, number> | undefined {
  const o = obj(v);
  if (!o) return undefined;
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(o)) { const n = num(x); if (n !== undefined && /^[a-z_]{1,40}$/.test(k)) out[k] = n; }
  return Object.keys(out).length ? out : undefined;
}

function events(raw: Json, homeId: string): SportsMatchEvent[] | undefined {
  const out: SportsMatchEvent[] = [];
  const side = (t: unknown): 'home' | 'away' => (idOf(obj(t)?.id) === homeId ? 'home' : 'away');
  for (const g of Array.isArray(raw.goals) ? raw.goals : []) {
    const o = obj(g); const minute = num(o?.minute);
    if (!o || minute === undefined) continue;
    const kind = o.type === 'OWN' ? 'own_goal' : o.type === 'PENALTY' ? 'penalty_goal' : 'goal';
    out.push({ minute, ...(num(o.injuryTime) ? { injuryTime: num(o.injuryTime) } : {}), kind, side: side(o.team), ...(str(obj(o.scorer)?.name) ? { player: str(obj(o.scorer)?.name) } : {}), ...(str(obj(o.assist)?.name) ? { detail: str(obj(o.assist)?.name) } : {}) });
  }
  for (const b of Array.isArray(raw.bookings) ? raw.bookings : []) {
    const o = obj(b); const minute = num(o?.minute);
    if (!o || minute === undefined) continue;
    const kind = o.card === 'RED' ? 'red' : o.card === 'YELLOW_RED' ? 'second_yellow' : 'yellow';
    out.push({ minute, kind, side: side(o.team), ...(str(obj(o.player)?.name) ? { player: str(obj(o.player)?.name) } : {}) });
  }
  for (const s of Array.isArray(raw.substitutions) ? raw.substitutions : []) {
    const o = obj(s); const minute = num(o?.minute);
    if (!o || minute === undefined) continue;
    out.push({ minute, kind: 'substitution', side: side(o.team), ...(str(obj(o.playerIn)?.name) ? { player: str(obj(o.playerIn)?.name) } : {}), ...(str(obj(o.playerOut)?.name) ? { detail: str(obj(o.playerOut)?.name) } : {}) });
  }
  return out.length ? out.sort((a, b) => a.minute - b.minute || (a.injuryTime ?? 0) - (b.injuryTime ?? 0)) : undefined;
}

/** One football-data.org match → SportsMatch; undefined when it lacks an id, a valid time or a known status. */
export function mapFootballDataMatch(v: unknown): SportsMatch | undefined {
  const raw = obj(v);
  if (!raw) return undefined;
  const pid = idOf(raw.id);
  const start = typeof raw.utcDate === 'string' ? Date.parse(raw.utcDate) : NaN;
  const status = STATUS[String(raw.status)];
  const home = team(raw.homeTeam), away = team(raw.awayTeam);
  if (!pid || !Number.isFinite(start) || !status || !home || !away) return undefined;
  const comp = obj(raw.competition), area = obj(raw.area), score = obj(raw.score);
  const played = status !== 'scheduled' && status !== 'delayed' && status !== 'postponed' && status !== 'cancelled';
  const full = played ? pair(score?.fullTime) : undefined;
  const half = played ? pair(score?.halfTime) : undefined;
  const pens = pair(score?.penalties);
  const minute = num(raw.minute), injury = num(raw.injuryTime);
  const updated = typeof raw.lastUpdated === 'string' ? Date.parse(raw.lastUpdated) : NaN;
  const ev = events(raw, home.id);
  const hs = stats(obj(raw.homeTeam)?.statistics), as = stats(obj(raw.awayTeam)?.statistics);
  return {
    id: `${FOOTBALL_DATA_PREFIX}${pid}`,
    provider: 'football-data',
    sport: 'football',
    competition: {
      id: idOf(comp?.id) ?? str(comp?.code) ?? 'unknown',
      name: str(comp?.name) ?? '',
      ...(str(comp?.code) ? { code: str(comp?.code) } : {}),
      ...(str(comp?.emblem) ? { emblem: str(comp?.emblem) } : {}),
      ...(str(area?.name) ? { country: str(area?.name) } : {}),
      ...(str(area?.code) ? { countryCode: str(area?.code) } : {}),
    },
    home, away, start, status,
    ...(full ? { score: full } : {}),
    ...(half ? { halfTime: half } : {}),
    ...(pens ? { penalties: pens } : {}),
    ...(played && minute !== undefined ? { minute } : {}),
    ...(played && injury ? { injuryTime: injury } : {}),
    ...(str(raw.stage) ? { stage: str(raw.stage) } : {}),
    ...(num(raw.matchday) !== undefined ? { matchday: num(raw.matchday) } : {}),
    ...(str(raw.venue) ? { venue: str(raw.venue) } : {}),
    ...(Number.isFinite(updated) ? { lastUpdated: updated } : {}),
    ...(ev ? { events: ev } : {}),
    ...(hs && as ? { statistics: { home: hs, away: as } } : {}),
    broadcasters: [],
    demo: false,
  };
}

async function readJson(res: Response): Promise<Json> {
  if (!res.ok) {
    if (res.headers.get('X-Nexus-Error') === 'NoSportsKey') throw new SportsApiError('no_key', res.status);
    const retry = Number(res.headers.get('Retry-After') ?? res.headers.get('X-RequestCounter-Reset'));
    const kind: SportsApiErrorKind = res.status === 401 ? 'auth' : res.status === 403 ? 'restricted' : res.status === 404 ? 'not_found'
      : res.status === 429 ? 'rate_limit' : res.status === 400 ? 'bad_request' : 'server';
    throw new SportsApiError(kind, res.status, Number.isFinite(retry) && retry > 0 ? retry : undefined);
  }
  try { const j = obj(await res.json()); if (j) return j; } catch { /* fall through */ }
  throw new SportsApiError('bad_response', res.status);
}

export class FootballDataProvider implements SportsProvider {
  readonly id = 'football-data';
  readonly demo = false;
  readonly attribution = FOOTBALL_DATA_ATTRIBUTION;
  constructor(private readonly opts: FootballDataOptions) {}

  async matches({ from, to }: { from: number; to: number }, opts: { signal?: AbortSignal } = {}): Promise<SportsMatch[]> {
    const { first, last } = utcDatesCovering(from, to);
    // The API filters by UTC date; ask one extra day (dateTo's inclusivity is not documented) and trim locally.
    const json = await readJson(await this.opts.get(`/matches?dateFrom=${first}&dateTo=${addDaysYmd(last, 1)}`, opts.signal));
    const list = Array.isArray(json.matches) ? json.matches : [];
    const seen = new Set<string>();
    const out: SportsMatch[] = [];
    for (const raw of list) {
      const m = mapFootballDataMatch(raw);
      if (!m || m.start < from || m.start >= to || seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    return out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  }

  async match(id: string, opts: { signal?: AbortSignal } = {}): Promise<SportsMatch | undefined> {
    if (!id.startsWith(FOOTBALL_DATA_PREFIX)) return undefined;
    const pid = id.slice(FOOTBALL_DATA_PREFIX.length);
    if (!/^\d{1,12}$/.test(pid)) return undefined;
    try {
      return mapFootballDataMatch(await readJson(await this.opts.get(`/matches/${pid}`, opts.signal)));
    } catch (e) {
      if (e instanceof SportsApiError && e.kind === 'not_found') return undefined;
      throw e;
    }
  }
}
