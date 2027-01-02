import { buildBroadcasterIndex, channelCategory, parseOndeDa, parseTrivela, type Channel, type Programme } from '@nexus/core';
import trivelaHtml from '../../../../../packages/core/test/fixtures/trivela-today.html?raw';
import ondedaHtml from '../../../../../packages/core/test/fixtures/ondeda.html?raw';
import type { LiveChannel } from '../live/liveModel';
import { EventCollector, classifyProgramme, channelHints, shownStatus, type SportsEvent } from './sportsModel';
import { LISTING_GAME_MINUTES, gameChannels, withListings, withoutListings, type ListingContext } from './sportsListings';

/**
 * The TV listings' channels in the hub: today's real rows (trimmed fixtures of 2 January 2027) against a typical Brazilian
 * list (ESPN, ESPN 2, ESPN 4, SporTV, Premiere) and a Portuguese one (SPORT TV 1–7, DAZN 1–6, BTV, Canal 11), with
 * fictional guides.
 */
const MIN = 60_000, H = 60 * MIN;
const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-01-02T12:40:00Z'); // 09:40 in Brasília: the Manchester game kicked off ten minutes ago
const TRIVELA = parseTrivela(trivelaHtml, NOW);
const ONDEDA = parseOndeDa(ondedaHtml);

const live = (key: string, name: string, country: string | undefined, epgId = key): LiveChannel => {
  const c: Channel = { key, name, epgId, group: country === 'BR' ? 'ESPORTES' : 'Desporto', url: `http://h/${key}`, ...(country ? { country } : {}) };
  return { ...c, cat: channelCategory(c) };
};
const BR = [
  live('br:espn', 'ESPN HD', 'BR'), live('br:espn-fhd', 'ESPN FHD', 'BR'), live('br:espn2', 'ESPN 2 HD', 'BR'), live('br:espn4', 'ESPN 4', 'BR'),
  live('br:sportv', 'SporTV', 'BR'), live('br:premiere', 'Premiere Clubes', 'BR'), live('us:espn', 'US: ESPN', undefined),
];
const PT = [
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => live(`pt:stv${n}`, `SPORT TV ${n} HD`, 'PT')),
  ...[1, 2, 3, 4, 5, 6].map((n) => live(`pt:dazn${n}`, `DAZN ${n}`, 'PT')),
  live('pt:btv', 'BTV', 'PT'), live('pt:c11', 'Canal 11', 'PT'),
];
/** Versions of one channel share a group ("ESPN HD" / "ESPN FHD"); the others stand alone. */
const groupOf = (key: string) => (key === 'br:espn-fhd' ? 'br:espn' : key);
const ctx = (channels: readonly LiveChannel[], now = NOW): ListingContext => ({ index: buildBroadcasterIndex(channels), groupOf, now });

/** The hub's events from a fictional guide on these channels (the real classifier and collector). */
function guide(channels: readonly LiveChannel[], programmes: readonly Programme[]): SportsEvent[] {
  const c = new EventCollector({ channelGroup: groupOf });
  for (const p of programmes) {
    const on = channels.filter((x) => x.epgId === p.channelId);
    c.add(on.map((x) => x.key), p, classifyProgramme(p, true, channelHints(on)));
  }
  return c.finish();
}
const p = (channelId: string, title: string, start: number, len = 2 * H, extra: Partial<Programme> = {}): Programme =>
  ({ channelId, title, start, stop: start + len, category: 'Futebol', ...extra });
const names = (e: SportsEvent, list: readonly LiveChannel[]) => e.airings.map((a) => list.find((c) => c.key === a.channelKey)!.name);

describe('a game\'s broadcasters among the viewer\'s channels', () => {
  const trivela = (home: string) => ({ ...TRIVELA.find((r) => r.home === home)!, broadcasters: TRIVELA.find((r) => r.home === home)!.broadcasters.map((name) => ({ name, source: 'trivela' as const })), sources: ['trivela' as const] });
  it('Brazilian list: ESPN → ESPN HD and FHD (not ESPN US, not ESPN 2); Disney+ has no channel', () => {
    const m = gameChannels(trivela('Brighton'), ctx(BR));
    expect(m.channels.map((c) => c.channel.key)).toEqual(['br:espn', 'br:espn-fhd']);
    expect(m.also.map((b) => b.name)).toEqual(['Disney+']);
    expect(gameChannels(trivela('Torino'), ctx(BR)).channels.map((c) => c.channel.key)).toEqual(['br:espn2']);
    expect(gameChannels(trivela('Brentford'), ctx(BR)).channels.map((c) => c.channel.key)).toEqual(['br:espn4']);
    expect(gameChannels(trivela('Eibar'), ctx(BR))).toMatchObject({ channels: [], also: [{ name: 'DAZN' }] });
    expect(gameChannels(trivela('Arsenal'), ctx(BR)).also.map((b) => b.name)).toEqual(['CazéTV', 'Disney+ Premium']);
  });
});

