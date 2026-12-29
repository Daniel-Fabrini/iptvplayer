import { EpgIndex, type Channel, type Programme } from '@nexus/core';
import { buildSportsData } from './sportsData';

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
