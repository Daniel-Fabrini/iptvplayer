import type { Programme } from '@nexus/core';
import {
  DAY, EventCollector, HOUR, MINUTE, applyTeamSports, calendarDays, classifyProgramme, crestSportOf, displayTitle, competitionBase, competitionCovers, competitionKey,
  eventStatus, eventsOnDay, featuredEvents, followTargets, heroEvent, isAthleteEvent, isFollowedEvent, isSportsChannel, matchesFilter, nowIndex, parseEventTitle,
  competitionCountry, competitionNamesSport, dominantLeague, qualityOf, recentlyFinished, sectionOf, sectionOrder, shownStatus, sidesMatch, startOfDay, teamKey,
  teamSportCandidates, upcomingOf, eventOccurrences, oneCardPerEvent, carries, channelDedication, type SportsEvent,
} from './sportsModel';
import { countryCodeOf, nationalFlags } from './sportsCountries';

const T0 = Date.UTC(2026, 11, 28, 20, 0);
const prog = (title: string, extra: Partial<Programme> = {}): Programme => ({ channelId: 'c', title, start: T0, stop: T0 + 2 * HOUR, ...extra });
const cls = (title: string, category?: string, sportsChannel = false, channelText = '', subtitle?: string) => classifyProgramme({ title, category, subtitle }, sportsChannel, channelText);

describe('parseEventTitle', () => {
  it('reads "A vs B", "A x B", "A v B" and "A @ B" with competition prefixes and provider tags', () => {
    const p = parseEventTitle('[Mock] Liga Mock: Mock FC Aurora vs Mock United');
    expect(p.participants).toEqual(['Mock FC Aurora', 'Mock United']);
    expect(p.competition).toBe('Liga Mock');
    expect(parseEventTitle('Flamengo x Vasco').participants).toEqual(['Flamengo', 'Vasco']);
    expect(parseEventTitle('Premier League: Arsenal v Chelsea').participants).toEqual(['Arsenal', 'Chelsea']);
    const at = parseEventTitle('NBA: Lakers @ Celtics');
    expect(at.participants).toEqual(['Lakers', 'Celtics']);
    expect(at.separator).toBe('@');
    expect(at.competition).toBe('NBA');
  });

  it('keeps trailing descriptors out of the sides ("- Jornada 12", "(Liga Portugal)")', () => {
    const p = parseEventTitle('Benfica vs Porto - Jornada 12');
    expect(p.participants).toEqual(['Benfica', 'Porto']);
    expect(p.phase).toBe('Jornada 12');
    expect(parseEventTitle('Benfica vs Porto (Liga Portugal)').competition).toBe('Liga Portugal');
    expect(parseEventTitle('Taça Mock: Mock Vertex SC vs Mock Lumen FC - Meia-final').phase).toBe('Meia-final');
  });

  it('reads a dash between two team names only as a candidate (dashVersus)', () => {
    const p = parseEventTitle('Benfica - Porto');
    expect(p.participants).toEqual(['Benfica', 'Porto']);
    expect(p.dashVersus).toBe(true);
    expect(parseEventTitle('Telejornal - Última Hora').participants).toEqual(['Telejornal', 'Última Hora']); // decided by the classifier
    expect(parseEventTitle('Telejornal - Edição da Noite').participants).toEqual([]); // a magazine word is never a side
    expect(parseEventTitle('Liga Portugal - Jornada 12').participants).toEqual([]);
  });

  it('marks live, replay, delayed and highlights from tags and words', () => {
    expect(parseEventTitle('Benfica vs Porto (Direto)').live).toBe(true);
    expect(parseEventTitle('LIVE: Arsenal v Chelsea').live).toBe(true);
    expect(parseEventTitle('Liga Mock: Mock FC Aurora vs Mock United (R)').replay).toBe('replay');
    expect(parseEventTitle('Repetição: Benfica vs Porto').replay).toBe('replay');
    expect(parseEventTitle('Benfica vs Porto - Diferido').replay).toBe('delayed');
    expect(parseEventTitle('Resumo: Mock Cobalt vs Mock Ember').replay).toBe('highlights');
    expect(parseEventTitle('Melhores momentos: Benfica vs Porto').replay).toBe('highlights');
  });

  it('reads Grand Prix sessions and fight cards as event keywords', () => {
    const gp = parseEventTitle('Fórmula 1: Grande Prémio Mock — Qualificação');
    expect(gp.competition).toBe('Fórmula 1');
    expect(gp.name).toBe('Grande Prémio Mock');
    expect(gp.phase).toBe('Qualificação');
    expect(gp.eventKeyword).toBe(true);
    expect(parseEventTitle('UFC 300: Pereira vs Hill').competition).toBe('UFC 300');
    expect(parseEventTitle('UFC Mock 999: Prelims').eventKeyword).toBe(true);
    expect(parseEventTitle('UFC 999: Prelims').eventKeyword).toBe(true);
    expect(parseEventTitle('UFC Fight Night: A vs B').eventKeyword).toBe(true);
  });

  it('the title of an event without sides carries its phase', () => {
    expect(displayTitle(parseEventTitle('Fórmula 1: Grande Prémio Mock — Qualificação'))).toBe('Grande Prémio Mock — Qualificação');
    expect(displayTitle(parseEventTitle('UFC Mock 999: Prelims'))).toBe('UFC Mock 999 — Prelims');
    expect(displayTitle(parseEventTitle('[Mock] Liga Mock: Mock FC Aurora vs Mock United'))).toBe('Mock FC Aurora vs Mock United');
  });

  it('flags previews, analysis and news as magazines', () => {
    expect(parseEventTitle('Antevisão: Mock Atlético Meridian vs Mock Harbour City').magazine).toBe(true);
    expect(parseEventTitle('Futebol Total').magazine).toBe(false);
    expect(parseEventTitle('Desporto Notícias').magazine).toBe(true);
  });
});

