import { describe, expect, it } from 'vitest';
import {
  categoryLanguage, collapseLanguageVersions, collapseLanguageVersionsSteps, defaultVersion, detectLanguageVersion, parseTitleVersion, versionDefaultRank, versionTitleKey,
  xtreamSeriesToMedia, xtreamVodToMedia, type MediaItem,
} from '../src';

const now = new Date('2026-12-29T12:00:00Z');
const parse = (t: string) => parseTitleVersion(t, now);
const movie = (id: string, title: string, extra: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'movie', title, year: 0, genres: [], synopsis: '', sourceId: 's1', url: `http://x/${id}.mp4`, ...extra });
const collapse = (items: MediaItem[]) => collapseLanguageVersions(items, { now });

describe('parseTitleVersion: the tag a provider wrote', () => {
  it.each([
    ['Filme (Dublado)', 'dub'], ['Filme (Dublada)', 'dub'], ['Filme (Legendado)', 'sub'], ['Série (Legendada)', 'sub'],
    ['Filme [DUAL]', 'dual'], ['Filme - LEG', 'sub'], ['Filme DUB', 'dub'], ['Filme (Nacional)', 'national'], ['Filme (Original)', 'original'],
    ['Filme [Dual Áudio]', 'dual'], ['Filme 4K Dublado', 'dub'], ['Filme Dublado 4K', 'dub'], ['Filme (Leg.)', 'sub'], ['Filme (L)', 'sub'],
    ['Filme [PT-BR]', 'dub'], ['Filme (Dobrado)', 'dub'], ['Filme (Doblado)', 'dub'], ['Filme (Subtitulado)', 'sub'], ['Filme [VOSE]', 'sub'],
    ['Filme (Dublado e Legendado)', 'dual'], ['Filme (Dub/Leg)', 'dual'], ['Filme [MULTI]', 'dual'], ['Filme Dual Áudio', 'dual'],
    ['Filme - Nacional', 'national'], ['Filme | Dual Audio', 'dual'], ['Filme (Áudio Original)', 'original'], ['Filme (V.O.)', 'original'],
    ['[DUB] Filme', 'dub'], ['Filme (Legendado PT-BR)', 'sub'], ['Filme Legendado (2019)', 'sub'], ['Filme (2019) Dublado', 'dub'],
    ['Filme (2019) [4K] (Dublado)', 'dub'], ['Filme - 4K - Dublado', 'dub'], ['Filme LEGENDADO', 'sub'],
  ])('%s → %s', (title, lang) => {
    const r = parse(title);
    expect(r.lang).toBe(lang);
    expect(r.base).toBe(title.startsWith('Série') ? 'Série' : 'Filme');
  });

  it('keeps titles that only look like tags', () => {
    expect(parse('Dual')).toEqual({ base: 'Dual', lang: 'unknown' }); // a film called "Dual"
    expect(parse('Pecado Original')).toEqual({ base: 'Pecado Original', lang: 'unknown' });
    expect(parse('Parque Nacional')).toEqual({ base: 'Parque Nacional', lang: 'unknown' });
    expect(parse('Peg Leg')).toEqual({ base: 'Peg Leg', lang: 'unknown' }); // short codes only in capitals
    expect(parse('Dual (Dublado)')).toMatchObject({ base: 'Dual', lang: 'dub' });
    expect(parse('Pecado Original (Legendado)')).toMatchObject({ base: 'Pecado Original', lang: 'sub' });
    expect(parse('Filme (Director\'s Cut) (Dublado)')).toMatchObject({ base: 'Filme (Director\'s Cut)', lang: 'dub' });
  });

  it('a quality is a claim kept beside the version, never a version', () => {
    expect(parse('Filme 4K')).toEqual({ base: 'Filme', lang: 'unknown', quality: '4K' });
    expect(parse('Filme FHD (Legendado)')).toEqual({ base: 'Filme', lang: 'sub', quality: 'FHD' });
    expect(parse('Filme [1080p] [HEVC] [Dual Áudio]')).toEqual({ base: 'Filme', lang: 'dual', quality: 'FHD' });
    expect(parse('Filme UHD HDR Dublado')).toMatchObject({ base: 'Filme', lang: 'dub', quality: '4K' });
  });

  it('numbers that are part of the name stay; a trailing year goes', () => {
    expect(parse('Filme 2 (Dublado)').base).toBe('Filme 2');
    expect(parse('Filme II - LEG').base).toBe('Filme II');
    expect(parse('Filme: Parte 1 (Dublado)').base).toBe('Filme: Parte 1');
    expect(parse('2012 (Dublado)').base).toBe('2012');
    expect(parse('Blade Runner 2049 (Legendado)').base).toBe('Blade Runner 2049');
    expect(parse('Halloween (2018)')).toEqual({ base: 'Halloween', lang: 'unknown' });
    expect(parse('Halloween - 1978 (Legendado)')).toMatchObject({ base: 'Halloween', lang: 'sub' });
  });

  it('knows the language of a dub when the word says it', () => {
    expect(parse('Filme (Dublado)').dubLang).toBe('pt');
    expect(parse('Filme [PT]').dubLang).toBe('pt');
    expect(parse('Película (Doblada)').dubLang).toBe('es');
    expect(parse('Movie (Dubbed)').dubLang).toBeUndefined();
  });
});

