import { EpgIndex, groupVariants, variantIndex, type Channel, type Programme } from '@nexus/core';
import { buildSportsData, collectorOptions } from './sportsData';
import { collapseChannels, eventChannels } from './SportsParts';
import { eventOccurrences, oneCardPerEvent } from './sportsModel';

/**
 * Device test (1.5.0): on a big list Home's "live sports" rail took long to appear, since the whole guide (days ahead,
 * catch-up days back) was read first. A first pass reads only the hours around now; the full pass follows.
 */
const H = 3_600_000;
const AT = new Date(2026, 11, 29, 20, 0).getTime();
const ch = (key: string, epgId: string): Channel => ({ key, name: `Mock Desporto ${key}`, epgId, group: 'Desporto', url: `http://h/${key}.m3u8` });
const p = (channelId: string, title: string, start: number, len = 2 * H): Programme => ({ channelId, title, start, stop: start + len, category: 'Futebol' });

describe('buildSportsData', () => {
  const channels = [ch('a', 'one'), ch('b', 'two')];
  const epg = new EpgIndex([
    p('one', 'Liga Mock: Mock FC Aurora vs Mock United', AT - H), // on air
    p('two', 'Liga Mock: Mock Cobalt vs Mock Ember', AT + 2 * H), // soon
    p('one', 'Liga Mock: Mock Harbor vs Mock Summit', AT + 30 * H), // tomorrow
    p('two', 'Liga Mock: Mock Lumen vs Mock Orbit', AT - 20 * H), // yesterday (no catch-up: outside the 6 h look-back too)
  ]);
  const opts = { yieldFn: async () => undefined };

  it('around now: only what is on air and coming up in the next hours', async () => {
    const quick = await buildSportsData(channels, epg, AT, { ...opts, around: { before: 5 * H, after: 4 * H } });
    expect(quick!.events.map((e) => e.title)).toEqual(['Mock FC Aurora vs Mock United', 'Mock Cobalt vs Mock Ember']);
    expect(quick!.sportsChannels.map((c) => c.key)).toEqual(['a', 'b']);
  });

  it('the full pass reads the guide ahead as before', async () => {
    const full = await buildSportsData(channels, epg, AT, opts);
    expect(full!.events.map((e) => e.title)).toEqual(['Mock FC Aurora vs Mock United', 'Mock Cobalt vs Mock Ember', 'Mock Harbor vs Mock Summit']);
  });
});

/**
 * Device reports: "Pinheiros vs. Franca" (ESPN 4) listed 13 channels — six "Brasileirão" channels that carry ESPN 4's
 * guide, and ESPN 4's quality versions; "Everton vs Manchester City" showed "Brasileirão" as its channel.
 */
