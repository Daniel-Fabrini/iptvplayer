import type { Channel, MediaItem } from '@nexus/core';
import { matchRank, suggest } from './searchSuggestions';

const ch = (name: string): Channel => ({ key: name, epgId: '', name, group: 'G', url: 'u' });
const mv = (title: string, kind: MediaItem['kind'] = 'movie'): MediaItem => ({ id: title, kind, title, year: 2020, genres: [], synopsis: '' });

describe('search suggestions', () => {
  it('ranks start > word start > inside, accent and case insensitive', () => {
    expect(matchRank('Notícias 24', 'noti')).toBe(0);
    expect(matchRank('RTP Notícias', 'noti')).toBe(1);
    expect(matchRank('Anotições', 'noti')).toBe(2);
    expect(matchRank('Sport', 'noti')).toBe(-1);
  });

  it('mixes channels, films and series (best first), capped at six', () => {
    const r = suggest('star', {
      channels: ['Star Channel', 'Mega Star', 'Star Life', 'Star Crime', 'Star Movies', 'Star Comedy', 'Star Kids', 'Rockstar'].map(ch),
      media: [mv('Star Wars'), mv('A Star Is Born'), mv('Stargate', 'series')],
    });
    expect(r).toHaveLength(6);
    expect(r.slice(0, 3).map((s) => s.kind)).toEqual(['channel', 'movie', 'series']);
    expect(r.map((s) => s.title)).not.toContain('Rockstar');
  });

  it('only the kinds asked for, nothing under two characters', () => {
    expect(suggest('s', { channels: [ch('Sport')] })).toEqual([]);
    expect(suggest('sp', { channels: [ch('Sport')], media: [mv('Spy')], kinds: ['movie'] }).map((s) => s.title)).toEqual(['Spy']);
  });
});