describe('classifyProgramme (conservative)', () => {
  it('a match with a sports category or on a sports channel is an event; football only with a sign of football', () => {
    const c = cls('Liga Mock: Mock FC Aurora vs Mock United', 'Futebol');
    expect(c.kind).toBe('event');
    expect(c.sport).toBe('football');
    expect(c.discipline).toBe('football');
    expect(c.guessedSport).toBeUndefined();
    expect(cls('Benfica - Porto', undefined, true).kind).toBe('event');
    // Two teams and nothing saying which sport: not taken for football on a multi-sport channel ("other", guessed)…
    expect(cls('Benfica vs Porto', 'Sports')).toMatchObject({ kind: 'event', sport: 'other', discipline: 'other', guessedSport: true });
    expect(cls('São José x Suzano', 'Esportes', true, 'sportv 2 fhd esportes')).toMatchObject({ sport: 'other', guessedSport: true });
    // …nor on a club's channel (BTV, Sporting TV also show their volleyball, futsal, handball, roller hockey)…
    expect(cls('Benfica vs Porto', 'Sports', true, 'benfica tv')).toMatchObject({ sport: 'other', guessedSport: true });
    // …but a football channel, a football competition or the word say so.
    expect(cls('Benfica vs Porto', 'Sports', true, 'premiere clubes')).toMatchObject({ sport: 'football' });
    expect(cls('Flamengo x Palmeiras', 'Esportes', true, 'premiere 2 hd').sport).toBe('football');
    expect(cls('Brasileirão: Flamengo x Palmeiras', 'Esportes', true, 'sportv').sport).toBe('football');
  });

  it('the description names the sport when the title does not (device test: a volleyball match shown as football)', () => {
    const vb = classifyProgramme({ title: 'São José x Suzano', category: 'Esportes', description: 'Superliga Masculina de Vôlei 26/27, 11ª rodada. São José recebe o Suzano.' }, true, 'sportv 2');
    expect(vb).toMatchObject({ kind: 'event', sport: 'volleyball', discipline: 'volleyball' });
    expect(vb.guessedSport).toBeUndefined();
    expect(classifyProgramme({ title: 'Minas x Sesi', category: 'Esportes', description: 'Superliga Feminina: Minas recebe o Sesi.' }, true, 'sportv').sport).toBe('volleyball');
    expect(classifyProgramme({ title: 'Franca x Flamengo', category: 'Esportes', description: 'NBB: Franca recebe o Flamengo.' }, true, 'sportv').sport).toBe('basketball');
    expect(classifyProgramme({ title: 'Santos x Atlético-MG', category: 'Esportes', description: 'Futebol ao vivo, Série A.' }, true, 'sportv').sport).toBe('football');
    // The title's own sign comes first: a football title whose description mentions another sport stays football.
    expect(classifyProgramme({ title: 'Liga Portugal: Benfica x Porto', category: 'Desporto', description: 'Depois do jogo, o resumo do basquetebol.' }, true, 'sport tv 1').sport).toBe('football');
    // A description alone never makes a listing an event.
    expect(classifyProgramme({ title: 'Grande Reportagem', category: 'Informação', description: 'Futebol: Benfica x Porto' }, false, '').kind).toBe('none');
  });

  it('a "‖" or "|" between the competition and the match (title or sub-title) separates them', () => {
    expect(parseEventTitle('Campeonato Inglês ‖ Crystal Palace x Arsenal')).toMatchObject({ participants: ['Crystal Palace', 'Arsenal'], competition: 'Campeonato Inglês' });
    expect(parseEventTitle('Crystal Palace x Arsenal', 'Campeonato Inglês ‖ Crystal Palace x Arsenal')).toMatchObject({ participants: ['Crystal Palace', 'Arsenal'], competition: 'Campeonato Inglês' });
    expect(parseEventTitle('Premier League | Crystal Palace v Arsenal').competition).toBe('Premier League');
    expect(parseEventTitle('Crystal Palace x Arsenal', 'Campeonato Inglês │ Arsenal x Crystal Palace').competition).toBe('Campeonato Inglês');
  });

  it('magazines, previews and news on a sports channel are programming, not events', () => {
    expect(cls('Mock Futebol Total', 'Desporto', true).kind).toBe('programming');
    expect(cls('Antevisão: Mock A vs Mock B', 'Desporto', true).kind).toBe('programming');
    expect(cls('Sports Tonight', 'Sports talk', true).kind).toBe('programming');
    expect(cls('Benfica vs Porto', 'Sports non-event').kind).toBe('programming');
    expect(cls('Final Whistle', 'Sports', true).kind).toBe('programming'); // "final" without a competition
    expect(cls('Matchday Live', 'Sports', true).kind).toBe('programming'); // no number
  });

  it('outside sports channels and categories only strong titles count; films and cartoons never', () => {
    expect(cls('Telejornal - Edição da Noite', 'Informação').kind).toBe('none');
    expect(cls('Benfica - Porto', 'Informação').kind).toBe('none'); // a dash needs a sports context
    expect(cls('Liga das Nações: Portugal x Espanha', undefined).kind).toBe('event'); // competition + versus
    expect(cls('Batman vs Superman', 'Movie').kind).toBe('none');
    expect(cls('Tom vs Jerry', 'Kids').kind).toBe('none');
    expect(cls('Kramer vs Kramer', undefined).kind).toBe('none'); // no competition, no sports context
    expect(cls('Grande Prémio Eurovisão da Canção', 'Entretenimento').kind).toBe('none');
  });

  it('detects Formula 1, UFC, basketball, tennis and other sports', () => {
    expect(cls('Grande Prémio Mock — Qualificação', 'Motorsport')).toMatchObject({ kind: 'event', sport: 'formula1', discipline: 'motorsport' });
    expect(cls('Grande Prémio Mock — Corrida', 'Desporto', true, 'pt mock motor')).toMatchObject({ sport: 'formula1' });
    expect(cls('MotoGP: Grande Prémio de Portugal — Corrida', 'Motorsport')).toMatchObject({ sport: 'other', discipline: 'motorsport' });
    expect(cls('UFC Mock 999: Mock Fighter Silva vs Mock Fighter Novak', 'MMA')).toMatchObject({ kind: 'event', sport: 'ufc', discipline: 'combat' });
    expect(cls('UFC 999: Prelims', 'MMA')).toMatchObject({ kind: 'event', sport: 'ufc' });
    expect(cls('Liga Mock de Basquetebol: Mock City Hoopers vs Mock Bay Dunkers', 'Basquetebol')).toMatchObject({ sport: 'basketball', discipline: 'basketball' });
    expect(cls('Lakers vs Celtics', 'Sports', true, 'nba tv')).toMatchObject({ sport: 'basketball' });
    expect(cls('Ténis: M. Mockova vs J. Mockson', 'Ténis')).toMatchObject({ sport: 'tennis', discipline: 'tennis' });
    // Initials alone do not say tennis (a boxing card is written the same way): guessed, until a channel / word says so.
    expect(cls('C. Alcaraz vs J. Sinner', 'Sports')).toMatchObject({ sport: 'other', discipline: 'other', guessedSport: true });
    expect(cls('C. Alcaraz vs J. Sinner', 'Sports', true, 'tennis channel')).toMatchObject({ sport: 'tennis', discipline: 'tennis' });
    expect(cls('Boxe: Silva vs Costa', 'Desporto')).toMatchObject({ sport: 'other', discipline: 'combat' });
    expect(cls('Andebol: Benfica vs Porto', 'Desporto')).toMatchObject({ sport: 'other', discipline: 'handball' });
    expect(cls('Superliga Feminina: Minas x Praia Clube', 'Esportes')).toMatchObject({ sport: 'volleyball', discipline: 'volleyball' });
    expect(cls('Futsal: Magnus x Corinthians', 'Esportes')).toMatchObject({ sport: 'other', discipline: 'futsal' });
  });

  it('marks international competitions and national teams', () => {
    expect(cls('Taça Mock das Nações: Mock Portugal vs Mock Espanha', 'Desporto').international).toBe(true);
    expect(cls('UEFA Champions League: Benfica vs Ajax', 'Futebol').international).toBe(true);
    expect(cls('Portugal vs Espanha', 'Futebol').international).toBe(true);
    expect(cls('Liga Mock: Mock FC Aurora vs Mock United', 'Futebol').international).toBe(false);
  });

  it('sports channels by name, group or canonical category', () => {
    expect(isSportsChannel({ name: 'PT: Mock Desporto 1 HD', group: 'Portugal | Desporto' })).toBe(true);
    expect(isSportsChannel({ name: 'Eleven 1', group: 'PT' })).toBe(true);
    expect(isSportsChannel({ name: 'RTP 1', group: 'Generalistas' })).toBe(false);
    // Device test: Pokémon was in Sports (a cartoon under a sports group, or with "Liga" in its name).
    expect(isSportsChannel({ name: 'Pokémon: Liga Índigo 24h', group: '24 Horas' })).toBe(false);
    expect(isSportsChannel({ name: 'Pokémon 24h', group: 'BR | Esportes', category: 'sports' })).toBe(false);
    expect(isSportsChannel({ name: 'SporTV 2', group: 'Infantil' })).toBe(true);
    expect(isSportsChannel({ name: 'Liga da Justiça', group: 'Séries 24h' })).toBe(false);
    expect(isSportsChannel({ name: 'X', group: 'Y', category: 'sports' })).toBe(true);
  });
});