describe('channels named after one competition / sport, quality versions', () => {
  const live = (key: string, name: string, epgId: string, group = 'Esportes'): Channel => ({ key, name, epgId, group, url: `http://h/${key}.m3u8` });
  const at = (channelId: string, title: string, start: number, extra: Partial<Programme> = {}): Programme => ({ channelId, title, start, stop: start + 2 * H, ...extra });
  const espn4 = [live('e4-fhd2', 'ESPN 4 FHD²', 'espn4'), live('e4-fhd', 'ESPN 4 FHD', 'espn4'), live('e4-hd', 'ESPN 4 HD', 'espn4')];
  const br = [1, 2, 3, 4, 5, 6].map((n) => live(`br${n}`, `Brasileirão ${n}`, 'espn4', 'Brasileirão'));
  const opts = { yieldFn: async () => undefined };

  it('a volleyball game on ESPN 4: no "Brasileirão" channel, ESPN 4 once (its default version), the count counts channels', async () => {
    const channels = [...espn4, ...br];
    const epg = new EpgIndex([
      at('espn4', 'Pinheiros x Franca', AT - H, { category: 'Esportes', description: 'Superliga masculina de vôlei, ao vivo do ginásio.' }),
      at('espn4', 'Brasileirão: Flamengo x Palmeiras', AT + 2 * H, { category: 'Esportes' }),
    ]);
    const data = (await buildSportsData(channels, epg, AT, opts))!;
    const [game, match] = data.events;
    expect(game!.title).toBe('Pinheiros vs Franca');
    expect(game!.sport).toBe('volleyball');
    expect(game!.airings.map((a) => a.channelKey)).toEqual(['e4-fhd2', 'e4-fhd', 'e4-hd']);
    const groups = groupVariants(channels);
    const list = collapseChannels(eventChannels(game!, data.channels), variantIndex(groups), {});
    expect(list.map((c) => c.name)).toEqual(['ESPN 4 FHD²']);
    // A remembered choice is the version shown.
    const id = variantIndex(groups).get('e4-hd')!.id;
    expect(collapseChannels(eventChannels(game!, data.channels), variantIndex(groups), { [id]: 'e4-hd' }).map((c) => c.name)).toEqual(['ESPN 4 HD']);
    // A Brasileirão match on the same guide is theirs too. A shared guide id no longer makes them versions of ESPN 4
    // (unrelated names), so they are listed as their own channels.
    expect(match!.competition).toBe('Brasileirão');
    expect(match!.airings.map((a) => a.channelKey)).toEqual(['e4-fhd2', 'e4-fhd', 'e4-hd', 'br1', 'br2', 'br3', 'br4', 'br5', 'br6']);
    expect(collapseChannels(eventChannels(match!, data.channels), variantIndex(groups), {}).map((c) => c.name))
      .toEqual(['ESPN 4 FHD²', 'Brasileirão 1', 'Brasileirão 2', 'Brasileirão 3', 'Brasileirão 4', 'Brasileirão 5', 'Brasileirão 6']);
  });

  it('nothing says the sport of "Pinheiros x Franca" (both clubs play volleyball and basketball): the general look, no guess', async () => {
    const epg = new EpgIndex([at('espn4', 'Pinheiros x Franca', AT - H, { category: 'Esportes' })]);
    const data = (await buildSportsData([...espn4, ...br], epg, AT, opts))!;
    expect(data.events).toHaveLength(1);
    expect(data.events[0]!.sport).toBe('other');
    expect(data.events[0]!.guessedSport).toBe(true); // the "Brasileirão" channels' names do not make it football
    expect(data.events[0]!.airings.map((a) => a.channelKey)).toEqual(['e4-fhd2', 'e4-fhd', 'e4-hd']);
  });

  it('a Premier League match: never "Brasileirão" (channel, competition, country); seen only there, it is dropped', async () => {
    const channels = [
      live('br10', 'Brasileirão 10', 'b10', 'Brasileirão'), live('sv', 'SporTV', 'sv'),
      live('espn', 'ESPN', 'espn'), live('br7', 'Brasileirão 7', 'espn', 'Brasileirão'),
      live('br8', 'Brasileirão 8', 'b8', 'Brasileirão'), live('br9', 'Brasileirão 9', 'b9', 'Brasileirão'),
      live('prem', 'Premiere Clubes', 'espn'),
    ];
    const epg = new EpgIndex([
      at('espn', 'Campeonato Inglês: Everton x Manchester City', AT - H, { category: 'Futebol' }),
      at('b8', 'Premier League: Arsenal x Chelsea', AT - H, { category: 'Futebol' }),
      at('b9', 'Flamengo x Vasco', AT + 3 * H, { category: 'Futebol' }), // its own guide: its match
      at('b10', 'Brasileirão: Palmeiras x Santos', AT + 5 * H, { category: 'Futebol' }),
      at('sv', 'Brasileirão: Palmeiras x Santos', AT + 5 * H, { category: 'Futebol' }),
    ]);
    const data = (await buildSportsData(channels, epg, AT, opts))!;
    expect(data.events.map((e) => e.title)).toEqual(['Everton vs Manchester City', 'Flamengo vs Vasco', 'Palmeiras vs Santos']);
    const [everton, flamengo, palmeiras] = data.events;
    // Its own competition on another channel too: listed, after the general channel (never the card's main one).
    expect(palmeiras!.airings.map((a) => a.channelKey)).toEqual(['br10', 'sv']);
    expect(collapseChannels(eventChannels(palmeiras!, data.channels), variantIndex(groupVariants(channels)), {}).map((c) => c.name)).toEqual(['SporTV', 'Brasileirão 10']);
    expect(everton!.competition).toBe('Campeonato Inglês');
    expect(everton!.country).toBe('GB');
    expect(everton!.airings.map((a) => a.channelKey)).toEqual(['espn', 'prem']); // a football channel showing football stays
    expect(flamengo!.airings.map((a) => a.channelKey)).toEqual(['br9']);
  });

  it('a channel of one sport never shows another sport\'s event from the guide it borrows', async () => {
    const channels = [live('sv', 'SporTV', 'sv'), live('nba', 'NBA TV', 'sv'), live('f1', 'F1 TV', 'sv')];
    const epg = new EpgIndex([
      at('sv', 'Superliga: Sesi Bauru x Osasco', AT - H, { category: 'Vôlei' }),
      at('sv', 'NBA: Lakers x Celtics', AT + 2 * H, { category: 'Basquete' }),
    ]);
    const data = (await buildSportsData(channels, epg, AT, opts))!;
    expect(data.events.map((e) => [e.sport, e.airings.map((a) => a.channelKey)])).toEqual([['volleyball', ['sv']], ['basketball', ['sv', 'nba']]]);
  });
});

