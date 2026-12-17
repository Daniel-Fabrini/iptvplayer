import { describe, expect, it } from 'vitest';
import { RULE_TEMPLATES, evaluateRules, isRuleActive, sanitizeRules, type Channel, type GroupRule } from '../src';

const ch = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({ key, name, epgId: '', group: 'Geral', url: `http://x/${key}`, ...extra });
const rule = (id: string, target: string, criteria: GroupRule['criteria'], enabled = true): GroupRule => ({ id, name: id, enabled, targetGroupId: target, criteria });

const list = [
  ch('1', 'Sport TV 1 HD', { country: 'PT', category: 'sports', group: 'PT | Desporto' }),
  ch('2', 'Eleven Sports 4K', { country: 'PT', category: 'sports' }),
  ch('3', 'RTP Notícias', { country: 'PT', category: 'news' }),
  ch('4', 'SporTV', { country: 'BR', category: 'sports', attrs: { 'tvg-language': 'Portuguese' } }),
  ch('5', 'BBC News', { country: 'GB', category: 'news' }),
];

describe('evaluateRules', () => {
  it('supports every criterion, accent/case-insensitive', () => {
    const one = (c: GroupRule['criteria'][number]) => evaluateRules(list, [rule('r', 'g', [c])]).get('g') ?? [];
    expect(one({ field: 'nameContains', value: 'SPORT' })).toEqual(['1', '2', '4']);
    expect(one({ field: 'nameStartsWith', value: 'rtp noticias' })).toEqual(['3']);
    expect(one({ field: 'country', value: 'pt' })).toEqual(['1', '2', '3']);
    expect(one({ field: 'language', value: 'en' })).toEqual(['5']);
    expect(one({ field: 'category', value: 'news' })).toEqual(['3', '5']);
    expect(one({ field: 'quality', value: '4K' })).toEqual(['2']);
    expect(one({ field: 'groupContains', value: 'desporto' })).toEqual(['1']);
  });
  it('combines criteria with AND', () => {
    const r = evaluateRules(list, [rule('r', 'g', [{ field: 'category', value: 'sports' }, { field: 'country', value: 'BR' }])]);
    expect(r.get('g')).toEqual(['4']);
  });
  it('first matching rule wins (priority order); disabled and empty rules never match', () => {
    const rules = [
      rule('off', 'x', [{ field: 'country', value: 'PT' }], false),
      rule('empty', 'y', [{ field: 'nameContains', value: '  ' }]),
      rule('sport', 'sport', [{ field: 'category', value: 'sports' }]),
      rule('pt', 'pt', [{ field: 'country', value: 'PT' }]),
    ];
    const r = evaluateRules(list, rules);
    expect(r.get('sport')).toEqual(['1', '2', '4']);
    expect(r.get('pt')).toEqual(['3']);
    expect(r.has('x') || r.has('y')).toBe(false);
    expect(isRuleActive(rules[1]!)).toBe(false);
  });
  it('templates are valid rules', () => {
    for (const t of RULE_TEMPLATES) expect(isRuleActive(rule(t.id, 'g', t.criteria))).toBe(true);
  });
  it('evaluates 20 000 channels quickly', () => {
    const big = Array.from({ length: 20_000 }, (_, i) => ch(`k${i}`, `${['Sport', 'News', 'Movie', 'Kids'][i % 4]} Channel ${i} ${['HD', 'FHD', '4K', ''][i % 4]}`, { country: ['PT', 'BR', 'ES'][i % 3], group: `Group ${i % 50}` }));
    const rules = [
      rule('a', 'a', [{ field: 'nameContains', value: 'sport' }, { field: 'country', value: 'PT' }]),
      rule('b', 'b', [{ field: 'quality', value: '4K' }]),
      rule('c', 'c', [{ field: 'category', value: 'news' }]),
      rule('d', 'd', [{ field: 'language', value: 'es' }]),
      rule('e', 'e', [{ field: 'groupContains', value: 'group 1' }]),
    ];
    const t0 = performance.now();
    const r = evaluateRules(big, rules);
    const ms = performance.now() - t0;
    expect(r.get('a')!.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(500);
  });
});

describe('sanitizeRules', () => {
  it('drops invalid entries and fields', () => {
    const r = sanitizeRules([null, { id: 'a', targetGroupId: 'g', enabled: true, name: 'A', criteria: [{ field: 'bogus', value: 'x' }, { field: 'country', value: 'PT' }] }, { id: 1 }]);
    expect(r).toEqual([{ id: 'a', name: 'A', enabled: true, targetGroupId: 'g', criteria: [{ field: 'country', value: 'PT' }] }]);
    expect(sanitizeRules('x')).toEqual([]);
  });
});