describe('listing-made events (games no guide has)', () => {
  it('the Manchester game on ESPN: a football event from the kick-off, 115 min, ESPN\'s versions, "also on" Disney+', () => {
    const { events, channels } = withListings([], TRIVELA, ctx(BR));
    const united = events.find((e) => e.participants.includes('Manchester United'))!;
    expect(united).toMatchObject({
      source: 'listing', sport: 'football', discipline: 'football', title: 'Brighton vs Manchester United', competition: 'Premier League',
      start: at('2027-01-02T12:30:00Z'), stop: at('2027-01-02T12:30:00Z') + LISTING_GAME_MINUTES * MIN, liveFlag: false, country: 'GB',
      listing: { sources: ['trivela'], also: ['Disney+'] },
    });
    expect(names(united, BR)).toEqual(['ESPN HD', 'ESPN FHD']);
    expect(united.airings[0]).toMatchObject({ listing: 'trivela', programme: { title: 'Brighton x Manchester United', start: united.start } });
    expect(channels.map((c) => c.key)).toEqual(expect.arrayContaining(['br:espn', 'br:espn-fhd', 'br:espn2', 'br:espn4']));
    // Only games on one of the viewer's channels: the Brazilian list gets the ESPN ones, not DAZN's, CazéTV's or YouTube's.
    expect(events.map((e) => e.title).sort()).toEqual(['Brentford vs Crystal Palace', 'Brighton vs Manchester United', 'Sporting vs Santa Clara', 'Torino vs Venezia']);
  });

  it('on air, never "live" without the official state; live once football-data says it is being played', () => {
    const united = withListings([], TRIVELA, ctx(BR)).events.find((e) => e.participants.includes('Manchester United'))!;
    expect(shownStatus(united, NOW)).toBe('onair');
    expect(shownStatus(united, NOW - H)).toBe('upcoming');
    expect(shownStatus({ ...united, official: { id: 1, kickoff: united.start, state: 'live', code: 'PL', competition: 'Premier League', teams: [{ id: 1, name: 'Brighton' }, { id: 2, name: 'Man United' }], at: NOW } }, NOW)).toBe('live');
  });

  it('a Portuguese list: SPORT TV and DAZN games; Brazilian broadcasters are never its "also on"', () => {
    const { events } = withListings([], [...TRIVELA, ...ONDEDA], ctx(PT));
    const by = (home: string) => events.find((e) => e.participants[0] === home)!;
    expect(names(by('Sporting'), PT)).toEqual(['SPORT TV 1 HD']);
    expect(by('Sporting').listing).toEqual({ sources: ['ondeda'], also: [] }); // ESPN / Disney+ (Trivela) are not Portugal's
    expect(names(by('Arsenal'), PT)).toEqual(['DAZN 1']);
    expect(names(by('Torino'), PT)).toEqual(['SPORT TV 4 HD']);
    expect(names(by('Lecce'), PT)).toEqual(['SPORT TV 3 HD']);
    expect(names(by('Lille'), PT)).toEqual(['SPORT TV 6 HD']);
    expect(names(by('Benfica Women'), PT)).toEqual(['BTV', 'Canal 11']);
    expect(by('Benfica Women').rawTitle).toMatch(/\(F\)$/); // never a men's official fixture
    expect(events.find((e) => e.participants[0] === 'Brighton')).toBeUndefined(); // ESPN: not in a Portuguese list
  });

  it('the same game in both listings is one event with both sources\' channels', () => {
    const both = [...BR, ...PT];
    const { events } = withListings([], [...TRIVELA, ...ONDEDA], ctx(both));
    const sporting = events.filter((e) => e.participants[0] === 'Sporting' && e.start === at('2027-01-02T20:30:00Z'));
    expect(sporting).toHaveLength(1);
    expect(names(sporting[0]!, both)).toEqual(['ESPN HD', 'ESPN FHD', 'SPORT TV 1 HD']);
    expect(sporting[0]!.listing).toEqual({ sources: ['trivela', 'ondeda'], also: ['Disney+'] });
  });
});

