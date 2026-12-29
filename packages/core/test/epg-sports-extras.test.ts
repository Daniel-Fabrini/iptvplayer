import { describe, expect, it } from 'vitest';
import { isSportsCategory, keepsProgrammeExtras, parseXmltv } from '../src';

const xml = (body: string) => `<?xml version="1.0"?><tv>${body}</tv>`;
const prog = (title: string, extra = '', category = '') =>
  `<programme start="20261228190000 +0000" stop="20261228210000 +0000" channel="c"><title>${title}</title>${category ? `<category>${category}</category>` : ''}${extra}</programme>`;

describe('programme image and live / replay flags (sports-like programmes only)', () => {
  it('keeps <icon>, <live/> and <previously-shown> on a sports listing', () => {
    const [p] = parseXmltv(xml(prog('Liga Mock: Mock FC Aurora vs Mock United', '<icon src="http://x/1.png"/><live/>', 'Futebol')));
    expect(p!.icon).toBe('http://x/1.png');
    expect(p!.live).toBe(true);
    expect(p!.rerun).toBeUndefined();
    const [r] = parseXmltv(xml(prog('Benfica vs Porto', '<previously-shown start="20261227"/>', 'Desporto')));
    expect(r!.rerun).toBe(true);
  });

  it('keeps them for an event-shaped title without a category', () => {
    const [p] = parseXmltv(xml(prog('Grande Prémio Mock — Qualificação', '<icon src="https://x/gp.jpg"/>')));
    expect(p!.icon).toBe('https://x/gp.jpg');
  });

  it('drops them on every other listing (the stored guide does not grow)', () => {
    const [p] = parseXmltv(xml(prog('Telejornal', '<icon src="http://x/news.png"/><previously-shown/>', 'News')));
    expect(p!.icon).toBeUndefined();
    expect(p!.rerun).toBeUndefined();
    expect('icon' in p!).toBe(false);
  });

  it('ignores icons that are not http(s)', () => {
    const [p] = parseXmltv(xml(prog('Benfica vs Porto', '<icon src="file:///etc/passwd"/>', 'Futebol')));
    expect(p!.icon).toBeUndefined();
  });

  it('sports categories in en / pt / es; others not', () => {
    for (const c of ['Sports', 'Sport', 'Sports event', 'Desporto', 'Deportes', 'Esportes', 'Futebol', 'Football/Soccer', 'Motorsport', 'MMA', 'Fútbol', 'Basquetebol']) expect(isSportsCategory(c), c).toBe(true);
    for (const c of ['Vôlei', 'Futsal', 'Lutas', 'Handebol', 'Natação', 'Hóquei', 'Beisebol', 'eSports']) expect(isSportsCategory(c), c).toBe(true);
    for (const c of ['News', 'Movie', 'Kids', 'Documentário', 'Transport', undefined]) expect(isSportsCategory(c), String(c)).toBe(false);
    expect(keepsProgrammeExtras(undefined, 'UFC 300: A vs B')).toBe(true);
    expect(keepsProgrammeExtras('Talk', 'Late Review')).toBe(false);
  });

  it('a sports listing keeps all its categories ("Esportes / Vôlei"); any other keeps its first one', () => {
    const [p] = parseXmltv(xml(prog('São José x Suzano', '<category>Vôlei</category><category>Esportes</category>', 'Esportes')));
    expect(p!.category).toBe('Esportes / Vôlei');
    const [n] = parseXmltv(xml(prog('Telejornal', '<category>Notícias</category>', 'Informação')));
    expect(n!.category).toBe('Informação');
  });
});