describe('categoryLanguage / detectLanguageVersion', () => {
  it('reads categories that name one language', () => {
    expect(categoryLanguage('Filmes Legendados')).toEqual({ lang: 'sub' });
    expect(categoryLanguage('FILMES | DUBLADOS')).toEqual({ lang: 'dub', dubLang: 'pt' });
    expect(categoryLanguage('Séries Dubladas')).toEqual({ lang: 'dub', dubLang: 'pt' });
    expect(categoryLanguage('Filmes Dual Áudio')).toEqual({ lang: 'dual' });
    expect(categoryLanguage('Cinema Nacional')).toEqual({ lang: 'national' });
    expect(categoryLanguage('Lançamentos 4K Dublado')).toEqual({ lang: 'dub', dubLang: 'pt' });
  });
  it('a mixed or unrelated category says nothing', () => {
    expect(categoryLanguage('Dublados e Legendados')).toBeUndefined();
    expect(categoryLanguage('Netflix Originals')).toBeUndefined();
    expect(categoryLanguage('Ação')).toBeUndefined();
    expect(categoryLanguage('Filmes 4K')).toBeUndefined();
  });
  it('the title wins over the category; disagreeing categories say nothing', () => {
    expect(detectLanguageVersion({ title: 'Filme (Legendado)', genres: ['Filmes Dublados'] })).toMatchObject({ lang: 'sub', from: 'title' });
    expect(detectLanguageVersion({ title: 'Filme', genres: ['Ação', 'Filmes Legendados'] })).toMatchObject({ lang: 'sub', from: 'category', base: 'Filme' });
    expect(detectLanguageVersion({ title: 'Filme', genres: ['Filmes Legendados', 'Filmes Dublados'] })).toMatchObject({ lang: 'unknown' });
    expect(detectLanguageVersion({ title: 'Filme', genres: ['Ação'] }).from).toBeUndefined();
  });
});

describe('versionTitleKey', () => {
  it('ignores accents, case and punctuation but keeps numbers', () => {
    expect(versionTitleKey('Missão: Impossível')).toBe(versionTitleKey('missao impossivel'));
    expect(versionTitleKey('Velozes & Furiosos')).toBe(versionTitleKey('Velozes e Furiosos'));
    expect(versionTitleKey('Filme 2')).not.toBe(versionTitleKey('Filme'));
    expect(versionTitleKey('Filme II')).not.toBe(versionTitleKey('Filme 2'));
  });
});

