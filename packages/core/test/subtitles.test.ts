import { describe, expect, it } from 'vitest';
import {
  BASE_SUBTITLE_LANGUAGES, formEncode, openSubtitlesCodes, rankSubtitles, srtToVtt, subtitleLanguages, subtitleQueryString,
  subtitleSearchParams, subtitleSearchTitle, type SubtitleResult,
} from '../src';

describe('subtitle languages', () => {
  it('maps app locales and Settings → Player codes to OpenSubtitles codes', () => {
    expect(openSubtitlesCodes('pt-BR')).toEqual(['pt-br']);
    expect(openSubtitlesCodes('pt-PT')).toEqual(['pt-pt']);
    expect(openSubtitlesCodes('en')).toEqual(['en']);
    expect(openSubtitlesCodes('es')).toEqual(['es']);
    expect(openSubtitlesCodes('en-GB')).toEqual(['en']);
    expect(openSubtitlesCodes('es-419')).toEqual(['es']);
    expect(openSubtitlesCodes('por', 'pt-PT')).toEqual(['pt-pt', 'pt-br']);
    expect(openSubtitlesCodes('eng')).toEqual(['en']);
    expect(openSubtitlesCodes('fr')).toEqual(['fr']);
    expect(openSubtitlesCodes('zh-TW')).toEqual(['zh-tw']);
    // No plain "pt" in OpenSubtitles: both variants, the app's own first.
    expect(openSubtitlesCodes('pt', 'pt-PT')).toEqual(['pt-pt', 'pt-br']);
    expect(openSubtitlesCodes('pt', 'pt-BR')).toEqual(['pt-br', 'pt-pt']);
    expect(openSubtitlesCodes('pt', 'en')).toEqual(['pt-br', 'pt-pt']);
    expect(openSubtitlesCodes('')).toEqual([]);
    expect(openSubtitlesCodes(undefined)).toEqual([]);
    expect(openSubtitlesCodes('klingon')).toEqual([]);
    expect(openSubtitlesCodes('xx')).toEqual([]); // not a code OpenSubtitles knows
  });

  it('orders the profile language, then the app language, then pt-br, pt-pt, en, es, without duplicates', () => {
    expect(BASE_SUBTITLE_LANGUAGES).toEqual(['pt-br', 'pt-pt', 'en', 'es']);
    expect(subtitleLanguages('', 'pt-PT')).toEqual(['pt-pt', 'pt-br', 'en', 'es']);
    expect(subtitleLanguages('', 'pt-BR')).toEqual(['pt-br', 'pt-pt', 'en', 'es']);
    expect(subtitleLanguages('', 'en')).toEqual(['en', 'pt-br', 'pt-pt', 'es']);
    expect(subtitleLanguages('es', 'pt-PT')).toEqual(['es', 'pt-pt', 'pt-br', 'en']);
    expect(subtitleLanguages('en-US', 'es')).toEqual(['en', 'es', 'pt-br', 'pt-pt']);
    expect(subtitleLanguages('fr', 'pt-BR')).toEqual(['fr', 'pt-br', 'pt-pt', 'en', 'es']);
    expect(subtitleLanguages('xx-invalid-tag', 'en')).toEqual(['en', 'pt-br', 'pt-pt', 'es']);
  });
});

describe('subtitle search parameters', () => {
  it('films: TMDB id first, then IMDb id, then the cleaned title and year', () => {
    expect(subtitleSearchParams({ kind: 'movie', title: 'Matrix (Dublado)', year: 1999, tmdbId: '603', imdbId: 'tt0133093' })).toEqual({ tmdb_id: '603', type: 'movie' });
    expect(subtitleSearchParams({ kind: 'movie', title: 'Matrix', year: 1999, imdbId: 'tt0133093' })).toEqual({ imdb_id: '133093', type: 'movie' });
    expect(subtitleSearchParams({ kind: 'movie', title: 'PT: Matrix (1999) [Dual Áudio] 1080p', year: 1999 })).toEqual({ query: 'matrix', type: 'movie', year: '1999' });
    expect(subtitleSearchParams({ kind: 'movie', title: 'Matrix - LEG', year: 0 })).toEqual({ query: 'matrix', type: 'movie' });
    expect(subtitleSearchParams({ kind: 'movie', title: '', year: 2000 })).toBeUndefined();
    // An invalid TMDB id is ignored, never sent.
    expect(subtitleSearchParams({ kind: 'movie', title: 'Matrix', tmdbId: 'abc' })).toEqual({ query: 'matrix', type: 'movie' });
  });

  it('episodes: the series TMDB id (or its cleaned title) with season and episode', () => {
    expect(subtitleSearchParams({ kind: 'episode', title: 'Série X (Legendado)', tmdbId: '1399', season: 1, episode: 2 }))
      .toEqual({ parent_tmdb_id: '1399', season_number: '1', episode_number: '2', type: 'episode' });
    expect(subtitleSearchParams({ kind: 'episode', title: '|BR| The Office [DUB]', season: 3, episode: 10 }))
      .toEqual({ query: 'the office', season_number: '3', episode_number: '10', type: 'episode' });
    expect(subtitleSearchParams({ kind: 'episode', title: 'Show', imdbId: '944947', season: 0, episode: 1 }))
      .toEqual({ parent_imdb_id: '944947', season_number: '0', episode_number: '1', type: 'episode' });
    expect(subtitleSearchParams({ kind: 'episode', title: 'Show', season: 1 })).toBeUndefined();
  });

  it('cleans provider titles without breaking real ones', () => {
    expect(subtitleSearchTitle('PT: Filme (Dublado)')).toBe('filme');
    expect(subtitleSearchTitle('CSI: Miami')).toBe('csi: miami');
    expect(subtitleSearchTitle('Up - Altas Aventuras')).toBe('up - altas aventuras');
  });
});

