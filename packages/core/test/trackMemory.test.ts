import { describe, expect, it } from 'vitest';
import { choiceOf, median, pickSubtitle, pickTrack, sanitizeSeriesTrackPrefs, sanitizeZapSamples, zapStats, type TrackOption } from '../src';

const audio: TrackOption[] = [
  { id: 0, language: 'en', label: 'English' },
  { id: 1, language: 'pt-BR', label: 'Português (Brasil)' },
  { id: 2, language: 'pt-PT', label: 'Português' },
  { id: 3, language: 'en', label: 'English · Commentary' },
];

describe('pickTrack', () => {
  it('prefers the exact language tag', () => expect(pickTrack(audio, { language: 'pt-PT' })).toBe(2));
  it('falls back to the base language', () => expect(pickTrack(audio, { language: 'pt' })).toBe(1));
  it('uses the label among tracks of the same language', () => expect(pickTrack(audio, { language: 'en', label: 'english · commentary' })).toBe(3));
  it('first of the language when the label is unknown', () => expect(pickTrack(audio, { language: 'en', label: 'Other' })).toBe(0));
  it('label only when there is no language', () => {
    expect(pickTrack([{ id: 5, label: 'Dub' }, { id: 6, label: 'Original' }], { label: 'original' })).toBe(6);
    expect(pickTrack([{ id: 5, label: 'Dub' }], { label: 'Original' })).toBeUndefined();
  });
  it('never applies an unavailable track', () => {
    expect(pickTrack(audio, { language: 'es' })).toBeUndefined();
    expect(pickTrack([], { language: 'en' })).toBeUndefined();
    expect(pickTrack(audio, undefined)).toBeUndefined();
    expect(pickTrack(audio, {})).toBeUndefined();
  });
});

describe('pickSubtitle', () => {
  it('off is a valid choice', () => expect(pickSubtitle(audio, { off: true })).toBe(-1));
  it('matches like audio', () => expect(pickSubtitle(audio, { language: 'pt-BR' })).toBe(1));
  it('no choice / no match → undefined (global prefs)', () => {
    expect(pickSubtitle(audio, undefined)).toBeUndefined();
    expect(pickSubtitle(audio, { language: 'fr' })).toBeUndefined();
  });
});

describe('choiceOf', () => {
  it('describes the selected track', () => expect(choiceOf(audio, 1)).toEqual({ language: 'pt-BR', label: 'Português (Brasil)' }));
  it('off for -1 / undefined', () => { expect(choiceOf(audio, -1)).toEqual({ off: true }); expect(choiceOf(audio, undefined)).toEqual({ off: true }); });
  it('undefined for an unknown id or a track with nothing to remember', () => {
    expect(choiceOf(audio, 42)).toBeUndefined();
    expect(choiceOf([{ id: 0, language: '???', label: ' ' }], 0)).toBeUndefined();
  });
});

describe('sanitizeSeriesTrackPrefs', () => {
  it('drops invalid entries and keeps the newest', () => {
    const out = sanitizeSeriesTrackPrefs({
      a: { audio: { language: 'en' }, updatedAt: 1 },
      b: { subtitle: { off: true }, updatedAt: 3 },
      c: { audio: { language: 'not a code!' }, updatedAt: 2 },
      d: 'x',
      e: { audio: { label: 'Original' }, subtitle: { language: 'pt' }, updatedAt: 2 },
    }, 2);
    expect(Object.keys(out)).toEqual(['b', 'e']);
    expect(out.e).toEqual({ audio: { label: 'Original' }, subtitle: { language: 'pt' }, updatedAt: 2 });
  });
  it('rejects non-objects', () => { expect(sanitizeSeriesTrackPrefs(null)).toEqual({}); expect(sanitizeSeriesTrackPrefs([1])).toEqual({}); });
});

describe('zap stats', () => {
  it('median of odd / even / empty', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
  it('sanitizes and bounds samples', () => {
    const s = sanitizeZapSamples([{ ms: 900, at: 1, engine: 'native', kind: 'zap' }, { ms: -1 }, { ms: 999_999 }, { ms: 1200.4, kind: 'start' }, null], 5);
    expect(s).toEqual([{ ms: 900, at: 1, engine: 'native', kind: 'zap' }, { ms: 1200, at: 0, engine: 'web', kind: 'start' }]);
    expect(sanitizeZapSamples(Array.from({ length: 30 }, (_, i) => ({ ms: i })), 20)).toHaveLength(20);
    expect(sanitizeZapSamples('x')).toEqual([]);
  });
  it('medians per kind', () => {
    expect(zapStats(sanitizeZapSamples([{ ms: 1000, kind: 'zap' }, { ms: 3000, kind: 'zap' }, { ms: 5000, kind: 'start' }])))
      .toEqual({ count: 3, medianMs: 3000, zapMedianMs: 2000, startMedianMs: 5000 });
    expect(zapStats([])).toEqual({ count: 0, medianMs: undefined, zapMedianMs: undefined, startMedianMs: undefined });
  });
});
