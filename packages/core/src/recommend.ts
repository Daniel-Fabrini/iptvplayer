/**
 * NEXUS local recommendation engine.
 *
 * Runs entirely on the device from the user's own viewing history: no network, no account, no
 * external AI service. It is a transparent heuristic (affinity × recency × time-of-day), and every
 * suggestion carries the reason that produced it. It must be presented as "suggestions based on
 * your viewing", never as a generative-AI feature.
 */

export interface ViewEvent {
  /** Channel key or media id. */
  itemId: string;
  kind: 'channel' | 'movie' | 'series';
  /** Category (channels) or genres (media). */
  tags: readonly string[];
  /** Epoch ms when viewing started. */
  at: number;
  /** Seconds watched. Very short views (zapping) count little. */
  watchedSec: number;
  /** 0..1 for VOD; undefined for live. */
  completion?: number;
}

export interface Candidate {
  id: string;
  kind: ViewEvent['kind'];
  title: string;
  tags: readonly string[];
  /** Live only: tags of what is on now (EPG category), boosts timely matches. */
  nowTags?: readonly string[];
}

export interface Recommendation {
  id: string;
  title: string;
  score: number;
  reason: string;
}

export interface RecommendOptions {
  now?: number;
  limit?: number;
  /** Half-life of interest decay. */
  halfLifeDays?: number;
  /** Exclude items finished (completion ≥ 0.9) — already seen. */
  excludeCompleted?: boolean;
}

const DAY = 86_400_000;
const norm = (t: string) => t.trim().toLowerCase();
export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night';
export function dayPart(at: number): DayPart {
  const h = new Date(at).getHours();
  return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'afternoon' : h >= 18 && h < 23 ? 'evening' : 'night';
}

/** Weight of one viewing event: engagement, damped by age. Zapping (< 30 s) is almost ignored. */
function weight(e: ViewEvent, now: number, halfLife: number): number {
  const engagement = e.watchedSec < 30 ? 0.05 : Math.min(1, Math.log10(1 + e.watchedSec / 60) / 2) + (e.completion ?? 0) * 0.5;
  const age = Math.max(0, now - e.at) / DAY;
  return engagement * 0.5 ** (age / halfLife);
}

export interface TasteProfile {
  tags: Map<string, number>;
  tagsByDayPart: Map<DayPart, Map<string, number>>;
  items: Map<string, number>;
  completed: Set<string>;
}

export function buildProfile(history: readonly ViewEvent[], now = Date.now(), halfLifeDays = 21): TasteProfile {
  const p: TasteProfile = { tags: new Map(), tagsByDayPart: new Map(), items: new Map(), completed: new Set() };
  for (const e of history) {
    const w = weight(e, now, halfLifeDays);
    p.items.set(e.itemId, (p.items.get(e.itemId) ?? 0) + w);
    if ((e.completion ?? 0) >= 0.9) p.completed.add(e.itemId);
    const part = dayPart(e.at);
    let byPart = p.tagsByDayPart.get(part);
    if (!byPart) p.tagsByDayPart.set(part, (byPart = new Map()));
    for (const raw of e.tags) {
      const t = norm(raw);
      if (!t) continue;
      p.tags.set(t, (p.tags.get(t) ?? 0) + w);
      byPart.set(t, (byPart.get(t) ?? 0) + w);
    }
  }
  return p;
}

const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0];

export function recommend(history: readonly ViewEvent[], candidates: readonly Candidate[], opts: RecommendOptions = {}): Recommendation[] {
  const steps = recommendSteps(history, candidates, opts, 0);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/**
 * `recommend` in steps, for a caller that spreads the work over idle moments (an app scoring a catalogue of tens of
 * thousands of titles without holding up its screen): it pauses (yields) after every `slice` candidates, and returns
 * the same recommendations. `slice` 0 never pauses.
 */
export function* recommendSteps(history: readonly ViewEvent[], candidates: readonly Candidate[], opts: RecommendOptions = {}, slice = 500): Generator<void, Recommendation[], void> {
  const now = opts.now ?? Date.now();
  let work = 0;
  const profile = buildProfile(history, now, opts.halfLifeDays ?? 21);
  if (profile.tags.size === 0) return []; // no history → no personalised claim (UI shows editorial/trending instead)
  const maxTag = Math.max(...profile.tags.values());
  const partTags = profile.tagsByDayPart.get(dayPart(now)) ?? new Map<string, number>();
  const maxPart = Math.max(0, ...partTags.values());
  const maxItem = Math.max(0, ...profile.items.values());

  const out: Recommendation[] = [];
  for (const c of candidates) {
    if (slice && ++work >= slice) { work = 0; yield; }
    if (opts.excludeCompleted !== false && profile.completed.has(c.id)) continue;
    const tags = c.tags.map(norm);
    let affinity = 0, bestTag = '';
    for (const t of tags) {
      const v = (profile.tags.get(t) ?? 0) / maxTag;
      if (v > affinity) { affinity = v; bestTag = t; }
    }
    const timely = maxPart ? Math.max(0, ...tags.map((t) => (partTags.get(t) ?? 0) / maxPart)) : 0;
    const familiar = maxItem ? (profile.items.get(c.id) ?? 0) / maxItem : 0;
    const onNow = c.nowTags?.some((t) => profile.tags.has(norm(t))) ? 1 : 0;
    const score = 0.5 * affinity + 0.2 * timely + 0.2 * familiar + 0.1 * onNow;
    if (score <= 0.05) continue;
    const reason = familiar >= 0.5 && c.kind === 'channel'
      ? 'You watch this often'
      : onNow
        ? `On now, and you like ${c.nowTags!.find((t) => profile.tags.has(norm(t)))}`
        : timely >= 0.5
          ? `You often watch ${bestTag || 'this'} in the ${dayPart(now)}`
          : `Because you watch ${bestTag}`;
    out.push({ id: c.id, title: c.title, score: Math.round(score * 1000) / 1000, reason });
  }
  return yield* firstSorted(out, opts.limit ?? 20, (a, b) => b.score - a.score || a.title.localeCompare(b.title), slice);
}

/**
 * `[...list].sort(order).slice(0, limit)` without sorting the whole list: a catalogue gives thousands of scored
 * titles and only the first few are shown. Kept in a short sorted list; an item enters only when it sorts strictly
 * before the last one kept, after the items it ties with (the order a stable sort gives).
 */
function* firstSorted<T>(list: readonly T[], limit: number, order: (a: T, b: T) => number, slice: number): Generator<void, T[], void> {
  if (limit <= 0) return [];
  const best: T[] = [];
  let work = 0;
  for (const x of list) {
    if (slice && ++work >= slice) { work = 0; yield; }
    if (best.length === limit && order(x, best[limit - 1]!) >= 0) continue;
    let i = best.length;
    while (i > 0 && order(x, best[i - 1]!) < 0) i--;
    best.splice(i, 0, x);
    if (best.length > limit) best.pop();
  }
  return best;
}

/** The single strongest interest, for UI copy ("Your favourite: Sports"). */
export function topInterest(history: readonly ViewEvent[], now = Date.now()): string | undefined {
  return top(buildProfile(history, now).tags)?.[0];
}
