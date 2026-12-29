import type { Programme } from '@nexus/core';
import {
  DAY, EventCollector, HOUR, MINUTE, calendarDays, classifyProgramme, displayTitle, competitionBase, competitionCovers, competitionKey, eventStatus, eventsOnDay,
  featuredEvents, followTargets, heroEvent, isFollowedEvent, isSportsChannel, matchesFilter, nowIndex, parseEventTitle, qualityOf, recentlyFinished,
  startOfDay, teamKey, upcomingOf, type SportsEvent,
} from './sportsModel';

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
    expect(parseEventTitle('Telejornal - Edição da Noite').participants).toEqual(['Telejornal', 'Edição da Noite']); // decided by the classifier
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
    // …but a football channel, a football competition or the word say so.
    expect(cls('Benfica vs Porto', 'Sports', true, 'benfica tv').sport).toBe('football');
    expect(cls('Flamengo x Palmeiras', 'Esportes', true, 'premiere 2 hd').sport).toBe('football');
    expect(cls('Brasileirão: Flamengo x Palmeiras', 'Esportes', true, 'sportv').sport).toBe('football');
  });

  it('the description names the sport when the title does not (device test: a volleyball match shown as football)', () => {
    const vb = classifyProgramme({ title: 'São José x Suzano', category: 'Esportes', description: 'Superliga Masculina de Vôlei 26/27, 11ª rodada. São José recebe o Suzano.' }, true, 'sportv 2');
    expect(vb).toMatchObject({ kind: 'event', sport: 'other', discipline: 'other' });
    expect(vb.guessedSport).toBeUndefined();
    expect(classifyProgramme({ title: 'Minas x Sesi', category: 'Esportes', description: 'Superliga Feminina: Minas recebe o Sesi.' }, true, 'sportv').sport).toBe('other');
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
    expect(cls('Ténis: M. Mockova vs J. Mockson', 'Ténis')).toMatchObject({ sport: 'other', discipline: 'tennis' });
    expect(cls('C. Alcaraz vs J. Sinner', 'Sports')).toMatchObject({ sport: 'other', discipline: 'tennis' });
    expect(cls('Boxe: Silva vs Costa', 'Desporto')).toMatchObject({ sport: 'other', discipline: 'combat' });
    expect(cls('Andebol: Benfica vs Porto', 'Desporto')).toMatchObject({ sport: 'other' });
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
    expect(two.finish().map((e) => e.sport).sort()).toEqual(['football', 'other']);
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

describe('status and selections (time only, no scores)', () => {
  const mk = (id: string, start: number, len: number, extra: Partial<SportsEvent> = {}): SportsEvent => ({
    id, key: id, sport: 'football', discipline: 'football', international: false, title: id, participants: ['A', 'B'], separator: 'vs',
    start, stop: start + len, rawTitle: id, liveFlag: false, airings: [{ channelKey: 'x', programme: prog(id) }], ...extra,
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
    expect(matchesFilter({ sport: 'football', international: true }, 'international')).toBe(true);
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