describe('collapseLanguageVersions', () => {
  it('gathers the versions of one title into one item, in the place of the first', () => {
    const items = [
      movie('a', 'Outro'),
      movie('d', 'Filme (Dublado)', { year: 2019 }),
      movie('x', 'Mais um'),
      movie('l', 'Filme (Legendado)', { year: 2019, poster: 'http://p/l.jpg', rating: '★ 7.1', synopsis: 'Plot' }),
      movie('u', 'Filme [DUAL]', { year: 2019 }),
    ];
    const out = collapse(items);
    expect(out.map((m) => m.id)).toEqual(['a', 'l', 'x']);
    const t = out[1]!;
    expect(t).toMatchObject({ title: 'Filme', year: 2019, poster: 'http://p/l.jpg', rating: '★ 7.1', synopsis: 'Plot', url: 'http://x/l.mp4' });
    expect(t.versions!.map((v) => `${v.item.id}:${v.lang}`)).toEqual(['d:dub', 'l:sub', 'u:dual']);
    expect(t.versionKey).toBe('movie:filme:y2019');
    // Untouched items keep their identity.
    expect(out[0]).toBe(items[0]);
  });

  it('completes the best version with what the others have, and unites their categories', () => {
    const out = collapse([
      movie('d', 'Filme (Dublado)', { genres: ['Filmes Dublados'], durationSec: 6000, credits: 'A, B' }),
      movie('l', 'Filme (Legendado)', { genres: ['Filmes Legendados', 'Drama'], poster: 'http://p/l.jpg' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'l', poster: 'http://p/l.jpg', durationSec: 6000, credits: 'A, B' });
    expect(out[0]!.genres).toEqual(['Filmes Legendados', 'Drama', 'Filmes Dublados']);
  });

  it('reads versions from categories when the titles are equal', () => {
    const out = collapse([movie('d', 'Filme', { genres: ['Lançamentos Dublados'] }), movie('l', 'Filme', { genres: ['Lançamentos Legendados'] })]);
    expect(out).toHaveLength(1);
    expect(out[0]!.versions!.map((v) => v.lang)).toEqual(['dub', 'sub']);
  });

  it('never merges different films', () => {
    const remakes = collapse([movie('a', 'Halloween (Dublado)', { year: 1978 }), movie('b', 'Halloween (Legendado)', { year: 2018 })]);
    expect(remakes).toHaveLength(2);
    const sequels = collapse([movie('a', 'Filme (Dublado)'), movie('b', 'Filme 2 (Legendado)'), movie('c', 'Filme II (Legendado)')]);
    expect(sequels).toHaveLength(3);
    const parts = collapse([movie('a', 'Filme: Parte 1 (Dublado)'), movie('b', 'Filme: Parte 2 (Legendado)')]);
    expect(parts).toHaveLength(2);
    const unknownYear = collapse([movie('a', 'Filme (Dublado)', { year: 2019 }), movie('b', 'Filme (Legendado)')]);
    expect(unknownYear).toHaveLength(2);
    const otherSource = collapse([movie('a', 'Filme (Dublado)'), movie('b', 'Filme (Legendado)', { sourceId: 's2' })]);
    expect(otherSource).toHaveLength(2);
    const otherKind = collapse([movie('a', 'Filme (Dublado)'), { ...movie('b', 'Filme (Legendado)'), kind: 'series' }]);
    expect(otherKind).toHaveLength(2);
  });

  it('uses TMDB ids when both versions have them', () => {
    const differ = collapse([movie('a', 'Filme (Dublado)', { tmdbId: '1' }), movie('b', 'Filme (Legendado)', { tmdbId: '2' })]);
    expect(differ).toHaveLength(2);
    const same = collapse([movie('a', 'Filme (Dublado)', { tmdbId: '7', year: 2019 }), movie('b', 'Filme (Legendado)', { tmdbId: '7' })]);
    expect(same).toHaveLength(1);
    expect(same[0]).toMatchObject({ year: 2019, versionKey: 'movie:filme:tmdb7' });
    // Without an id of its own, an entry joins the only TMDB title of its year…
    const joins = collapse([movie('a', 'Filme (Dublado)', { tmdbId: '7', year: 2019 }), movie('b', 'Filme (Legendado)', { year: 2019 })]);
    expect(joins).toHaveLength(1);
    // …but not when two TMDB titles share the year (which one would it be?).
    const ambiguous = collapse([
      movie('a', 'Filme (Dublado)', { tmdbId: '7', year: 2019 }), movie('b', 'Filme (Dublado)', { tmdbId: '8', year: 2019 }), movie('c', 'Filme (Legendado)', { year: 2019 }),
    ]);
    expect(ambiguous).toHaveLength(3);
  });

  it('needs two different language tags, one of them said', () => {
    expect(collapse([movie('a', 'Filme'), movie('b', 'Filme')])).toHaveLength(2); // plain duplicates stay as they are
    expect(collapse([movie('a', 'Filme (Dublado)'), movie('b', 'Filme (Dublado)')])).toHaveLength(2);
    expect(collapse([movie('a', 'Filme 4K Dublado'), movie('b', 'Filme Dublado')])).toHaveLength(2); // quality only
    const withUntagged = collapse([movie('a', 'Filme'), movie('b', 'Filme (Legendado)')]);
    expect(withUntagged).toHaveLength(1);
    expect(withUntagged[0]!.versions!.map((v) => v.lang)).toEqual(['sub', 'unknown']);
  });

  it('keeps quality versions of a language inside the title, higher quality first', () => {
    const out = collapse([movie('a', 'Filme Dublado'), movie('b', 'Filme 4K Dublado'), movie('c', 'Filme (Legendado)')]);
    expect(out).toHaveLength(1);
    expect(out[0]!.versions!.map((v) => [v.item.id, v.lang, v.quality ?? ''])).toEqual([['b', 'dub', '4K'], ['a', 'dub', ''], ['c', 'sub', '']]);
  });

  it('keeps partitions apart (adult entries never join other ones)', () => {
    const items = [movie('a', 'Filme (Dublado)', { genres: ['XXX'] }), movie('b', 'Filme (Legendado)')];
    expect(collapseLanguageVersions(items, { now, partition: (m) => (m.genres.includes('XXX') ? 'adult' : '') })).toHaveLength(2);
  });

  it('groups series and is idempotent', () => {
    const items: MediaItem[] = [
      { id: 'xtseries:1', kind: 'series', title: 'Série (Dublada)', year: 2020, genres: [], synopsis: '', sourceId: 's1' },
      { id: 'xtseries:2', kind: 'series', title: 'Série (Legendada)', year: 2020, genres: [], synopsis: '', sourceId: 's1' },
    ];
    const once = collapse(items);
    expect(once).toHaveLength(1);
    expect(once[0]!.title).toBe('Série');
    expect(collapse(once)).toEqual(once);
    const single = items.slice(0, 1);
    expect(collapse(single)).toBe(single);
  });

  it('returns the same array when nothing is grouped', () => {
    const items = [movie('a', 'Um'), movie('b', 'Dois (Dublado)')];
    expect(collapse(items)).toBe(items);
  });

  it('stays fast on a large catalogue', () => {
    const items: MediaItem[] = [];
    for (let i = 0; i < 20_000; i++) items.push(movie(`m${i}`, `Título ${i % 9000} ${i % 3 ? '(Dublado)' : '(Legendado)'}`, { year: 2000 + (i % 20) }));
    const t0 = performance.now();
    const out = collapse(items);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(out.length).toBeLessThan(items.length);
  });

  it('reads each title once: a new snapshot of the same catalogue gives the same titles, faster', () => {
    const make = () => {
      const items: MediaItem[] = [];
      for (let i = 0; i < 20_000; i++) items.push(movie(`n${i}`, `Obra ${i % 7000} ${i % 3 ? '(Dublado)' : '[DUAL]'}`, { year: 1990 + (i % 30), genres: [`Filmes ${i % 40}`] }));
      return items;
    };
    const t0 = performance.now();
    const first = collapse(make());
    const firstMs = performance.now() - t0;
    const t1 = performance.now();
    const again = collapse(make()); // new objects (a sync, a series' episodes arriving): the readings are kept
    const againMs = performance.now() - t1;
    const shape = (list: MediaItem[]) => list.map((m) => [m.id, m.title, m.versionKey, m.versions?.map((v) => `${v.item.id}:${v.lang}`).join(',')]);
    expect(shape(again)).toEqual(shape(first));
    expect(againMs).toBeLessThan(firstMs);
  });

  it('in steps (collapseLanguageVersionsSteps): the same catalogue, with pauses', () => {
    const items: MediaItem[] = [];
    for (let i = 0; i < 3000; i++) items.push(movie(`s${i}`, `Peça ${i % 1100} ${['(Dublado)', '(Legendado)', '[DUAL]', ''][i % 4]}`, { year: 2000 + (i % 3), genres: [`G${i % 9}`] }));
    const expected = collapse(items);
    for (const slice of [1, 13, 500]) {
      const steps = collapseLanguageVersionsSteps(items, { now }, slice);
      let pauses = 0;
      let r = steps.next();
      while (!r.done) { pauses++; r = steps.next(); }
      expect(pauses).toBeGreaterThan(0);
      expect(r.value.map((m) => [m.id, m.title, m.versions?.map((v) => v.item.id)])).toEqual(expected.map((m) => [m.id, m.title, m.versions?.map((v) => v.item.id)]));
    }
    const none = [movie('a', 'Um'), movie('b', 'Dois')];
    const r = collapseLanguageVersionsSteps(none, { now }, 1);
    let x = r.next();
    while (!x.done) x = r.next();
    expect(x.value).toBe(none);
  });

  it('a remembered reading follows the year: a year tag counts only up to the current year', () => {
    const items = [movie('a', 'Filme 2027 (Dublado)'), movie('b', 'Filme 2027 (Legendado)')];
    const in2026 = collapseLanguageVersions(items, { now });
    expect(in2026[0]!.title).toBe('Filme 2027'); // not a year yet: part of the title
    const in2027 = collapseLanguageVersions(items, { now: new Date('2027-06-01T12:00:00Z') });
    expect(in2027[0]!.title).toBe('Filme');
    expect(collapseLanguageVersions(items, { now })[0]!.title).toBe('Filme 2027');
  });

  it('the same title in other categories is read with its own categories', () => {
    const items = [movie('a', 'Filme', { genres: ['Filmes Dublados'] }), movie('b', 'Filme', { genres: ['Filmes Legendados'] }), movie('c', 'Filme', { genres: ['Filmes Legendados'] })];
    const out = collapse(items);
    expect(out[0]!.versions!.map((v) => `${v.item.id}:${v.lang}`)).toEqual(['a:dub', 'b:sub', 'c:sub']);
    expect(categoryLanguage('Filmes Legendados')).toEqual({ lang: 'sub' });
    expect(categoryLanguage('Filmes Legendados')).toEqual({ lang: 'sub' });
  });
});

describe('default version', () => {
  const v = (lang: 'dub' | 'sub' | 'dual' | 'original' | 'national' | 'unknown', dubLang?: 'pt' | 'es') => ({ lang, ...(dubLang ? { dubLang } : {}) });
  it('Dublado for Portuguese viewers, else dual audio, else subtitled', () => {
    expect(defaultVersion([v('sub'), v('dual'), v('dub', 'pt')], 'pt-BR')).toEqual(v('dub', 'pt'));
    expect(defaultVersion([v('sub'), v('dual'), v('dub', 'pt')], 'pt-PT')).toEqual(v('dub', 'pt'));
    expect(defaultVersion([v('sub'), v('dual'), v('dub', 'pt')], 'en')).toEqual(v('dual'));
    expect(defaultVersion([v('sub'), v('dub', 'pt')], 'en')).toEqual(v('sub'));
    expect(defaultVersion([v('unknown'), v('national')], 'en')).toEqual(v('national'));
    expect(defaultVersion([v('sub'), v('dub', 'es')], 'es')).toEqual(v('dub', 'es'));
    expect(defaultVersion([v('sub'), v('dub', 'pt')], 'es')).toEqual(v('sub'));
    expect(versionDefaultRank(v('dub'), 'pt-PT')).toBe(0);
    expect(defaultVersion([], 'pt-PT')).toBeUndefined();
  });
});

describe('Xtream lists carry the TMDB id when the panel sends it', () => {
  const creds = { server: 'http://p.example', username: 'u', password: 'p' };
  it('reads tmdb / tmdb_id and ignores empty values', () => {
    const [a, b, c] = xtreamVodToMedia(creds, [
      { stream_id: 1, name: 'A', tmdb: '550' }, { stream_id: 2, name: 'B', tmdb_id: 603 }, { stream_id: 3, name: 'C', tmdb: '0' },
    ], []);
    expect(a!.tmdbId).toBe('550');
    expect(b!.tmdbId).toBe('603');
    expect('tmdbId' in c!).toBe(false);
    const [s] = xtreamSeriesToMedia([{ series_id: 9, name: 'S', tmdb: 1399 }], []);
    expect(s!.tmdbId).toBe('1399');
  });
});
