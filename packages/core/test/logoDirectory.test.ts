import { describe, it, expect } from 'vitest';
import { buildLogoIndex, lookupLogo, logoNameKey } from '../src';

const channels = [
  { id: 'SporTV2.br', name: 'SporTV 2', alt_names: [], country: 'BR' },
  { id: 'SportTV1.pt', name: 'Sport TV 1', alt_names: ['Sport TV1'], country: 'PT' },
  { id: 'Globo.br', name: 'Globo', alt_names: [], country: 'BR' },
  { id: 'Globo.co', name: 'Globo', alt_names: [], country: 'CO' },
  { id: 'Adult.us', name: 'Adult', country: 'US', is_nsfw: true },
];
const logos = [
  { channel: 'SporTV2.br', feed: null, in_use: true, width: 300, height: 200, url: 'https://img/sportv2.png' },
  { channel: 'SporTV2.br', feed: 'SD', in_use: true, width: 900, height: 200, url: 'https://img/feed.png' },
  { channel: 'SportTV1.pt', feed: null, width: 100, height: 100, url: 'https://img/stv1.png' },
  { channel: 'Globo.br', feed: null, url: 'https://img/globo-br.png' },
  { channel: 'Globo.co', feed: null, url: 'https://img/globo-co.png' },
  { channel: 'Adult.us', feed: null, url: 'https://img/x.png' },
  { channel: 'Bad', url: 'javascript:alert(1)' },
];
const idx = buildLogoIndex(channels, logos, 1);

describe('logo directory', () => {
  it('normalises names', () => {
    expect(logoNameKey('BR: SporTV 2 FHD²')).toBe('sportv 2');
    expect(logoNameKey('[PT] Sport TV 1 HD')).toBe('sport 1');
  });
  it('matches by guide id, then unambiguous name, then country', () => {
    expect(lookupLogo(idx, { name: 'whatever', epgId: 'SporTV2.br' })).toBe('https://img/sportv2.png');
    expect(lookupLogo(idx, { name: 'SporTV 2 FHD²' })).toBe('https://img/sportv2.png');
    expect(lookupLogo(idx, { name: 'Globo HD' })).toBeUndefined();
    expect(lookupLogo(idx, { name: 'Globo HD', country: 'BR' })).toBe('https://img/globo-br.png');
    expect(lookupLogo(idx, { name: 'Adult' })).toBeUndefined();
    expect(lookupLogo(idx, { name: 'Unknown Channel' })).toBeUndefined();
    expect(Object.values(idx.byId)).not.toContain('javascript:alert(1)');
  });
});