describe('guide events and the listings', () => {
  it('a matched event gains the listing\'s channels after its own, one per channel; "also on" the rest', () => {
    const events = guide(BR, [p('br:sportv', 'Liga Portugal: Sporting x Santa Clara', at('2027-01-02T20:15:00Z'), 2.25 * H)]);
    const { events: out } = withListings(events, TRIVELA, ctx(BR));
    expect(out).toHaveLength(out.filter((e) => e.source === 'listing').length + 1);
    const sporting = out.find((e) => e.source !== 'listing')!;
    expect(names(sporting, BR)).toEqual(['SporTV', 'ESPN HD', 'ESPN FHD']);
    expect(sporting.airings.map((a) => a.listing)).toEqual([undefined, 'trivela', 'trivela']);
    expect(sporting.listing).toEqual({ sources: ['trivela'], also: ['Disney+'] });
    expect(sporting.start).toBe(at('2027-01-02T20:15:00Z')); // the guide's times stay
  });

  it('a channel already carrying it (any version) is not added again', () => {
    const events = guide(BR, [p('br:espn-fhd', 'Premier League: Brighton x Manchester United', at('2027-01-02T12:00:00Z'), 2.5 * H)]);
    const united = withListings(events, TRIVELA, ctx(BR)).events.filter((e) => e.participants.includes('Manchester United'));
    expect(united).toHaveLength(1);
    expect(names(united[0]!, BR)).toEqual(['ESPN FHD']); // "ESPN HD" is another version of the same channel
    expect(united[0]!.listing).toEqual({ sources: ['trivela'], also: ['Disney+'] });
  });

  it('never a replay; a sport nobody named becomes football; the guide\'s own game nearby is not doubled', () => {
    const events = guide(BR, [
      p('br:sportv', 'Reprise: Brighton x Manchester United', at('2027-01-02T12:30:00Z'), 2 * H, { category: undefined }),
      p('br:sportv', 'Bournemouth x Aston Villa', at('2027-01-02T17:30:00Z'), 2 * H, { category: undefined }),
    ]);
    const bournemouth = events.find((e) => e.participants[0] === 'Bournemouth')!;
    expect(bournemouth.guessedSport).toBe(true); // a multi-sport channel, no category: nobody said football
    const rows = [...TRIVELA, { source: 'trivela' as const, kickoff: at('2027-01-02T17:30:00Z'), home: 'Bournemouth', away: 'Aston Villa', broadcasters: ['ESPN'] }];
    const { events: out } = withListings(events, rows, ctx(BR));
    // The replay keeps its own airing; the live game is the listing's own event.
    expect(out.filter((e) => e.participants.includes('Manchester United')).map((e) => e.source ?? 'guide').sort()).toEqual(['guide', 'listing']);
    const b = out.find((e) => e.participants[0] === 'Bournemouth')!;
    expect(b.id).toBe(bournemouth.id);
    expect(b.sport).toBe('football');
    expect(b.guessedSport).toBeUndefined();
    expect(names(b, BR)).toEqual(['SporTV', 'ESPN HD', 'ESPN FHD']);
    // A guide whose clock is an hour off: its game is found by findListingGame's window, else not doubled either.
    const late = guide(BR, [p('br:sportv', 'Brighton x Manchester United', at('2027-01-02T14:00:00Z'))]);
    expect(withListings(late, TRIVELA, ctx(BR)).events.filter((e) => e.participants.includes('Manchester United'))).toHaveLength(1);
  });

  it('applied again from scratch: nothing of an old listing stays; no rows → the guide alone', () => {
    const events = guide(BR, [p('br:sportv', 'Liga Portugal: Sporting x Santa Clara', at('2027-01-02T20:15:00Z'))]);
    const once = withListings(events, TRIVELA, ctx(BR)).events;
    const twice = withListings(once, TRIVELA, ctx(BR)).events;
    expect(twice.map((e) => [e.id, e.airings.length])).toEqual(once.map((e) => [e.id, e.airings.length]));
    const none = withListings(once, [], ctx(BR)).events;
    expect(none).toHaveLength(1);
    expect(none[0]!.airings).toHaveLength(1);
    expect(none[0]!.listing).toBeUndefined();
    expect(withoutListings(events)).toBe(events);
    expect(withListings(events, [], ctx(BR)).events).toBe(events);
  });

  it('old games are left out (kick-off more than ~8 h ago)', () => {
    expect(withListings([], TRIVELA, ctx(BR, at('2027-01-02T23:00:00Z'))).events.map((e) => e.participants[0])).toEqual(['Sporting']);
  });
});
