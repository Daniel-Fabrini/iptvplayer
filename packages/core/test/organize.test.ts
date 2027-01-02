import { canonicalCategory, channelCategory, cleanGroupLabel, isSportsChannelName, looksLikeKidsChannel, countBy, countryFlagEmoji, detectCountry, normalizeChannels, parseM3U } from '../src';
import { fixture } from './fixtures';

describe('country detection', () => {
  it.each([
    [{ name: 'X', group: 'PT | Desporto' }, 'PT'],
    [{ name: 'X', group: 'UK: News' }, 'GB'],
    [{ name: 'X', group: '[FR] Cinéma' }, 'FR'],
    [{ name: 'X', group: '|DE| Sport' }, 'DE'],
    [{ name: 'X', group: 'Portugal' }, 'PT'],
    [{ name: 'X', group: 'Canais Brasil' }, 'BR'],
    [{ name: 'X', attrs: { 'tvg-country': 'BR;PT' } }, 'BR'],
    [{ name: 'PT: RTP 1' }, 'PT'],
    [{ name: 'Jazz Lounge (FR)' }, 'FR'],
    [{ name: 'X', epgId: 'bbcone.uk' }, 'GB'],
    [{ name: 'X', epgId: 'TF1.fr@SD' }, 'FR'],
  ])('%o → %s', (signals, code) => expect(detectCountry(signals)).toBe(code));

  it.each([
    [{ name: 'HD Showcase', group: 'TV | VIP' }],
    [{ name: 'Sports', group: 'de - Sport' }],
    [{ name: 'News 24', group: 'News' }],
    [{ name: 'X', epgId: 'channel.com' }],
  ])('does not invent a country for %o', (signals) => expect(detectCountry(signals)).toBeUndefined());
});

describe('country flag presentation', () => {
  it.each([['PT', '🇵🇹'], ['US', '🇺🇸'], ['BR', '🇧🇷'], ['GB', '🇬🇧'], ['IN', '🇮🇳'], ['RU', '🇷🇺']])(
    'renders the ISO flag for %s', (code, flag) => expect(countryFlagEmoji(code)).toBe(flag),
  );
  it('normalises lowercase codes and rejects unknown values', () => {
    expect(countryFlagEmoji('pt')).toBe('🇵🇹');
    expect(countryFlagEmoji('ZZ')).toBe('');
    expect(countryFlagEmoji('Portugal')).toBe('');
  });
});

describe('group labels and categories', () => {
  it('strips country markers only when a label remains', () => {
    expect(cleanGroupLabel('PT | Desporto')).toBe('Desporto');
    expect(cleanGroupLabel('[FR] Cinéma')).toBe('Cinéma');
    expect(cleanGroupLabel('PT')).toBe('PT');
    expect(cleanGroupLabel('TV | VIP')).toBe('TV | VIP');
    expect(cleanGroupLabel('   ')).toBe('Uncategorized');
  });

  it.each([
    ['PT | Desporto', '', 'sports'], ['Deportes', '', 'sports'], ['General', 'Eurosport 1', 'sports'],
    ['UK: News', '', 'news'], ['Notícias', '', 'news'], ['Infantil', '', 'kids'], ['Documentários', '', 'documentary'],
    ['Filmes', '', 'movies'], ['Music', '', 'music'], ['XXX | Adults', '', 'adult'], ['Adults 18+ only', '', 'adult'],
    ['PT | Generalistas', '', 'entertainment'], ['Misc', 'Random channel', 'general'],
    // Adult spellings of Portuguese / Spanish / Brazilian providers (were 'general' and slipped past kid profiles).
    ['PT | +18', '', 'adult'], ['Adultos', '', 'adult'], ['VOD | Adulto', '', 'adult'], ['Filmes +18', '', 'adult'], ['18 + Hot', '', 'adult'],
    ['Pornô', '', 'adult'], ['Filmes Eróticos', '', 'adult'], ['Adults', '', 'adult'], ['Playboy TV', '', 'adult'],
    ['Adulting 101', '', 'general'], ['Top 18', '', 'general'], ['Kids 18', '', 'kids'],
  ])('%s / %s → %s', (group, name, cat) => expect(canonicalCategory(group, name)).toBe(cat));
});

describe('normalizeChannels on a real-world style playlist', () => {
  const { channels } = parseM3U(fixture('provider-playlist.m3u'));
  const list = normalizeChannels(channels, { sourceId: 'src1' });

  it('assigns country, clean group and category', () => {
    const byName = Object.fromEntries(list.map((c) => [c.name, c]));
    expect(byName['PT: SPORT TV 1 FHD']).toMatchObject({ country: 'PT', group: 'Desporto', category: 'sports', sourceId: 'src1' });
    expect(byName['Gloob Kids']).toMatchObject({ country: 'BR', group: 'Infantil', category: 'kids' });
    expect(byName['BBC News HD']).toMatchObject({ country: 'GB', group: 'News', category: 'news' });
    expect(byName['TF1']).toMatchObject({ country: 'FR', group: 'Généralistes' });
    expect(byName['After Dark']!.category).toBe('adult');
    expect(byName['HD Showcase']!.country).toBeUndefined();
  });

  it('builds stable, unique, source-scoped keys independent of URLs', () => {
    const keys = list.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('src1:id:rtpum.pt');
    expect(keys).toContain('src1:id:rtpum.pt#1');
    expect(keys).toContain('src1:name:odisseia');
    const resynced = normalizeChannels(channels.map((c) => ({ ...c, url: c.url + '?token=new' })), { sourceId: 'src1' });
    expect(resynced.map((c) => c.key)).toEqual(keys);
  });

  it('honours a source-wide country', () => expect(normalizeChannels(channels, { sourceId: 's', defaultCountry: 'AO' }).every((c) => c.country === 'AO')).toBe(true));
  it('counts values for filters', () => expect(countBy(list, (c) => c.country)[0]).toEqual({ value: 'PT', count: 3 }));
});

