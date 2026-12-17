import type { Channel } from './types';
import type { CanonicalCategory } from './organize';
import { canonicalCategory } from './organize';
import { channelLanguage } from './catalog';
import { variantQuality, type VariantQuality } from './variants';

/**
 * Automatic custom-group rules. A rule's criteria are combined with AND; rules are evaluated in
 * priority order (array order) and each channel goes to the FIRST enabled rule it matches.
 * Matching is plain text (no user regular expressions): "contains" and "starts with", accent- and
 * case-insensitive.
 */
export type RuleField = 'nameContains' | 'nameStartsWith' | 'country' | 'language' | 'category' | 'quality' | 'groupContains';
export const RULE_FIELDS: readonly RuleField[] = ['nameContains', 'nameStartsWith', 'country', 'language', 'category', 'quality', 'groupContains'];

export interface RuleCriterion { field: RuleField; value: string }

export interface GroupRule {
  id: string;
  name: string;
  enabled: boolean;
  criteria: RuleCriterion[];
  /** Custom group that receives matching channels. */
  targetGroupId: string;
}

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

type Compiled = { targetGroupId: string; tests: ((c: Channel, ctx: Ctx) => boolean)[] };
interface Ctx { name?: string; group?: string; lang?: string | null; quality?: VariantQuality | null; cat?: CanonicalCategory }

const nameOf = (c: Channel, x: Ctx) => (x.name ??= fold(c.name));
const groupOf = (c: Channel, x: Ctx) => (x.group ??= fold(c.group));
const langOf = (c: Channel, x: Ctx) => (x.lang === undefined ? (x.lang = channelLanguage(c)?.code ?? null) : x.lang);
const qualityOf = (c: Channel, x: Ctx) => (x.quality === undefined ? (x.quality = variantQuality(c.name).quality ?? null) : x.quality);
const catOf = (c: Channel, x: Ctx) => (x.cat ??= c.category ?? canonicalCategory(c.group, c.name));

function compileCriterion({ field, value }: RuleCriterion): ((c: Channel, x: Ctx) => boolean) | undefined {
  const v = fold(value);
  if (!v) return undefined;
  switch (field) {
    case 'nameContains': return (c, x) => nameOf(c, x).includes(v);
    case 'nameStartsWith': return (c, x) => nameOf(c, x).startsWith(v);
    case 'groupContains': return (c, x) => groupOf(c, x).includes(v);
    case 'country': { const up = v.toUpperCase(); return (c) => c.country === up; }
    case 'language': return (c, x) => langOf(c, x) === v;
    case 'category': return (c, x) => catOf(c, x) === v;
    case 'quality': { const up = value.trim().toUpperCase(); return (c, x) => qualityOf(c, x) === up; }
    default: return undefined;
  }
}

/** True when a rule can match anything (enabled, has a target and at least one valid criterion). */
export function isRuleActive(r: GroupRule): boolean {
  return r.enabled && !!r.targetGroupId && r.criteria.some((c) => !!compileCriterion(c));
}

export function compileRules(rules: readonly GroupRule[]): Compiled[] {
  const out: Compiled[] = [];
  for (const r of rules) {
    if (!r.enabled || !r.targetGroupId) continue;
    const tests = r.criteria.map(compileCriterion);
    // An invalid (empty) criterion makes the rule inactive rather than "match everything".
    if (!tests.length || tests.some((t) => !t)) continue;
    out.push({ targetGroupId: r.targetGroupId, tests: tests as Compiled['tests'] });
  }
  return out;
}

/** Custom group id → channel keys matched by rules, in channel-list order. */
export function evaluateRules(channels: readonly Channel[], rules: readonly GroupRule[]): Map<string, string[]> {
  const compiled = compileRules(rules);
  const out = new Map<string, string[]>();
  if (!compiled.length) return out;
  for (const c of channels) {
    const ctx: Ctx = {};
    for (const r of compiled) {
      if (r.tests.every((t) => t(c, ctx))) {
        const list = out.get(r.targetGroupId);
        if (list) list.push(c.key); else out.set(r.targetGroupId, [c.key]);
        break;
      }
    }
  }
  return out;
}

/** Suggested rules users can add (never active until added). `group` is a message id the UI localises. */
export interface RuleTemplate { id: string; group: 'sports' | 'portugal' | 'news' | 'uhd' | 'kids'; criteria: RuleCriterion[] }
export const RULE_TEMPLATES: readonly RuleTemplate[] = [
  { id: 'sport-name', group: 'sports', criteria: [{ field: 'nameContains', value: 'sport' }] },
  { id: 'country-pt', group: 'portugal', criteria: [{ field: 'country', value: 'PT' }] },
  { id: 'news', group: 'news', criteria: [{ field: 'category', value: 'news' }] },
  { id: 'uhd', group: 'uhd', criteria: [{ field: 'quality', value: '4K' }] },
  { id: 'kids', group: 'kids', criteria: [{ field: 'category', value: 'kids' }] },
];

/** Defensive parse (storage/backup). Invalid rules are dropped. */
export function sanitizeRules(data: unknown): GroupRule[] {
  if (!Array.isArray(data)) return [];
  const out: GroupRule[] = [];
  for (const r of data.slice(0, 500)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.targetGroupId !== 'string' || !Array.isArray(o.criteria)) continue;
    const criteria = (o.criteria as unknown[]).filter((c): c is RuleCriterion => !!c && typeof c === 'object'
      && RULE_FIELDS.includes((c as RuleCriterion).field) && typeof (c as RuleCriterion).value === 'string' && (c as RuleCriterion).value.length <= 200)
      .slice(0, 20).map((c) => ({ field: c.field, value: c.value }));
    out.push({ id: o.id.slice(0, 64), name: typeof o.name === 'string' ? o.name.slice(0, 120) : '', enabled: o.enabled === true, criteria, targetGroupId: o.targetGroupId.slice(0, 64) });
  }
  return out;
}