describe('names, follows and keys', () => {
  it('teamKey ignores case, accents, punctuation and club words', () => {
    expect(teamKey('FC Porto')).toBe(teamKey('Porto'));
    expect(teamKey('F.C. Porto')).toBe('porto');
    expect(teamKey('Benfica SAD')).toBe('benfica');
    expect(teamKey('SL Benfica')).toBe('benfica');
    expect(teamKey('Mock FC Aurora')).toBe(teamKey('Mock Aurora FC'));
    expect(teamKey('Atlético')).toBe('atletico');
    expect(teamKey('Futebol Clube do Porto')).toBe('porto');
    expect(teamKey('FC Porto B')).not.toBe(teamKey('FC Porto'));
  });

  it('competitions are followed without their edition and cover their longer names', () => {
    expect(competitionBase('UFC 300')).toBe('UFC');
    expect(competitionBase('Liga Portugal 2025/26')).toBe('Liga Portugal');
    expect(competitionBase('Fórmula 1')).toBe('Fórmula 1');
    expect(competitionBase('Ligue 1')).toBe('Ligue 1');
    expect(competitionCovers(competitionKey('Liga Portugal'), competitionKey('Liga Portugal Betclic'))).toBe(true);
    expect(competitionCovers(competitionKey('Liga'), competitionKey('Ligações'))).toBe(false);
  });

  it('follow targets and matching', () => {
    const e = { competition: 'Liga Mock', participants: ['Mock FC Aurora', 'Mock United'], sport: 'football' as const, discipline: 'football' as const };
    expect(followTargets(e).map((x) => `${x.kind}:${x.name}`)).toEqual(['competition:Liga Mock', 'team:Mock FC Aurora', 'team:Mock United']);
    const fight = { competition: 'UFC Mock 999', participants: ['Mock Fighter Silva', 'Mock Fighter Novak'], sport: 'ufc' as const, discipline: 'combat' as const };
    expect(followTargets(fight).map((x) => x.kind)).toEqual(['competition', 'athlete', 'athlete']);
    expect(followTargets(fight)[0]!.name).toBe('UFC Mock');
    expect(isFollowedEvent(e, { teams: new Set([teamKey('Mock Aurora')]), competitions: [] })).toBe(true);
    expect(isFollowedEvent(e, { teams: new Set(), competitions: [competitionKey('liga mock')] })).toBe(true);
    expect(isFollowedEvent(e, { teams: new Set(['benfica']), competitions: [] })).toBe(false);
  });
});

describe('EventCollector (dedupe across channels)', () => {
  const add = (col: EventCollector, keys: string[], title: string, category: string, start: number, extra: Partial<Programme> = {}) => {
    const p = prog(title, { category, start, stop: start + 2 * HOUR, ...extra });
    col.add(keys, p, classifyProgramme(p, true));
  };

  it('the same match on three channels (three spellings, starts within 15 min) is ONE event with every channel', () => {
    const col = new EventCollector();
    add(col, ['a'], '[Mock] Liga Mock: Mock FC Aurora vs Mock United', 'Futebol', T0, { live: true });
    add(col, ['b'], '[Mock] Mock FC Aurora x Mock United', 'Desporto', T0 + 2 * MINUTE);
    add(col, ['c', 'c2'], '[Mock] Liga Mock - Mock Aurora FC v Mock United', 'Sports', T0);
    const events = col.finish();
    expect(events).toHaveLength(1);
    expect(events[0]!.airings.map((a) => a.channelKey)).toEqual(['a', 'c', 'c2', 'b']);
    expect(events[0]!.competition).toBe('Liga Mock');
    expect(events[0]!.liveFlag).toBe(true);
    expect(events[0]!.title).toBe('Mock FC Aurora vs Mock United');
    expect(events[0]!.id).toMatch(/^e[0-9a-z]+$/);
    expect(events[0]!.sport).toBe('football'); // channel b did not say which sport: it joins the football match
  });

  it('a match first read where nothing says the sport takes the sport of a later channel that does (one event)', () => {
    const col = new EventCollector();
    add(col, ['b'], 'Mock FC Aurora x Mock United', 'Desporto', T0);
    add(col, ['a'], 'Liga Mock: Mock FC Aurora vs Mock United', 'Futebol', T0 + MINUTE);
    const events = col.finish();
    expect(events).toHaveLength(1);
    expect(events[0]!.sport).toBe('football');
    expect(events[0]!.discipline).toBe('football');
    expect(events[0]!.airings.map((a) => a.channelKey)).toEqual(['b', 'a']);
    // A sport named on both sides stays apart: the same names in volleyball and in football are two events.
    const two = new EventCollector();
    add(two, ['v'], 'Superliga Masculina: Benfica x Porto', 'Vôlei', T0);
    add(two, ['f'], 'Liga Portugal: Benfica x Porto', 'Futebol', T0);
    expect(two.finish().map((e) => e.sport).sort()).toEqual(['football', 'volleyball']);
  });

  it('a later broadcast is a separate event, a replay (flagged, or inferred within 36 h)', () => {
    const col = new EventCollector();
    add(col, ['a'], 'Liga Mock: Mock FC Aurora vs Mock United', 'Futebol', T0);
    add(col, ['b'], 'Liga Mock: Mock FC Aurora vs Mock United (R)', 'Futebol', T0 + 8 * HOUR);
    add(col, ['c'], 'Liga Mock: Mock FC Aurora vs Mock United', 'Futebol', T0 + 10 * HOUR);
    const events = col.finish();
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.replay)).toEqual([undefined, 'replay', 'replay']);
  });

  it('one airing live and one marked replay at the same time stays live', () => {
    const col = new EventCollector();
    add(col, ['a'], 'Benfica vs Porto (R)', 'Futebol', T0);
    add(col, ['b'], 'Benfica vs Porto', 'Futebol', T0 + MINUTE);
    expect(col.finish()[0]!.replay).toBeUndefined();
  });

  it('XMLTV <previously-shown> without <live> is a replay', () => {
    const col = new EventCollector();
    add(col, ['a'], 'Benfica vs Porto', 'Futebol', T0, { rerun: true });
    expect(col.finish()[0]!.replay).toBe('replay');
  });
});