import { detectCountry as dc } from '../src/organize';
import { it as it2, expect as ex2 } from 'vitest';
it2('detects Brazilian channels without country markers', () => {
  ex2(dc({ name: 'SporTV 2 FHD', group: 'SPORTS WORLD' })).toBe('BR');
  ex2(dc({ name: 'Globo SP HD', group: 'Abertos' })).toBe('BR');
  ex2(dc({ name: 'Canal X', group: 'Esportes' })).toBe('BR');
  ex2(dc({ name: 'SPORT TV+ HD', group: 'SPORTS WORLD' })).toBeUndefined();
  ex2(dc({ name: 'Sport TV 1', group: 'PT | Desporto' })).toBe('PT');
});

describe('sports channels by name, wherever the provider filed them (device test: SporTV, CazéTV, Premiere missing from Sports)', () => {
  it('recognises the sports channel names, with or without a number', () => {
    for (const n of ['SporTV', 'SPORTV 2', 'SporTV3 FHD', 'Sportv²', 'BR: SporTV 4K', 'CazéTV', 'Caze TV', 'CAZETV FHD', 'Premiere', 'Premiere Clubes',
      'PREMIERE 2 HD', 'Premiere FC', 'ESPN', 'ESPN 4', 'ESPN2', 'Fox Sports 2', 'TNT Sports', 'BandSports', 'Band Sports', 'Combate', 'DAZN 1',
      'Sport TV 1', 'Eleven Sports 2', 'Eurosport 1', 'beIN Sports 3', 'Sky Sports Main Event', 'Benfica TV', 'Canal 11', 'Xsports', 'Nosso Futebol',
      'UFC Fight Pass', 'NBA TV']) expect(isSportsChannelName(n)).toBe(true);
    for (const n of ['Globo SP', 'Telecine Premium', 'Sky Premiere', 'Premiere Filmes', 'Cinema Premiere', 'HBO', 'Discovery', 'Canal 110', 'Megapix', 'Combat Zone', ''])
      expect(isSportsChannelName(n)).toBe(false);
  });
  it('a sports channel is sports whatever its group (an adult group stays adult)', () => {
    expect(canonicalCategory('Canais Abertos', 'SporTV 2')).toBe('sports');
    expect(canonicalCategory('Variedades', 'CazéTV')).toBe('sports');
    expect(canonicalCategory('Filmes', 'Premiere 3')).toBe('sports');
    expect(canonicalCategory('Filmes', 'Premiere Filmes')).toBe('movies');
    expect(canonicalCategory('Adultos', 'ESPN')).toBe('adult');
    expect(canonicalCategory('Notícias', 'CNN Brasil')).toBe('news');
  });
  it('a channel stored before keeps its category unless its name says sports', () => {
    expect(channelCategory({ category: 'general', group: 'Globo', name: 'SporTV' })).toBe('sports');
    expect(channelCategory({ category: 'entertainment', group: 'Variedades', name: 'Premiere Clubes' })).toBe('sports');
    expect(channelCategory({ category: 'adult', group: 'XXX', name: 'ESPN XXX' })).toBe('adult');
    expect(channelCategory({ category: 'news', group: 'Notícias', name: 'CNN' })).toBe('news');
    expect(channelCategory({ group: 'Globo', name: 'Globo SP' })).toBe('general');
  });
});

describe('cartoons are never sports (device test: Pokémon in Sports)', () => {
  it('a cartoon with a sports word, or under a sports group, is a kids channel; real sports channels stay sports', () => {
    expect(canonicalCategory('Esportes', 'Pokémon: Liga Índigo 24h')).toBe('kids');
    expect(canonicalCategory('24 Horas', 'Pokémon Liga Laranja')).toBe('kids');
    expect(canonicalCategory('Desenhos 24h', 'Dragon Ball Super')).toBe('kids');
    expect(canonicalCategory('Infantil', 'ESPN')).toBe('sports');
    expect(canonicalCategory('BR | Esportes', 'Liga Portugal Betclic')).toBe('sports');
    expect(canonicalCategory('Variedades', 'Liga da Justiça 24h')).not.toBe('sports'); // bare "liga" is no sport
    expect(channelCategory({ category: 'sports', group: 'Esportes', name: 'Pokémon 24h' })).toBe('kids');
    expect(channelCategory({ category: 'sports', group: 'Esportes', name: 'ESPN 2' })).toBe('sports');
    expect(looksLikeKidsChannel('Esportes', 'Pokémon')).toBe(true);
    expect(looksLikeKidsChannel('Esportes', 'SporTV')).toBe(false);
  });
});