describe('one card per event in the built data (device reports: "Tudo duplicado", the replay at 01:00)', () => {
  const live = (key: string, name: string, epgId: string): Channel => ({ key, name, epgId, group: 'Esportes', url: `http://h/${key}.m3u8` });
  const at = (channelId: string, title: string, start: number, len: number, extra: Partial<Programme> = {}): Programme => ({ channelId, title, start, stop: start + len, ...extra });
  const opts = { yieldFn: async () => undefined };

  it('versions of one channel whose guides are 1 h apart give one airing; another channel\'s repeat is another airing of the same card', async () => {
    const channels = [live('sv2-fhd', 'SporTV 2 FHD', 'sv2a'), live('sv2-hd', 'SporTV 2 HD', 'sv2b'), live('sv2-sd', 'SporTV 2 SD', 'sv2b'), live('sv3', 'SporTV 3 FHD', 'sv3')];
    const epg = new EpgIndex([
      at('sv2a', 'Vôlei: Argentina x Brasil (R)', AT - 4 * H, 2 * H, { category: 'Vôlei' }),
      at('sv2b', 'Vôlei: Argentina x Brasil (R)', AT - 3 * H, 2 * H, { category: 'Vôlei' }),
      at('sv3', 'Vôlei: Argentina x Brasil (R)', AT + 2 * H, 2 * H, { category: 'Vôlei' }),
    ]);
    const groups = groupVariants(channels);
    const data = (await buildSportsData(channels, epg, AT, { ...opts, collect: collectorOptions(groups) }))!;
    expect(data.events).toHaveLength(2);
    const [first, repeat] = data.events;
    // SporTV 2: two versions of three say AT - 3 h.
    expect(first!.start).toBe(AT - 3 * H);
    expect(first!.airings.map((a) => a.channelKey).sort()).toEqual(['sv2-fhd', 'sv2-hd', 'sv2-sd']);
    expect(collapseChannels(eventChannels(first!, data.channels), variantIndex(groups), {}).map((c) => c.name)).toEqual(['SporTV 2 FHD']);
    expect(repeat!.airings.map((a) => a.channelKey)).toEqual(['sv3']);
    expect(oneCardPerEvent(data.events, AT)).toEqual([repeat]); // the first is over: the card shows the one to come
  });

  it('a match and its replay at 01:00 on the same channel (the guide cuts the match where the replay starts): one card, two airings', async () => {
    const night = new Date(2026, 11, 29, 23, 0).getTime();
    const epg = new EpgIndex([
      at('sv2', 'NBB: Minas x Botafogo', night, 150 * 60_000, { category: 'Basquete', live: true }),
      at('sv2', 'NBB: Minas x Botafogo (R)', night + 2 * H, 2 * H, { category: 'Basquete' }),
    ]);
    const data = (await buildSportsData([live('sv2', 'SporTV 2 FHD', 'sv2')], epg, night + 30 * 60_000, opts))!;
    expect(data.events.map((e) => [e.start, e.stop, e.replay ?? 'live'])).toEqual([[night, night + 2 * H, 'live'], [night + 2 * H, night + 4 * H, 'replay']]);
    expect(oneCardPerEvent(data.events, night + 30 * 60_000)).toEqual([data.events[0]]);
    expect(eventOccurrences(data.events).get(data.events[0]!)).toEqual(data.events);
  });
});
