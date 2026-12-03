/**
 * Time-zone helpers for Matchday (and any screen that needs a calendar day in a given zone).
 * Instants are UTC epoch milliseconds; a "day" is a calendar date in an IANA zone. Offsets come from
 * Intl for the instant in question, so summer/winter time is always right; no fixed offsets.
 */

/** The device's IANA zone (e.g. "Europe/Lisbon"), or "UTC" when the platform does not say. */
export function deviceTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** IANA zones the platform knows (for a picker); falls back to a short list on old engines. */
export function supportedTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  try { if (intl.supportedValuesOf) return intl.supportedValuesOf('timeZone'); } catch { /* old engine */ }
  return ['UTC', 'Europe/Lisbon', 'Europe/London', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'America/Sao_Paulo', 'America/New_York', 'America/Mexico_City', 'America/Buenos_Aires', 'Africa/Luanda', 'Africa/Maputo', 'Atlantic/Azores', 'Atlantic/Madeira'];
}

const partsCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    partsCache.set(tz, f);
  }
  return f;
}

function wallClock(at: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(at)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour! === 24 ? 0 : p.hour!, mi: p.minute!, s: p.second! };
}

/** Offset of `tz` from UTC at instant `at`, in ms (Lisbon in summer: +3 600 000). */
export function zoneOffsetMs(at: number, tz: string): number {
  const w = wallClock(at, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(at / 1000) * 1000;
}

const pad = (n: number, l = 2) => String(n).padStart(l, '0');

/** Calendar date "YYYY-MM-DD" of instant `at` in `tz`. */
export function zonedYmd(at: number, tz: string): string {
  const w = wallClock(at, tz);
  return `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)}`;
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isYmd = (s: unknown): s is string => typeof s === 'string' && YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** "YYYY-MM-DD" plus `days` (calendar arithmetic, no zone involved). */
export function addDaysYmd(ymd: string, days: number): string {
  const m = YMD.exec(ymd);
  if (!m) throw new RangeError(`Invalid date: ${ymd}`);
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** UTC instant of local midnight starting `ymd` in `tz` (DST-safe: two-pass offset resolution). */
export function zonedMidnight(ymd: string, tz: string): number {
  const m = YMD.exec(ymd);
  if (!m) throw new RangeError(`Invalid date: ${ymd}`);
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  let t = wall - zoneOffsetMs(wall, tz);
  t = wall - zoneOffsetMs(t, tz);
  return t;
}

/** [start, end) of calendar day `ymd` in `tz`: 23, 24 or 25 hours long. */
export function zonedDayRange(ymd: string, tz: string): { from: number; to: number } {
  return { from: zonedMidnight(ymd, tz), to: zonedMidnight(addDaysYmd(ymd, 1), tz) };
}

/** UTC calendar dates touched by [from, to): what a provider that filters by UTC date must be asked for. */
export function utcDatesCovering(from: number, to: number): { first: string; last: string } {
  const d = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { first: d(from), last: d(Math.max(from, to - 1)) };
}