describe('subtitle query string', () => {
  it('puts parameters in alphabetical order, lower-cases values and writes spaces as "+"', () => {
    expect(subtitleQueryString({ type: 'movie', year: '1999', query: 'The Matrix' }, ['pt-br', 'pt-pt', 'en', 'es']))
      .toBe('languages=en,es,pt-br,pt-pt&query=the+matrix&type=movie&year=1999');
    expect(subtitleQueryString({ parent_tmdb_id: '1399', season_number: '1', episode_number: '2', type: 'episode' }, ['es', 'en']))
      .toBe('episode_number=2&languages=en,es&parent_tmdb_id=1399&season_number=1&type=episode');
    expect(subtitleQueryString({ tmdb_id: '603', type: 'movie' }, ['pt-pt', 'pt-pt', 'xx-yy'])).toBe('languages=pt-pt&tmdb_id=603&type=movie');
  });

  it('encodes like java.net.URLEncoder (the shell builds the same string)', () => {
    expect(formEncode("ocean's eleven (2001)!")).toBe('ocean%27s+eleven+%282001%29%21');
    expect(formEncode('amélie & co')).toBe('am%C3%A9lie+%26+co');
    expect(subtitleQueryString({ query: "Ocean's Eleven", type: 'movie' }, ['en'])).toBe('languages=en&query=ocean%27s+eleven&type=movie');
  });
});

describe('subtitle ranking', () => {
  const r = (fileId: number, language: string, downloads: number, extra: Partial<SubtitleResult> = {}): SubtitleResult => ({
    fileId, language, release: `rel${fileId}`, downloads, hearingImpaired: false, machineTranslated: false, ...extra,
  });

  it('language order first, then AI / machine translations last, then downloads, then not hearing impaired', () => {
    const ranked = rankSubtitles([
      r(1, 'en', 9000),
      r(2, 'pt-br', 10),
      r(3, 'pt-pt', 50),
      r(4, 'pt-br', 500, { hearingImpaired: true }),
      r(5, 'pt-br', 500),
      r(6, 'pt-br', 99_999, { machineTranslated: true }),
      r(7, 'fr', 1_000_000),
      r(5, 'pt-br', 500), // the same file twice
    ], ['pt-br', 'pt-pt', 'en', 'es']);
    expect(ranked.map((x) => x.fileId)).toEqual([5, 4, 2, 6, 3, 1, 7]);
  });

  it('compares languages case-insensitively (the API may answer "pt-BR")', () => {
    expect(rankSubtitles([r(1, 'en', 1), r(2, 'pt-BR', 1)], ['pt-br', 'en']).map((x) => x.fileId)).toEqual([2, 1]);
  });
});

describe('SubRip → WebVTT', () => {
  it('converts times, drops cue numbers and keeps the text', () => {
    const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:04,250\r\nOlá, <i>mundo</i>!\r\nSegunda linha\r\n\r\n2\r\n0:01:02,5 --> 0:01:03,75 X1:100 X2:200\r\n<font color="#ff0">Amarelo</font> & {\\an8}cima\r\n';
    expect(srtToVtt(srt)).toBe(
      'WEBVTT\n\n00:00:01.000 --> 00:00:04.250\nOlá, <i>mundo</i>!\nSegunda linha\n\n00:01:02.500 --> 00:01:03.750\nAmarelo &amp; cima\n',
    );
  });

  it('handles cues without blank lines between them and lone numbers in the text', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\n42\n<3 love\n';
    expect(srtToVtt(srt)).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA\n\n00:00:03.000 --> 00:00:04.000\n42\n&lt;3 love\n');
  });

  it('leaves WebVTT as it is and ignores text that is not a subtitle', () => {
    expect(srtToVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi\n');
    expect(srtToVtt('<html>not found</html>')).toBe('WEBVTT\n');
  });
});