describe('channels named after one competition / sport', () => {
  it('reads what a channel is dedicated to from its name; club and general channels are not', () => {
    expect(channelDedication({ name: 'BR: Brasileirão 3 FHD' })).toMatchObject({ kind: 'competition', family: 'brasileirao' });
    expect(channelDedication({ name: 'Sky Sports Premier League' })).toMatchObject({ kind: 'competition', family: 'premier-league' });
    expect(channelDedication({ name: 'Premiere Clubes' })).toMatchObject({ kind: 'sport', sport: 'football' });
    expect(channelDedication({ name: 'NBA TV' })).toMatchObject({ kind: 'sport', sport: 'basketball' });
    expect(channelDedication({ name: 'F1 TV' })).toMatchObject({ kind: 'sport', sport: 'formula1' });
    for (const name of ['ESPN 4 FHD²', 'SporTV 2', 'BTV', 'Sporting TV', 'Benfica TV', 'TNT Sports']) expect(channelDedication({ name })).toBeUndefined();
  });

  it('a competition channel carries its competition only; a sport channel its sport only; nothing unsure on a borrowed guide', () => {
    const br = channelDedication({ name: 'Brasileirão 1' });
    const of = (title: string, category: string) => classifyProgramme({ title, category }, true, '');
    expect(carries(br, of('Brasileirão: Flamengo x Palmeiras', 'Futebol'), true)).toBe(true);
    expect(carries(br, of('Campeonato Brasileiro: Flamengo x Palmeiras', 'Futebol'), true)).toBe(true);
    expect(carries(br, of('Campeonato Inglês: Everton x Manchester City', 'Futebol'), true)).toBe(false);
    expect(carries(br, of('Superliga: Pinheiros x Franca', 'Vôlei'), true)).toBe(false);
    expect(carries(br, of('Flamengo x Vasco', 'Futebol'), true)).toBe(false); // which competition? not on a borrowed guide
    expect(carries(br, of('Flamengo x Vasco', 'Futebol'), false)).toBe(true); // its own guide
    const motor = channelDedication({ name: 'Mock Motor' });
    expect(carries(motor, of('Fórmula 1: GP Mock', 'Motorsport'), false)).toBe(true);
    expect(carries(motor, of('Mock Riverside vs Mock Vertex', 'Futebol'), false)).toBe(false);
    expect(carries(undefined, of('Superliga: Pinheiros x Franca', 'Vôlei'), true)).toBe(true);
  });
});

describe('one event, one card (device reports: "Tudo duplicado", Minas x Botafogo twice)', () => {
  const add = (col: EventCollector, keys: string[], title: string, category: string, start: number, extra: Partial<Programme> = {}) => {
    const p = prog(title, { category, start, stop: start + 2 * HOUR, ...extra });
    col.add(keys, p, classifyProgramme(p, true));
  };
  // Quality versions of one channel: "sv2-fhd" / "sv2-hd" are SporTV 2; "sv3" another channel.
  const groupOf: Record<string, string> = { 'sv2-fhd': 'sv2', 'sv2-hd': 'sv2', 'sv2-sd': 'sv2', sv3: 'sv3' };
  const opts = { channelGroup: (k: string) => groupOf[k] ?? k, defaultVersion: (keys: readonly string[]) => (keys.includes('sv2-fhd') ? 'sv2-fhd' : keys[0]) };

  it('the same match spelled with and without a sponsor / a competition ("NBB: Minas x Botafogo", "KTO Minas x Botafogo") is ONE event', () => {
    const col = new EventCollector();
    add(col, ['a'], 'NBB: Minas x Botafogo', 'Basquete', T0, { live: true });
    add(col, ['b'], 'KTO Minas x Botafogo', 'Basquete', T0);
    add(col, ['c'], 'Minas Tênis Clube x Botafogo-RJ', 'Desporto', T0 + 5 * MINUTE);
    const events = col.finish();
    expect(events).toHaveLength(1);
    expect(events[0]!.sport).toBe('basketball');
    expect(events[0]!.liveFlag).toBe(true);
    expect(events[0]!.airings.map((a) => a.channelKey).sort()).toEqual(['a', 'b', 'c']);
    // The bundled sets know a team under other names: "Gerdau Minas" and "Minas" are one side there.
    const known = new EventCollector({ sideId: (n) => (/minas/i.test(n) ? 'nbb:minas' : /botafogo/i.test(n) ? 'nbb:botafogo' : undefined) });
    add(known, ['a'], 'NBB: Minas x Botafogo', 'Basquete', T0);
    add(known, ['b'], 'NBB: Botafogo x Gerdau Minas', 'Basquete', T0);
    expect(known.finish()).toHaveLength(1);
    // Other teams, or the same names in two sports the guide names, stay apart.
    const apart = new EventCollector();
    add(apart, ['a'], 'NBB: Minas x Botafogo', 'Basquete', T0);
    add(apart, ['b'], 'Superliga: Minas x Botafogo', 'Vôlei', T0);
    add(apart, ['c'], 'NBB: Minas x Flamengo', 'Basquete', T0);
    expect(apart.finish()).toHaveLength(3);
  });

  it('the same match on two versions of one channel 1 h apart (guides with different clocks) is one card with one airing', () => {
    const col = new EventCollector(opts);
    add(col, ['sv2-fhd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0);
    add(col, ['sv2-sd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0 + HOUR);
    add(col, ['sv2-hd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0 + HOUR);
    const events = col.finish();
    expect(events).toHaveLength(1);
    // Two versions of three say T0 + 1 h: that is the time.
    expect(events[0]!.start).toBe(T0 + HOUR);
    expect(events[0]!.airings.map((a) => [a.channelKey, a.programme.start])).toEqual([['sv2-sd', T0 + HOUR], ['sv2-hd', T0 + HOUR], ['sv2-fhd', T0 + HOUR]]);
    expect(events[0]!.replay).toBe('replay');
    // A tie: the channel's default version gives the time.
    const tie = new EventCollector(opts);
    add(tie, ['sv2-hd'], 'Fórmula 1: GP do Catar', 'Fórmula 1', T0 + HOUR);
    add(tie, ['sv2-fhd'], 'Fórmula 1: GP do Catar', 'Fórmula 1', T0);
    const one = tie.finish();
    expect(one).toHaveLength(1);
    expect(one[0]!.start).toBe(T0);
    expect(one[0]!.airings.map((a) => a.channelKey).sort()).toEqual(['sv2-fhd', 'sv2-hd']);
  });

  it('the same match on two different channels at different times stays two airings, one card (the other on its page)', () => {
    const col = new EventCollector(opts);
    add(col, ['sv2-fhd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0);
    add(col, ['sv3'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0 + HOUR);
    const events = col.finish();
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.start)).toEqual([T0, T0 + HOUR]);
    expect(new Set(events.map((e) => e.key)).size).toBe(1);
    const cards = oneCardPerEvent(events, T0 - HOUR);
    expect(cards).toEqual([events[0]]); // the next one
    expect(oneCardPerEvent(events, T0 + 90 * MINUTE)).toEqual([events[0]]); // both on now: the first
    expect(oneCardPerEvent(events, T0 + 150 * MINUTE)).toEqual([events[1]]); // the first over: the one still on
    expect(eventOccurrences(events).get(events[0]!)).toEqual(events);
    // The same channel version showing it twice is a real repeat, not a clock offset.
    const twice = new EventCollector(opts);
    add(twice, ['sv2-fhd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0);
    add(twice, ['sv2-fhd', 'sv2-hd'], 'Vôlei: Argentina x Brasil (R)', 'Vôlei', T0 + 2 * HOUR);
    expect(twice.finish().map((e) => e.airings.length)).toEqual([1, 2]);
  });

  it('the next game of a series (the same sides, nothing marks a replay) keeps its own card', () => {
    const col = new EventCollector();
    add(col, ['a'], 'MLB: Yankees x Red Sox', 'Beisebol', T0);
    add(col, ['a'], 'MLB: Yankees x Red Sox', 'Beisebol', T0 + 24 * HOUR);
    add(col, ['b'], 'MLB: Yankees x Red Sox (R)', 'Beisebol', T0 + 10 * HOUR);
    const events = col.finish();
    expect(events).toHaveLength(3);
    const cards = oneCardPerEvent(events, T0 - HOUR);
    expect(cards.map((e) => e.start)).toEqual([T0, T0 + 24 * HOUR]); // the marked replay is on the first game's page
  });
});

describe('names and airings (device report: names of archived matches read wrongly)', () => {
  const add = (col: EventCollector, keys: string[], title: string, category: string, start: number, extra: Partial<Programme> = {}, channelText = '') => {
    const p = prog(title, { category, start, stop: start + 2 * HOUR, ...extra });
    col.add(keys, p, classifyProgramme(p, true, channelText));
  };

  it('two channels with the same generic round title at the same time are not merged into one match', () => {
    // Before: "Brasileirão 2026 - 11ª Rodada" on Premiere 2 and Premiere 3 became ONE event listing both channels,
    // although each showed another match. A round alone is not an event; with the match in the description, two events.
    expect(cls('Brasileirão 2026 - 11ª Rodada', 'Futebol', true, 'premiere 2').kind).toBe('programming');
    const col = new EventCollector();
    add(col, ['p2'], 'Brasileirão 2026 - 11ª Rodada', 'Futebol', T0, { description: 'Flamengo x Palmeiras, no Maracanã.' }, 'premiere 2');
    add(col, ['p3'], 'Brasileirão 2026 - 11ª Rodada', 'Futebol', T0, { description: 'Santos x Grêmio, na Vila Belmiro.' }, 'premiere 3');
    const events = col.finish();
    expect(events.map((e) => e.title).sort()).toEqual(['Flamengo vs Palmeiras', 'Santos vs Grêmio']);
    expect(events.every((e) => e.airings.length === 1 && e.phase === '11ª Rodada' && e.sport === 'football')).toBe(true);
  });

  it('one match under several spellings is one event; a B team or a youth side is another match', () => {
    const col = new EventCollector();
    add(col, ['a'], 'Brasileirão: Atlético-MG x Cruzeiro', 'Futebol', T0);
    add(col, ['b'], 'Atlético Mineiro x Cruzeiro', 'Futebol', T0 + 5 * MINUTE);
    add(col, ['c'], 'Atl. Mineiro x Cruzeiro (AO VIVO)', 'Futebol', T0);
    add(col, ['d'], 'Vasco x Botafogo', 'Futebol', T0);
    add(col, ['e'], 'Vasco da Gama x Botafogo SAF', 'Futebol', T0 + MINUTE);
    add(col, ['f'], 'Benfica x Porto', 'Futebol', T0);
    add(col, ['g'], 'Benfica B x Porto B', 'Futebol', T0);
    const events = col.finish();
    const of = (ch: string) => events.find((e) => e.airings.some((a) => a.channelKey === ch))!;
    expect(of('a')).toBe(of('b'));
    expect(of('a')).toBe(of('c'));
    expect(of('a').title).toBe('Atlético-MG vs Cruzeiro');
    expect(of('d')).toBe(of('e'));
    expect(of('f')).not.toBe(of('g'));
    expect(sidesMatch(['vasco', 'botafogo'], ['botafogo', 'vasco da gama'])).toBe(true);
    expect(sidesMatch(['brasil', 'argentina'], ['brasil sub 20', 'argentina sub 20'])).toBe(false);
  });

  it('a replay whose channel names no sport takes the sport of the match it repeats (and is a replay)', () => {
    const col = new EventCollector();
    add(col, ['premiere'], 'Brasileirão: Grêmio x Internacional', 'Esportes', T0, {}, 'premiere');
    add(col, ['sportv'], 'Grêmio x Internacional (VT)', 'Esportes', T0 + 7 * HOUR, {}, 'sportv');
    add(col, ['sportv'], 'Melhores Momentos: Grêmio x Inter', 'Esportes', T0 + 3 * HOUR, {}, 'sportv');
    const events = col.finish();
    const vt = events.find((e) => e.start === T0 + 7 * HOUR)!;
    expect(vt).toMatchObject({ sport: 'football', discipline: 'football', replay: 'replay' });
    expect(vt.guessedSport).toBeUndefined();
    // "Inter" is not "Internacional" (another team's short name): that one stays as it was.
    expect(events.find((e) => e.start === T0 + 3 * HOUR)!.sport).toBe('other');
  });

  it('an event keeps its id when a later pass gives it a sport (its page stays open)', () => {
    const quick = new EventCollector();
    add(quick, ['sportv'], 'Grêmio x Internacional', 'Esportes', T0, {}, 'sportv');
    const [early] = quick.finish();
    expect(early!.sport).toBe('other');
    const full = new EventCollector();
    add(full, ['sportv'], 'Grêmio x Internacional', 'Esportes', T0, {}, 'sportv');
    add(full, ['premiere'], 'Brasileirão: Grêmio x Internacional (VT)', 'Esportes', T0 + 8 * HOUR, {}, 'premiere');
    const later = full.finish().find((e) => e.start === T0)!;
    expect(later.sport).toBe('football');
    expect(later.id).toBe(early!.id);
    // The same sides at the same minute in two sports: two ids.
    const two = new EventCollector();
    add(two, ['v'], 'Superliga Masculina: Benfica x Porto', 'Vôlei', T0);
    add(two, ['f'], 'Liga Portugal: Benfica x Porto', 'Futebol', T0);
    const ids = two.finish().map((e) => e.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('two sports for the same teams around it: the replay takes neither', () => {
    const col = new EventCollector();
    add(col, ['v'], 'Superliga Masculina: Minas x Sesi', 'Esportes', T0, {}, 'sportv');
    add(col, ['b'], 'NBB: Minas x Sesi', 'Esportes', T0 + 3 * HOUR, {}, 'sportv');
    add(col, ['x'], 'Minas x Sesi (VT)', 'Esportes', T0 + 8 * HOUR, {}, 'sportv');
    expect(col.finish().find((e) => e.start === T0 + 8 * HOUR)).toMatchObject({ sport: 'other', guessedSport: true });
  });

  it('titles in capitals read as names; markers and emoji never end up in a name', () => {
    expect(displayTitle(parseEventTitle('SÃO PAULO X CORINTHIANS - BRASILEIRÃO SÉRIE A (AO VIVO)'))).toBe('São Paulo vs Corinthians');
    expect(parseEventTitle('VASCO DA GAMA X RED BULL BRAGANTINO').participants).toEqual(['Vasco da Gama', 'Red Bull Bragantino']);
    expect(parseEventTitle('NBB CAIXA - Final: Franca x Minas').competition).toBe('NBB CAIXA'); // mixed case: as written
    expect(parseEventTitle('⚽ Flamengo x Palmeiras 🔴').participants).toEqual(['Flamengo', 'Palmeiras']);
    expect(parseEventTitle('Flamengo x Palmeiras AO VIVO')).toMatchObject({ participants: ['Flamengo', 'Palmeiras'], live: true });
    expect(parseEventTitle('Futebol: Vasco x Botafogo - Campeonato Carioca (VT)')).toMatchObject({ competition: 'Campeonato Carioca', replay: 'replay' });
    expect(displayTitle(parseEventTitle('Ciclismo: Tour de France - 15.ª Etapa'))).toBe('Tour de France — 15.ª Etapa'); // was "Tour de France vs 15.ª Etapa"
  });

  it('team keys: one key for "Atlético-MG", "Atlético Mineiro", "Atl. Mineiro"; follows recomputed from the name', () => {
    expect(teamKey('Atlético-MG')).toBe(teamKey('Atlético Mineiro'));
    expect(teamKey('Atl. Mineiro')).toBe(teamKey('Atlético (MG)'));
    expect(teamKey('Man. City')).toBe(teamKey('Manchester City'));
    expect(teamKey('Atlético-GO')).not.toBe(teamKey('Atlético-MG'));
    expect(isFollowedEvent({ participants: ['Atlético Mineiro', 'Cruzeiro'] }, { teams: new Set([teamKey('Atlético-MG')]), competitions: [] })).toBe(true);
  });
});

describe('national teams, crests and the teams\' sports', () => {
  const ev = (over: Partial<SportsEvent>): SportsEvent => ({
    id: 'x', key: 'x', sport: 'other', discipline: 'other', international: false, title: 'A vs B', participants: ['Minas', 'Sesi'], separator: 'vs',
    start: T0, stop: T0 + 2 * HOUR, rawTitle: 'A x B', liveFlag: false, airings: [], ...over,
  });

  it('countries in pt-PT / pt-BR / es / en, with age and gender marks; both sides needed for flags', () => {
    expect(countryCodeOf('Brasil')).toBe('BR');
    expect(countryCodeOf('Países Baixos')).toBe('NL');
    expect(countryCodeOf('Holanda')).toBe('NL');
    expect(countryCodeOf('EUA')).toBe('US');
    expect(countryCodeOf('Brasil Sub-20')).toBe('BR');
    expect(countryCodeOf('Portugal (F)')).toBe('PT');
    expect(countryCodeOf('Inglaterra')).toBe('');
    expect(countryCodeOf('Flamengo')).toBeUndefined();
    expect(nationalFlags(['Brasil', 'Argentina'])).toEqual(['🇧🇷', '🇦🇷']);
    expect(nationalFlags(['Alabama', 'Georgia'])).toBeUndefined(); // a US state's college team is no country
    expect(nationalFlags(['Inglaterra', 'Brasil'])).toBeUndefined(); // no emoji flag for England: initials for both
    expect(cls('Amistoso: Inglaterra x Brasil', 'Esportes').international).toBe(true);
  });

  it('the country of a competition, when its name says it (crests pick a club among namesakes by it)', () => {
    expect(competitionCountry('Brasileirão Série A')).toBe('BR');
    expect(competitionCountry('Campeonato Paulista')).toBe('BR');
    expect(competitionCountry('Liga Portugal Betclic')).toBe('PT');
    expect(competitionCountry('Premier League')).toBe('GB');
    expect(competitionCountry('Série A')).toBeUndefined(); // Brazil or Italy
    expect(competitionCountry('Copa Libertadores')).toBeUndefined(); // international
    expect(competitionCountry(undefined)).toBeUndefined();
  });

  it('whether a competition\'s name already says its sport (cards then do not repeat the sport)', () => {
    expect(competitionNamesSport({ competition: 'Superliga Feminina', sport: 'volleyball', discipline: 'volleyball' })).toBe(true);
    expect(competitionNamesSport({ competition: 'NBA', sport: 'basketball', discipline: 'basketball' })).toBe(true);
    expect(competitionNamesSport({ competition: 'Liga Placard', sport: 'other', discipline: 'futsal' })).toBe(false);
    expect(competitionNamesSport({ competition: 'Roland Garros', sport: 'tennis', discipline: 'tennis' })).toBe(true);
    expect(competitionNamesSport({ competition: 'Taça de Portugal', sport: 'other', discipline: 'handball' })).toBe(false);
  });

  it('crests by team sport; none for athletes', () => {
    expect(crestSportOf(ev({ sport: 'volleyball', discipline: 'volleyball' }))).toBe('volleyball');
    expect(crestSportOf(ev({ discipline: 'futsal' }))).toBe('futsal');
    expect(crestSportOf(ev({ discipline: 'rollerhockey' }))).toBe('rollerhockey');
    expect(crestSportOf(ev({ sport: 'tennis', discipline: 'tennis' }))).toBeUndefined();
    expect(crestSportOf(ev({ discipline: 'other' }))).toBeUndefined();
    expect(isAthleteEvent(ev({ sport: 'volleyball', discipline: 'beachvolleyball' }))).toBe(true);
    expect(isAthleteEvent(ev({ sport: 'ufc', discipline: 'combat' }))).toBe(true);
    expect(followTargets(ev({ sport: 'tennis', discipline: 'tennis', participants: ['Sinner', 'Alcaraz'] })).map((x) => x.kind)).toEqual(['athlete', 'athlete']);
  });

  it('which teams to ask about: guessed matches on air or coming up, not countries, not athletes, the soonest first', () => {
    const events = [
      ev({ guessedSport: true, participants: ['Minas', 'Sesi'], start: T0 + 3 * HOUR }),
      ev({ guessedSport: true, participants: ['São José', 'Suzano'], start: T0 + HOUR }),
      ev({ guessedSport: true, participants: ['Brasil', 'Japão'], start: T0 + HOUR }),
      ev({ guessedSport: true, participants: ['C. Alcaraz', 'J. Sinner'], start: T0 + HOUR }),
      ev({ guessedSport: true, participants: ['Old', 'Match'], start: T0 - 10 * HOUR, stop: T0 - 8 * HOUR }),
      ev({ guessedSport: true, participants: ['Far', 'Away'], start: T0 + 3 * DAY }),
      ev({ sport: 'football', discipline: 'football', participants: ['Flamengo', 'Palmeiras'] }),
    ];
    expect(teamSportCandidates(events, T0)).toEqual(['São José', 'Suzano', 'Minas', 'Sesi']);
    expect(teamSportCandidates(events, T0, 3)).toEqual(['São José', 'Suzano', 'Minas']);
  });

  it('a guessed match takes its teams\' sport only when both name the same one; ids and keys stay', () => {
    const a = ev({ id: 'a', key: 'ka', guessedSport: true, participants: ['São José', 'Suzano'] });
    const b = ev({ id: 'b', key: 'kb', guessedSport: true, participants: ['Minas', 'Sesi'] });
    const c = ev({ id: 'c', key: 'kc', guessedSport: true, participants: ['Brasil', 'Japão'] });
    const known = ev({ id: 'd', key: 'kd', sport: 'football', discipline: 'football', participants: ['Flamengo', 'Palmeiras'] });
    const sports: Record<string, 'volleyball' | 'basketball'> = { 'São José': 'volleyball', Suzano: 'volleyball', Minas: 'volleyball', Sesi: 'basketball', Brasil: 'volleyball', Japão: 'volleyball' };
    const out = applyTeamSports([a, b, c, known], (t) => sports[t]);
    expect(out[0]).toMatchObject({ id: 'a', key: 'ka', sport: 'volleyball', discipline: 'volleyball' });
    expect(out[0]!.guessedSport).toBeUndefined();
    expect(out[1]).toBe(b); // two different sports: as it was
    expect(out[2]).toBe(c); // national teams play every sport: never
    expect(out[3]).toBe(known);
    expect(a.sport).toBe('other'); // the input is not changed
    const none = [b, c];
    expect(applyTeamSports(none, () => undefined)).toBe(none); // nothing found (offline): the same array
  });
});

describe('status and selections (time only, no scores)', () => {
  const mk = (id: string, start: number, len: number, extra: Partial<SportsEvent> = {}): SportsEvent => ({
    id, key: id, sport: 'football', discipline: 'football', international: false, title: id, participants: ['A', 'B'], separator: 'vs',
    start, stop: start + len, rawTitle: id, liveFlag: false, airings: [{ channelKey: 'x', programme: prog(id) }], ...extra,
  });

  it('red "live" only when the guide marks the airing live; on now otherwise is "on air"; a replay is a replay', () => {
    const on = { start: T0 - HOUR, stop: T0 + HOUR };
    expect(shownStatus({ ...on, liveFlag: true }, T0)).toBe('live');
    expect(shownStatus({ ...on, liveFlag: false }, T0)).toBe('onair'); // device report: an old match replayed, by time only
    expect(shownStatus({ ...on, liveFlag: true, replay: 'replay' }, T0)).toBe('replay');
    expect(shownStatus({ ...on, liveFlag: false, replay: 'highlights' }, T0)).toBe('replay');
    expect(shownStatus({ start: T0 + HOUR, stop: T0 + 2 * HOUR, liveFlag: true }, T0)).toBe('upcoming');
    expect(shownStatus({ start: T0 - 3 * HOUR, stop: T0 - HOUR, liveFlag: true }, T0)).toBe('finished');
    // The guide's marks: <live/>, "AO VIVO", "(AO VIVO)", "EN VIVO", "LIVE", "🔴".
    expect(parseEventTitle('🔴 Flamengo x Palmeiras').live).toBe(true);
    expect(parseEventTitle('Flamengo x Palmeiras').live).toBe(false);
    expect(parseEventTitle('Real Madrid x Barcelona (EN VIVO)').live).toBe(true);
    expect(parseEventTitle('Arsenal v Chelsea LIVE').live).toBe(true);
  });

  it('a later airing is a replay, never live, even when the guide says nothing', () => {
    const col = new EventCollector();
    const add = (title: string, start: number, extra: Partial<Programme> = {}) => { const p = prog(title, { category: 'Futebol', start, stop: start + 2 * HOUR, ...extra }); col.add(['c'], p, classifyProgramme(p, true)); };
    add('Flamengo x Palmeiras', T0 - 10 * HOUR, { live: true });
    add('Flamengo x Palmeiras', T0 - HOUR);
    const later = col.finish().find((e) => e.start === T0 - HOUR)!;
    expect(shownStatus(later, T0)).toBe('replay');
  });

  it('status comes from the time', () => {
    expect(eventStatus({ start: T0, stop: T0 + HOUR }, T0 - 1)).toBe('upcoming');
    expect(eventStatus({ start: T0, stop: T0 + HOUR }, T0)).toBe('live');
    expect(eventStatus({ start: T0, stop: T0 + HOUR }, T0 + HOUR)).toBe('finished');
  });

  it('hero: the most relevant live event (never a replay), else the next one', () => {
    const live = mk('live', T0 - HOUR, 2 * HOUR);
    const replay = mk('replay', T0 - HOUR, 2 * HOUR, { replay: 'replay', international: true });
    const intl = mk('intl', T0 - 30 * MINUTE, 2 * HOUR, { international: true, competition: 'Taça Mock das Nações' });
    expect(heroEvent([live, replay, intl], T0, () => false)!.id).toBe('intl');
    expect(heroEvent([live, replay], T0, () => false)!.id).toBe('live');
    const next = mk('next', T0 + HOUR, HOUR);
    expect(heroEvent([replay, next], T0, () => false)!.id).toBe('next');
    expect(heroEvent([replay], T0, () => false)).toBeUndefined();
  });

  it('featured: live first, then the next 24 h; replays left out; followed ranks first', () => {
    const a = mk('a', T0 + HOUR, HOUR);
    const b = mk('b', T0 - HOUR, 2 * HOUR);
    const r = mk('r', T0 - HOUR, 2 * HOUR, { replay: 'highlights' });
    const far = mk('far', T0 + 2 * DAY, HOUR);
    expect(featuredEvents([a, b, r, far], T0, () => false).map((e) => e.id)).toEqual(['b', 'a']);
    const c = mk('c', T0 - 10 * MINUTE, HOUR);
    expect(featuredEvents([b, c], T0, (e) => e.id === 'c').map((e) => e.id)).toEqual(['c', 'b']);
  });

  it('rails, recently finished and filters', () => {
    const live = mk('live', T0 - HOUR, 2 * HOUR);
    const done = mk('done', T0 - 3 * HOUR, HOUR);
    const old = mk('old', T0 - 12 * HOUR, HOUR);
    const later = mk('later', T0 + HOUR, HOUR, { sport: 'formula1', discipline: 'motorsport', participants: [] });
    expect(upcomingOf([later, live, done], T0, () => true).map((e) => e.id)).toEqual(['live', 'later']);
    expect(recentlyFinished([live, done, old], T0).map((e) => e.id)).toEqual(['done']);
    expect(matchesFilter(later, 'formula1')).toBe(true);
    expect(matchesFilter(later, 'football')).toBe(false);
    expect(matchesFilter({ sport: 'football', discipline: 'football', international: true }, 'international')).toBe(true);
  });

  it('sections: the sports "other" holds that are named surely get their own; the order is the market\'s, then by events', () => {
    const ev = (id: string, sport: SportsEvent['sport'], discipline: SportsEvent['discipline'], competition?: string) => mk(id, T0, HOUR, { sport, discipline, competition });
    expect(sectionOf(ev('a', 'other', 'americanfootball'))).toBe('americanfootball');
    expect(sectionOf(ev('b', 'other', 'icehockey'))).toBe('icehockey');
    expect(sectionOf(ev('c', 'ufc', 'combat'))).toBe('ufc'); // MMA keeps its own chip
    expect(sectionOf(ev('d', 'other', 'combat'))).toBe('combat'); // boxing, judo…
    expect(sectionOf(ev('e', 'formula1', 'motorsport'))).toBe('formula1');
    expect(sectionOf(ev('f', 'other', 'motorsport'))).toBe('motorsport'); // MotoGP, Stock Car…
    expect(sectionOf(ev('g', 'other', 'esports'))).toBe('other');
    expect(sectionOf(ev('h', 'other', 'other'))).toBe('other');
    const events = [
      ev('1', 'other', 'golf'), ev('2', 'other', 'rugby'), ev('3', 'other', 'rugby'), ev('4', 'other', 'handball'), ev('5', 'other', 'handball'),
      ev('6', 'other', 'handball'), ev('7', 'other', 'baseball'), ev('8', 'other', 'americanfootball'), ev('9', 'tennis', 'tennis'),
      ev('10', 'football', 'football'), ev('11', 'other', 'other'), ev('12', 'other', 'icehockey'),
    ];
    expect(sectionOrder(events)).toEqual(['football', 'tennis', 'americanfootball', 'icehockey', 'baseball', 'handball', 'rugby', 'golf', 'other']);
    expect(matchesFilter(events[0]!, 'golf')).toBe(true);
    expect(matchesFilter(events[0]!, 'other')).toBe(false);
    // A league most of a section's events share (an acronym, 60% at least) names it.
    expect(dominantLeague([ev('n1', 'other', 'americanfootball', 'NFL'), ev('n2', 'other', 'americanfootball', 'NFL'), ev('n3', 'other', 'americanfootball', 'NCAA')])).toBe('NFL');
    expect(dominantLeague([ev('n1', 'other', 'americanfootball', 'NFL'), ev('n3', 'other', 'americanfootball', 'NCAA')])).toBeUndefined();
    expect(dominantLeague([ev('l1', 'basketball', 'basketball', 'Liga Mock'), ev('l2', 'basketball', 'basketball', 'Liga Mock')])).toBeUndefined();
  });

  it('calendar days: today, the next days with events, past days only with catch-up', () => {
    const now = Date.UTC(2026, 11, 28, 12, 0);
    const today = startOfDay(now);
    const events = [mk('y', today - 5 * HOUR, HOUR), mk('t', now + HOUR, HOUR), mk('d2', today + 2 * DAY + 20 * HOUR, HOUR)];
    expect(calendarDays(events, now, 0).map((d) => d.offset)).toEqual([0, 1, 2]);
    expect(calendarDays(events, now, 3).map((d) => d.offset)).toEqual([-1, 0, 1, 2]);
    expect(calendarDays([], now, 3).map((d) => d.offset)).toEqual([0]);
    const onToday = eventsOnDay(events, today, now);
    expect(onToday.map((e) => e.id)).toEqual(['t']);
    expect(nowIndex([mk('a', now - 3 * HOUR, HOUR), mk('b', now - HOUR, 2 * HOUR), mk('c', now + HOUR, HOUR)], now)).toBe(1);
  });

  it('quality from a channel name', () => {
    expect(qualityOf('PT: Mock Desporto 1 HD')).toBe('HD');
    expect(qualityOf('Sport TV 1 FHD')).toBe('FHD');
    expect(qualityOf('Arena 4K')).toBe('4K');
    expect(qualityOf('Arena')).toBeUndefined();
  });
});
