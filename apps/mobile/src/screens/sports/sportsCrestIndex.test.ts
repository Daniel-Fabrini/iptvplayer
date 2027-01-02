import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCrestIndex, eventCrests, leagueSet, matchCompetition, matchTeam, type CrestIndexData } from './sportsCrestIndex';
import { loadCrestIndex, setCrestIndexForTests } from '../../data/crestIndex';

/** A small index in the generator's shape, with clubs as the owner's game names them (namesakes on purpose). */
const DATA: CrestIndexData = {
  v: 1,
  teams: [
    ['Botafogo', 'Botafogo', 'BR', 0, 'RJ', 'teams/botafogo.webp'],
    ['Botafogo-SP', 'Botafogo-SP', 'BR', 1, 'SP', 'teams/botafogo-sp.webp'],
    ['Botafogo-PB', 'Botafogo-PB', 'BR', 2, 'PB', 'teams/botafogo-pb.webp'],
    ['Atlético Mineiro', 'Atlético-MG', 'BR', 0, 'MG', 'teams/atletico-mineiro.webp'],
    ['Athletico Paranaense', 'Athletico-PR', 'BR', 0, 'PR', 'teams/athletico-paranaense.webp'],
    ['Atlético Goianiense', 'Atlético-GO', 'BR', 1, 'GO', 'teams/atletico-goianiense.webp'],
    ['Atlético CP', 'Atlético', 'PT', 2, '', 'teams/atletico-cp.webp'],
    ['Atlético de Madrid', 'Atlético', 'ES', 0, '', 'teams/atletico-de-madrid.webp', ['Atletico Madrid']],
    ['CD Nacional', 'Nacional', 'PT', 0, '', 'teams/cd-nacional.webp'],
    ['Club Nacional', 'Nacional', 'UY', 0, '', 'teams/club-nacional.webp'],
    ['Sporting CP', 'Sporting', 'PT', 0, '', 'teams/sporting-cp.webp'],
    ['Sporting CP B', 'Sporting B', 'PT', 1, '', 'teams/sporting-cp-b.webp'],
    ['Sporting Gijón', 'Gijón', 'ES', 1, '', 'teams/sporting-gijon.webp'],
    ['Inter de Milão', 'Inter', 'IT', 0, '', 'teams/inter-de-milao.webp', ['Inter Milan']],
    ['Inter Miami CF', 'Inter Miami', 'US', 0, '', 'teams/inter-miami-cf.webp'],
    ['Inter de Limeira', 'Inter Limeira', 'BR', 1, '', 'teams/inter-de-limeira.webp'],
    ['Internacional', 'Internacional', 'BR', 1, 'RS', 'teams/internacional.webp'],
    ['Esporte Clube Internacional', 'Inter-SM', 'BR', -1, 'RS', 'teams/esporte-clube-internacional.webp'],
    ['Fluminense', 'Fluminense', 'BR', 0, 'RJ', 'teams/fluminense.webp'],
    ['Fluminense EC', 'Fluminense PI', 'BR', 3, 'PI', 'teams/fluminense-ec.webp'],
    ['Vasco da Gama', 'Vasco', 'BR', 0, 'RJ', 'teams/vasco-da-gama.webp'],
    ['AD Vasco da Gama', 'Vasco AC', 'BR', -1, 'AC', 'teams/ad-vasco-da-gama.webp'],
    ['Al-Hilal SFC', 'Al-Hilal SFC', 'SA', 0, '', 'teams/al-hilal-sfc.webp'],
    ['Al Hilal Omdurman', 'Al Hilal', 'SD', -1, '', 'teams/al-hilal-omdurman.webp'],
    ['Al-Nassr FC', 'Al-Nassr', 'SA', 0, '', 'teams/al-nassr-fc.webp'],
    ['São Paulo', 'São Paulo', 'BR', 0, 'SP', 'teams/sao-paulo.webp'],
    ['Santos', 'Santos', 'BR', 0, 'SP', 'teams/santos.webp'],
    ['Bayern de Munique', 'Bayern', 'DE', 0, '', 'teams/bayern-de-munique.webp', ['Bayern Munich']],
    ['Orlando City SC', 'Orlando City', 'US', 0, '', 'teams/orlando-city.webp'],
    ['Atlanta United', 'Atlanta United', 'US', 0, '', 'teams/atlanta-united.webp'],
    ['FC Barcelona', 'Barcelona', 'ES', 0, '', 'teams/fc-barcelona.webp'],
    ['Tottenham Hotspur', 'Tottenham', 'GB', 0, '', 'teams/tottenham.webp', ['Spurs']],
    ['Rangers FC', 'Rangers', 'GB', 0, '', 'teams/rangers.webp'],
    ['Flamengo', 'Flamengo', 'BR', 0, 'RJ', 'teams/flamengo.webp'],
    ['Corinthians', 'Corinthians', 'BR', 0, 'SP', 'teams/corinthians.webp'],
  ],
  leagues: { mlb: { sport: 'baseball', teams: [
    ['New York Yankees', 'Yankees', 'US', 0, '', 'baseball/new-york-yankees.webp', ['Yankees', 'NY Yankees', 'Yanquis de Nueva York', 'Yanquis']],
    ['New York Mets', 'Mets', 'US', 0, '', 'baseball/new-york-mets.webp', ['Mets', 'NY Mets']],
    ['Boston Red Sox', 'Red Sox', 'US', 0, '', 'baseball/boston-red-sox.webp', ['Red Sox', 'Medias Rojas de Boston', 'Medias Rojas']],
    ['Chicago White Sox', 'White Sox', 'US', 0, '', 'baseball/chicago-white-sox.webp', ['White Sox', 'Medias Blancas']],
    ['Texas Rangers', 'Rangers', 'US', 0, '', 'baseball/texas-rangers.webp', ['Rangers', 'Rangers de Texas']],
    ['San Francisco Giants', 'Giants', 'US', 0, '', 'baseball/san-francisco-giants.webp', ['Giants', 'SF Giants']],
    ['St. Louis Cardinals', 'Cardinals', 'US', 0, '', 'baseball/st-louis-cardinals.webp', ['Cardinals', 'Cardenales de San Luis']],
    ['Detroit Tigers', 'Tigers', 'US', 0, '', 'baseball/detroit-tigers.webp', ['Tigers', 'Tigres de Detroit']],
    ['Minnesota Twins', 'Twins', 'US', 0, '', 'baseball/minnesota-twins.webp', ['Twins', 'Mellizos']],
    ['Athletics', "A's", 'US', 0, '', 'baseball/athletics.webp', ["A's", 'Oakland Athletics', "Oakland A's"]],
    ['Arizona Diamondbacks', 'Diamondbacks', 'US', 0, '', 'baseball/arizona-diamondbacks.webp', ['Diamondbacks', 'D-backs']],
    ['Los Angeles Dodgers', 'Dodgers', 'US', 0, '', 'baseball/los-angeles-dodgers.webp', ['Dodgers', 'LA Dodgers']],
    ['Los Angeles Angels', 'Angels', 'US', 0, '', 'baseball/los-angeles-angels.webp', ['Angels', 'LA Angels']],
  ] },
  nba: { sport: 'basketball', teams: [
    ['Los Angeles Lakers', 'Lakers', 'US', 0, '', 'basketball/los-angeles-lakers.webp', ['Lakers', 'LA Lakers', 'L.A. Lakers']],
    ['LA Clippers', 'Clippers', 'US', 0, '', 'basketball/la-clippers.webp', ['Clippers', 'Los Angeles Clippers', 'L.A. Clippers']],
    ['Boston Celtics', 'Celtics', 'US', 0, '', 'basketball/boston-celtics.webp', ['Celtics']],
    ['Philadelphia 76ers', '76ers', 'US', 0, '', 'basketball/philadelphia-76ers.webp', ['76ers', 'Sixers', 'Philadelphia']],
    ['Oklahoma City Thunder', 'Thunder', 'US', 0, '', 'basketball/oklahoma-city-thunder.webp', ['Thunder', 'OKC', 'OKC Thunder', 'Oklahoma City']],
    ['Golden State Warriors', 'Warriors', 'US', 0, '', 'basketball/golden-state-warriors.webp', ['Warriors', 'Golden State']],
    ['Miami Heat', 'Heat', 'US', 0, '', 'basketball/miami-heat.webp', ['Heat']],
    ['Orlando Magic', 'Magic', 'US', 0, '', 'basketball/orlando-magic.webp', ['Magic']],
    ['Atlanta Hawks', 'Hawks', 'US', 0, '', 'basketball/atlanta-hawks.webp', ['Hawks']],
    ['San Antonio Spurs', 'Spurs', 'US', 0, '', 'basketball/san-antonio-spurs.webp', ['Spurs']],
    ['Toronto Raptors', 'Raptors', 'CA', 0, '', 'basketball/toronto-raptors.webp', ['Raptors']],
    ['Portland Trail Blazers', 'Trail Blazers', 'US', 0, '', 'basketball/portland-trail-blazers.webp', ['Trail Blazers', 'Blazers', 'Trailblazers']],
    ['Sacramento Kings', 'Kings', 'US', 0, '', 'basketball/sacramento-kings.webp', ['Kings']],
  ] },
  nhl: { sport: 'icehockey', teams: [
    ['New York Rangers', 'Rangers', 'US', 0, '', 'hockey/new-york-rangers.webp', ['Rangers', 'NY Rangers']],
    ['Los Angeles Kings', 'Kings', 'US', 0, '', 'hockey/los-angeles-kings.webp', ['Kings', 'LA Kings']],
    ['Montréal Canadiens', 'Canadiens', 'CA', 0, '', 'hockey/montreal-canadiens.webp', ['Canadiens', 'Habs', 'Montreal Canadiens']],
    ['Toronto Maple Leafs', 'Maple Leafs', 'CA', 0, '', 'hockey/toronto-maple-leafs.webp', ['Maple Leafs', 'Leafs'], '#0d185f'],
    ['Vegas Golden Knights', 'Golden Knights', 'US', 0, '', 'hockey/vegas-golden-knights.webp', ['Golden Knights', 'Vegas']],
    ['Utah Mammoth', 'Mammoth', 'US', 0, '', 'hockey/utah-mammoth.webp', ['Mammoth', 'Utah Hockey Club', 'Utah']],
    ['Florida Panthers', 'Panthers', 'US', 0, '', 'hockey/florida-panthers.webp', ['Panthers']],
    ['Winnipeg Jets', 'Jets', 'CA', 0, '', 'hockey/winnipeg-jets.webp', ['Jets']],
  ] },
  nfl: { sport: 'americanfootball', teams: [
    ['New York Giants', 'Giants', 'US', 0, '', 'american-football/new-york-giants.webp', ['Giants', 'NY Giants', 'Gigantes de Nueva York'], '#163d9e'],
    ['New York Jets', 'Jets', 'US', 0, '', 'american-football/new-york-jets.webp', ['Jets', 'NY Jets'], '#01562f'],
    ['Arizona Cardinals', 'Cardinals', 'US', 0, '', 'american-football/arizona-cardinals.webp', ['Cardinals', 'Cardenales de Arizona']],
    ['Carolina Panthers', 'Panthers', 'US', 0, '', 'american-football/carolina-panthers.webp', ['Panthers']],
    ['Dallas Cowboys', 'Cowboys', 'US', 0, '', 'american-football/dallas-cowboys.webp', ['Cowboys', 'Vaqueros de Dallas']],
    ['San Francisco 49ers', '49ers', 'US', 0, '', 'american-football/san-francisco-49ers.webp', ['49ers', 'Niners', 'SF 49ers']],
    ['Los Angeles Rams', 'Rams', 'US', 0, '', 'american-football/los-angeles-rams.webp', ['Rams', 'LA Rams']],
    ['Los Angeles Chargers', 'Chargers', 'US', 0, '', 'american-football/los-angeles-chargers.webp', ['Chargers', 'LA Chargers']],
  ] },
  nbb: { sport: 'basketball', teams: [
    ['Flamengo', 'Flamengo', 'BR', 0, '', 'nbb/flamengo.webp', ['Flamengo', 'Flamengo Basquete']],
    ['Sesi Franca', 'Franca', 'BR', 0, '', 'nbb/sesi-franca.webp', ['Franca', 'Sesi Franca Basquete']],
    ['KTO Minas', 'Minas', 'BR', 0, '', 'nbb/kto-minas.webp', ['Minas', 'Minas Tênis Clube']],
    ['Corinthians', 'Corinthians', 'BR', 0, '', 'nbb/corinthians.webp', ['Corinthians']],
    ['União Corinthians', 'União Corinthians', 'BR', 0, '', 'nbb/uniao-corinthians.webp', ['União Corinthians']],
    ['Mogi Basquete', 'Mogi', 'BR', 0, '', 'nbb/mogi-basquete.webp', ['Mogi', 'Mogi das Cruzes']],
    ['São José dos Campos Basketball', 'São José dos Campos', 'BR', 0, '', 'nbb/sao-jose-dos-campos-basketball.webp', ['São José dos Campos', 'São José']],
    ['Botafogo', 'Botafogo', 'BR', 0, '', 'nbb/botafogo.webp', ['Botafogo']],
    ['Pinheiros', 'Pinheiros', 'BR', 0, '', 'nbb/pinheiros.webp', ['Pinheiros']],
  ] },
  'superliga-f': { sport: 'volleyball', teams: [
    ['Gerdau Minas', 'Minas', 'BR', 0, '', 'volleyball-f/gerdau-minas.webp', ['Minas', 'Minas Tênis Clube']],
    ['Dentil Praia Clube', 'Praia Clube', 'BR', 0, '', 'volleyball-f/dentil-praia-clube.webp', ['Praia Clube', 'Praia']],
    ['Sesc RJ Flamengo', 'Flamengo', 'BR', 0, '', 'volleyball-f/sesc-rj-flamengo.webp', ['Flamengo', 'Sesc Flamengo']],
    ['Pinheiros', 'Pinheiros', 'BR', 0, '', 'volleyball-f/pinheiros.webp', ['Pinheiros']],
    ['Fluminense', 'Fluminense', 'BR', 0, '', 'volleyball-f/fluminense.webp', ['Fluminense']],
  ] },
  'superliga-m': { sport: 'volleyball', teams: [
    ['Minas Tênis Clube', 'Minas', 'BR', 0, '', 'volleyball-m/minas-tenis-clube.webp', ['Minas']],
    ['Praia Clube', 'Praia', 'BR', 0, '', 'volleyball-m/praia-clube.webp', ['Praia', 'Praia Clube']],
    ['Viapol Vôlei São José', 'São José', 'BR', 0, '', 'volleyball-m/viapol-volei-sao-jose.webp', ['São José', 'Vôlei São José', 'São José dos Campos']],
    ['Suzano Vôlei', 'Suzano', 'BR', 0, '', 'volleyball-m/suzano-volei.webp', ['Suzano']],
    ['Sada Cruzeiro', 'Cruzeiro', 'BR', 0, '', 'volleyball-m/sada-cruzeiro.webp', ['Cruzeiro', 'Sada Cruzeiro']],
    ['Sesi Vôlei', 'Sesi', 'BR', 0, '', 'volleyball-m/sesi-volei.webp', ['Sesi']],
  ] },
  'superliga-b': { sport: 'volleyball', teams: [
    ['Joinville Vôlei', 'Joinville', 'BR', 0, '', 'volleyball-b/joinville-volei.webp', ['Joinville']],
    ['Praia Grande', 'Praia Grande', 'BR', 0, '', 'volleyball-b/praia-grande.webp', ['Praia Grande']],
    ['Sesi', 'Sesi', 'BR', 0, '', 'volleyball-b/sesi.webp', ['Sesi', 'Sesi Vôlei']],
    ['Flamengo', 'Flamengo', 'BR', 0, '', 'volleyball-b/flamengo.webp', ['Flamengo']],
    ['Vila Nova F.C.', 'Vila Nova', 'BR', 0, '', 'volleyball-b/vila-nova-f-c.webp', ['Vila Nova']],
    ['Elase', 'Elase', 'BR', 0, '', 'volleyball-b/elase.webp', ['Elase'], '#1414a8'],
  ] } },
  comps: [
    ['L:BRA:0', 'BR', 0, '', 'comps/l-1-0_serie-a.webp', 'Brasileirão', 'Brasileirão Série A', 'Campeonato Brasileiro Série A', 'Série A'],
    ['L:ITA:0', 'IT', 0, '', 'comps/l-4-0_serie-a.webp', 'Serie A', 'Campeonato Italiano'],
    ['E:SP', 'BR', -1, 'SP', 'comps/e-sp_campeonato-paulista.webp', 'Campeonato Paulista', 'Paulistão'],
    ['LIB', '', -1, '', 'comps/lib_libertadores.webp', 'Libertadores', 'Copa Libertadores'],
  ],
};
const index = buildCrestIndex(DATA);
const team = (name: string, ctx = {}) => matchTeam(index, name, ctx)?.full;
const football = (participants: [string, string], competition?: string, country?: string) => eventCrests(index, { participants, competition, country, discipline: 'football' });

describe('bundled crests: matching (a wrong crest is worse than initials)', () => {
  it('a full name or an alias, whatever the spelling (accents, club words, states, short forms)', () => {
    expect(team('Atlético-MG')).toBe('Atlético Mineiro');
    expect(team('Atlético Mineiro')).toBe('Atlético Mineiro');
    expect(team('Atl. Mineiro')).toBe('Atlético Mineiro');
    expect(team('ATLETICO MG')).toBe('Atlético Mineiro');
    expect(team('Athletico-PR')).toBe('Athletico Paranaense');
    expect(team('Sao Paulo FC')).toBe('São Paulo');
    expect(team('Bayern Munich')).toBe('Bayern de Munique'); // an alias of the set
    expect(team('Atletico Madrid')).toBe('Atlético de Madrid');
    expect(team('Al Nassr')).toBe('Al-Nassr FC');
    expect(team('Al-Nassr FC')).toBe('Al-Nassr FC');
    // Arabic article spellings: space, hyphen, non-breaking hyphen (U+2011), club words — one key; "Alain" is another name.
    expect(team('Al\u2011Nassr')).toBe('Al-Nassr FC');
    expect(team('AL NASSR')).toBe('Al-Nassr FC');
    expect(team('Al-Hilal SFC', { country: 'SA' })).toBe('Al-Hilal SFC');
    expect(team('Al Hilal SFC', { country: 'SA' })).toBe('Al-Hilal SFC');
    expect(team('Alnassr')).toBeUndefined();
  });

  it('B teams and youth sides never take the first team\'s crest', () => {
    expect(team('Sporting B')).toBe('Sporting CP B');
    expect(team('Sporting CP B')).toBe('Sporting CP B');
    expect(team('Santos Sub-20')).toBeUndefined();
    expect(team('Santos (F)')).toBeUndefined();
    expect(team('Fluminense Feminino')).toBeUndefined();
  });

  it('namesakes need context: the competition\'s country / state, else the other side\'s country', () => {
    expect(team('Nacional')).toBeUndefined();
    expect(team('Nacional', { country: 'PT' })).toBe('CD Nacional');
    expect(team('Nacional', { country: 'UY' })).toBe('Club Nacional');
    expect(team('Atlético')).toBeUndefined();
    expect(team('Atlético', { country: 'ES' })).toBe('Atlético de Madrid');
    expect(team('Atlético', { country: 'PT' })).toBe('Atlético CP');
    expect(team('Atlético', { country: 'BR' })).toBeUndefined();
    // All in one country, one clearly higher (Série A / state level): that one.
    expect(team('Fluminense')).toBe('Fluminense');
    expect(team('Internacional', { country: 'BR' })).toBe('Internacional');
  });

  it('a short name only when it is the only one, or the context agrees', () => {
    expect(team('Inter')).toBeUndefined(); // Inter Miami, Inter de Limeira, Inter-SM around
    expect(team('Inter', { country: 'BR' })).toBeUndefined(); // "Inter" against a Brazilian side is not Inter de Milão
    expect(team('Inter', { country: 'IT' })).toBe('Inter de Milão');
    expect(team('Vasco')).toBe('Vasco da Gama'); // "Vasco AC" is a state-level club of the same country
    expect(team('Al Hilal')).toBeUndefined(); // Al-Hilal SFC or Al Hilal Omdurman
    expect(team('Al-Hilal', { country: 'SA' })).toBe('Al-Hilal SFC');
  });

  it('device report: Botafogo RJ for "Botafogo"; never in a Campeonato Paulista match (Botafogo-SP plays there)', () => {
    expect(team('Botafogo')).toBe('Botafogo');
    expect(team('Botafogo-SP')).toBe('Botafogo-SP');
    expect(team('Botafogo', { country: 'BR', state: 'SP' })).toBeUndefined();
    expect(football(['Santos', 'Botafogo'], undefined, 'BR')?.sides).toEqual(['./crests/teams/santos.webp', './crests/teams/botafogo.webp']);
    expect(football(['Santos', 'Botafogo'], 'Campeonato Paulista')?.sides).toEqual(['./crests/teams/santos.webp', undefined]);
  });

  it('competitions: their names in pt / es / en, sponsored or longer forms; a shared name needs the country', () => {
    expect(matchCompetition(index, 'Brasileirão Série A 2026')?.key).toBe('L:BRA:0');
    expect(matchCompetition(index, 'Campeonato Brasileiro Série A')?.key).toBe('L:BRA:0');
    expect(matchCompetition(index, 'Brasileirão Série A Betano')?.key).toBe('L:BRA:0');
    expect(matchCompetition(index, 'Paulistão')?.key).toBe('E:SP');
    expect(matchCompetition(index, 'Série A')).toBeUndefined(); // Brazil or Italy
    expect(matchCompetition(index, 'Série A', { country: 'IT' })?.key).toBe('L:ITA:0');
    expect(matchCompetition(index, 'Copa Libertadores')?.key).toBe('LIB');
    expect(matchCompetition(index, 'Liga Mock')).toBeUndefined();
  });

  it('an event: the competition gives the context; the other side\'s country next; football only', () => {
    expect(football(['Inter', 'Internacional'], 'Libertadores')?.sides).toEqual([undefined, './crests/teams/internacional.webp']);
    expect(football(['Inter', 'Santos'])?.sides).toEqual([undefined, './crests/teams/santos.webp']); // Santos is Brazilian: "Inter" is not Inter de Milão
    expect(football(['Nacional', 'Sporting'])?.sides).toEqual(['./crests/teams/cd-nacional.webp', './crests/teams/sporting-cp.webp']); // Sporting is Portuguese
    expect(football(['Al-Hilal', 'Al-Nassr'])?.sides).toEqual(['./crests/teams/al-hilal-sfc.webp', './crests/teams/al-nassr-fc.webp']);
    expect(football(['Santos', 'São Paulo'], 'Brasileirão Série A')?.comp).toBe('./crests/comps/l-1-0_serie-a.webp');
    expect(eventCrests(index, { participants: ['Santos', 'São Paulo'], discipline: 'futsal' })).toBeUndefined();
    expect(football(['Mock FC Aurora', 'Mock United'])).toBeUndefined();
  });
});

describe('bundled NBA logos: basketball only', () => {
  const nba = (name: string) => matchTeam(leagueSet(index, 'nba')!, name)?.full;
  const basket = (participants: [string, string], competition = 'NBA', country?: string) => eventCrests(index, { participants, competition, country, discipline: 'basketball' });

  it('full names, nicknames, city forms and pt / es spellings; no context needed', () => {
    expect(nba('Los Angeles Lakers')).toBe('Los Angeles Lakers');
    expect(nba('Lakers')).toBe('Los Angeles Lakers');
    expect(nba('L.A. Lakers')).toBe('Los Angeles Lakers');
    expect(nba('LA Lakers')).toBe('Los Angeles Lakers');
    expect(nba('Los Ángeles Lakers')).toBe('Los Angeles Lakers');
    expect(nba('Los Angeles Clippers')).toBe('LA Clippers');
    expect(nba('Sixers')).toBe('Philadelphia 76ers');
    expect(nba('76ers')).toBe('Philadelphia 76ers');
    expect(nba('OKC')).toBe('Oklahoma City Thunder');
    expect(nba('OKC Thunder')).toBe('Oklahoma City Thunder');
    expect(nba('Golden State')).toBe('Golden State Warriors');
    expect(nba('Trailblazers')).toBe('Portland Trail Blazers');
    expect(nba('Blazers')).toBe('Portland Trail Blazers');
    // The event's country (a Brazilian channel, a Canadian team) does not get in the way.
    expect(basket(['Toronto Raptors', 'Celtics'], 'NBA', 'BR')?.sides).toEqual(['./crests/basketball/toronto-raptors.webp', './crests/basketball/boston-celtics.webp']);
  });

  it('a city with two teams names neither; other teams of the same names are not NBA teams', () => {
    expect(nba('Los Angeles')).toBeUndefined();
    expect(nba('LA')).toBeUndefined();
    expect(nba('South Bay Lakers')).toBeUndefined(); // G League
    expect(nba('Lakers B')).toBeUndefined();
    expect(nba('Celtics Feminino')).toBeUndefined();
  });

  it('never across sports: no football club takes an NBA logo, no basketball team a football crest', () => {
    expect(nba('Inter Miami')).toBeUndefined();
    expect(nba('Orlando City')).toBeUndefined();
    expect(nba('Atlanta United')).toBeUndefined();
    expect(team('Miami Heat')).toBeUndefined();
    expect(team('Orlando Magic')).toBeUndefined();
    // "Spurs": Tottenham in football, San Antonio in basketball.
    expect(team('Spurs')).toBe('Tottenham Hotspur');
    expect(nba('Spurs')).toBe('San Antonio Spurs');
    expect(eventCrests(index, { participants: ['Inter Miami', 'Orlando City'], discipline: 'football' })?.sides).toEqual(['./crests/teams/inter-miami-cf.webp', './crests/teams/orlando-city.webp']);
    expect(basket(['Inter Miami', 'Orlando City'])).toBeUndefined();
    expect(eventCrests(index, { participants: ['Miami Heat', 'Orlando Magic'], discipline: 'football' })).toBeUndefined();
    // Barcelona's basketball side is not the football club, and not an NBA team.
    expect(basket(['Barcelona', 'Real Madrid'], 'Euroliga')).toBeUndefined();
    expect(basket(['Barcelona', 'Lakers'], 'Amistoso')?.sides).toEqual([undefined, './crests/basketball/los-angeles-lakers.webp']);
    // Other sports: nothing.
    expect(eventCrests(index, { participants: ['Lakers', 'Celtics'], discipline: 'volleyball' })).toBeUndefined();
  });
});

describe('bundled MLB logos: baseball only, never another league', () => {
  const mlb = (name: string) => matchTeam(leagueSet(index, 'mlb')!, name)?.full;
  const ball = (participants: [string, string], competition: string | undefined = 'MLB') => eventCrests(index, { participants, competition, discipline: 'baseball' });

  it('full names, nicknames and the pt / es forms guides use; no context needed', () => {
    expect(mlb('New York Yankees')).toBe('New York Yankees');
    expect(mlb('Yankees')).toBe('New York Yankees');
    expect(mlb('NY Yankees')).toBe('New York Yankees');
    expect(mlb('Yanquis de Nueva York')).toBe('New York Yankees');
    expect(mlb('Medias Rojas')).toBe('Boston Red Sox');
    expect(mlb("A's")).toBe('Athletics');
    expect(mlb('Oakland A’s')).toBe('Athletics');
    expect(mlb('D-backs')).toBe('Arizona Diamondbacks');
    expect(mlb('St Louis Cardinals')).toBe('St. Louis Cardinals');
    expect(ball(['Yankees', 'Red Sox'])?.sides).toEqual(['./crests/baseball/new-york-yankees.webp', './crests/baseball/boston-red-sox.webp']);
    expect(ball(['Dodgers', 'Giants'], undefined)?.sides).toEqual(['./crests/baseball/los-angeles-dodgers.webp', './crests/baseball/san-francisco-giants.webp']);
  });

  it('a city with two teams names neither; "Sox" alone is either', () => {
    expect(mlb('New York')).toBeUndefined();
    expect(mlb('Chicago')).toBeUndefined();
    expect(mlb('Los Angeles')).toBeUndefined();
    expect(mlb('Sox')).toBeUndefined();
  });

  it('never across sports: "Rangers", "Giants", "Cardinals" are baseball teams only in baseball', () => {
    expect(eventCrests(index, { participants: ['Rangers', 'Celtic'], discipline: 'football' })?.sides).toEqual(['./crests/teams/rangers.webp', undefined]);
    expect(ball(['Rangers', 'Astros'])?.sides).toEqual(['./crests/baseball/texas-rangers.webp', undefined]);
    expect(eventCrests(index, { participants: ['Giants', 'Cowboys'], competition: 'NFL', discipline: 'americanfootball' })?.sides?.[0]).toBe('./crests/american-football/new-york-giants.webp#plate=163d9e'); // the NFL's
    expect(eventCrests(index, { participants: ['Rangers', 'Bruins'], competition: 'NHL', discipline: 'icehockey' })?.sides).toEqual(['./crests/hockey/new-york-rangers.webp', undefined]); // the NHL's Rangers
    expect(eventCrests(index, { participants: ['Cardinals', 'Rams'], competition: 'NFL', discipline: 'americanfootball' })?.sides).toEqual(['./crests/american-football/arizona-cardinals.webp', './crests/american-football/los-angeles-rams.webp']);
    expect(eventCrests(index, { participants: ['Yankees', 'Mets'], discipline: 'basketball' })).toBeUndefined();
    expect(matchTeam(index, 'Yankees')).toBeUndefined();
    expect(matchTeam(leagueSet(index, 'nba')!, 'Giants')).toBeUndefined();
  });

  it('another league of the same sport gets none: KBO / NPB / college teams share the nicknames', () => {
    expect(ball(['Twins', 'Tigers'], 'KBO')).toBeUndefined(); // LG Twins, Kia Tigers
    // The league named only in the guide's title (not read as the competition).
    expect(eventCrests(index, { participants: ['Twins', 'Tigers'], rawTitle: 'KBO: Twins x Tigers', discipline: 'baseball' })).toBeUndefined();
    expect(eventCrests(index, { participants: ['Twins', 'Tigers'], rawTitle: 'MLB: Twins x Tigers', discipline: 'baseball' })?.sides).toHaveLength(2);
    expect(ball(['Giants', 'Tigers'], 'NPB')).toBeUndefined(); // Yomiuri Giants, Hanshin Tigers
    expect(ball(['Tigres', 'Cardenales'], 'Liga Venezolana (LVBP)')).toBeUndefined();
    expect(ball(['Cardinals', 'Tigers'], 'College World Series')).toBeUndefined();
    expect(eventCrests(index, { participants: ['Lakers', 'Celtics'], competition: 'WNBA', discipline: 'basketball' })).toBeUndefined();
    expect(eventCrests(index, { participants: ['Lakers', 'Celtics'], competition: 'NBA Finals', discipline: 'basketball' })?.sides).toHaveLength(2);
  });
});

describe('bundled NHL logos: ice hockey only', () => {
  const nhl = (name: string) => matchTeam(leagueSet(index, 'nhl')!, name)?.full;
  const hockey = (participants: [string, string], competition: string | undefined = 'NHL') => eventCrests(index, { participants, competition, discipline: 'icehockey' });

  it('full names, nicknames and city forms; a mostly white logo comes with its plate (its poster tile\'s colour)', () => {
    expect(nhl('Habs')).toBe('Montréal Canadiens');
    expect(nhl('Montreal Canadiens')).toBe('Montréal Canadiens');
    expect(nhl('NY Rangers')).toBe('New York Rangers');
    expect(nhl('Vegas')).toBe('Vegas Golden Knights');
    expect(nhl('Utah Hockey Club')).toBe('Utah Mammoth');
    expect(hockey(['Leafs', 'Habs'])?.sides).toEqual(['./crests/hockey/toronto-maple-leafs.webp#plate=0d185f', './crests/hockey/montreal-canadiens.webp']);
  });

  it('never across sports or leagues: Rangers, Kings, Panthers and Jets of other sports, AHL / KHL games', () => {
    expect(hockey(['Rangers', 'Kings'])?.sides).toEqual(['./crests/hockey/new-york-rangers.webp', './crests/hockey/los-angeles-kings.webp']);
    expect(eventCrests(index, { participants: ['Rangers', 'Astros'], competition: 'MLB', discipline: 'baseball' })?.sides).toEqual(['./crests/baseball/texas-rangers.webp', undefined]);
    expect(eventCrests(index, { participants: ['Rangers', 'Celtic'], discipline: 'football' })?.sides).toEqual(['./crests/teams/rangers.webp', undefined]);
    expect(eventCrests(index, { participants: ['Kings', 'Lakers'], competition: 'NBA', discipline: 'basketball' })?.sides).toEqual(['./crests/basketball/sacramento-kings.webp', './crests/basketball/los-angeles-lakers.webp']);
    expect(eventCrests(index, { participants: ['Panthers', 'Jets'], competition: 'NFL', discipline: 'americanfootball' })?.sides).toEqual(['./crests/american-football/carolina-panthers.webp', './crests/american-football/new-york-jets.webp#plate=01562f']);
    expect(hockey(['Rangers', 'Kings'], 'AHL')).toBeUndefined(); // Hartford Wolf Pack's league; other teams
    expect(hockey(['Jets', 'Panthers'], 'KHL')).toBeUndefined();
    expect(nhl('Los Angeles')).toBeUndefined();
  });
});

describe('bundled NFL logos: American football only', () => {
  const nfl = (name: string) => matchTeam(leagueSet(index, 'nfl')!, name)?.full;
  const gridiron = (participants: [string, string], competition: string | undefined = 'NFL') => eventCrests(index, { participants, competition, discipline: 'americanfootball' });

  it('full names, nicknames, city and Spanish forms; New York and Los Angeles alone name no team', () => {
    expect(nfl('Niners')).toBe('San Francisco 49ers');
    expect(nfl('Vaqueros de Dallas')).toBe('Dallas Cowboys');
    expect(nfl('Gigantes de Nueva York')).toBe('New York Giants');
    expect(nfl('LA Rams')).toBe('Los Angeles Rams');
    expect(nfl('New York')).toBeUndefined();
    expect(nfl('Los Angeles')).toBeUndefined();
    expect(gridiron(['Cowboys', 'Giants'])?.sides).toEqual(['./crests/american-football/dallas-cowboys.webp', './crests/american-football/new-york-giants.webp#plate=163d9e']);
  });

  it('never across sports or leagues: MLB Giants / Cardinals, NHL Panthers / Jets, college and CFL games', () => {
    expect(eventCrests(index, { participants: ['Giants', 'Dodgers'], competition: 'MLB', discipline: 'baseball' })?.sides?.[0]).toBe('./crests/baseball/san-francisco-giants.webp');
    expect(eventCrests(index, { participants: ['Cardinals', 'Cubs'], competition: 'MLB', discipline: 'baseball' })?.sides?.[0]).toBe('./crests/baseball/st-louis-cardinals.webp');
    expect(eventCrests(index, { participants: ['Panthers', 'Jets'], competition: 'NHL', discipline: 'icehockey' })?.sides).toEqual(['./crests/hockey/florida-panthers.webp', './crests/hockey/winnipeg-jets.webp']);
    expect(gridiron(['Panthers', 'Cardinals'], 'NCAA Football')).toBeUndefined(); // Pitt Panthers, Louisville Cardinals
    expect(eventCrests(index, { participants: ['Cowboys', 'Giants'], rawTitle: 'College Football: Cowboys x Giants', discipline: 'americanfootball' })).toBeUndefined();
    expect(gridiron(['Chargers', 'Rams'], 'CFL')).toBeUndefined();
    expect(eventCrests(index, { participants: ['Giants', 'Jets'], discipline: 'football' })).toBeUndefined();
  });
});

describe('bundled NBB logos: basketball only, beside the NBA\'s', () => {
  const basket = (participants: [string, string], competition?: string, rawTitle?: string) => eventCrests(index, { participants, competition, rawTitle, discipline: 'basketball' });

  it('the clubs by the names guides use, with or without the league named', () => {
    expect(basket(['Flamengo', 'Franca'], 'NBB')?.sides).toEqual(['./crests/nbb/flamengo.webp', './crests/nbb/sesi-franca.webp']);
    expect(basket(['Minas Tênis Clube', 'Mogi das Cruzes'])?.sides).toEqual(['./crests/nbb/kto-minas.webp', './crests/nbb/mogi-basquete.webp']);
    expect(basket(['São José', 'Corinthians'], 'NBB Caixa')?.sides).toEqual(['./crests/nbb/sao-jose-dos-campos-basketball.webp', './crests/nbb/corinthians.webp']);
    expect(basket(['União Corinthians', 'Botafogo'])?.sides).toEqual(['./crests/nbb/uniao-corinthians.webp', './crests/nbb/botafogo.webp']);
    // An NBA game in the same listing family still gets the NBA logos; a Brazilian club against an NBA side, each its own.
    expect(basket(['Flamengo', 'Lakers'], 'Amistoso')?.sides).toEqual(['./crests/nbb/flamengo.webp', './crests/basketball/los-angeles-lakers.webp']);
  });

  it('football and basketball never cross: the shared names take their own sport\'s crest', () => {
    expect(eventCrests(index, { participants: ['Flamengo', 'Corinthians'], discipline: 'football' })?.sides).toEqual(['./crests/teams/flamengo.webp', './crests/teams/corinthians.webp']);
    expect(basket(['Flamengo', 'Corinthians'])?.sides).toEqual(['./crests/nbb/flamengo.webp', './crests/nbb/corinthians.webp']);
    expect(eventCrests(index, { participants: ['Franca', 'Mogi'], discipline: 'volleyball' })).toBeUndefined();
  });

  it('another league gets none of them: the NBA, the women\'s league (LBF)', () => {
    expect(basket(['Flamengo', 'Franca'], 'NBA')).toBeUndefined();
    expect(basket(['Minas', 'Corinthians'], undefined, 'LBF: Minas x Corinthians')).toBeUndefined();
    expect(basket(['Minas', 'Corinthians'], 'Basquete Feminino')).toBeUndefined();
    expect(basket(['Lakers', 'Celtics'], 'NBB')).toBeUndefined(); // an NBB listing is no NBA game
  });
});

describe('bundled Superliga logos: volleyball only, women\'s and men\'s', () => {
  const volley = (participants: [string, string], competition?: string, rawTitle?: string) => eventCrests(index, { participants, competition, rawTitle, discipline: 'volleyball' });

  it('device report: "São José x Suzano" is volleyball, with both crests', () => {
    expect(volley(['São José', 'Suzano'])?.sides).toEqual(['./crests/volleyball-m/viapol-volei-sao-jose.webp', './crests/volleyball-m/suzano-volei.webp']);
    expect(volley(['São José', 'Suzano'], 'Superliga Masculina')?.sides).toHaveLength(2);
  });

  it('the listing\'s gender picks the set; unsaid, a club both have takes the women\'s set\'s logo (their fixed order)', () => {
    expect(volley(['Minas', 'Praia Clube'], 'Superliga Feminina')?.sides).toEqual(['./crests/volleyball-f/gerdau-minas.webp', './crests/volleyball-f/dentil-praia-clube.webp']);
    expect(volley(['Minas', 'Praia Clube'], 'Superliga Masculina')?.sides).toEqual(['./crests/volleyball-m/minas-tenis-clube.webp', './crests/volleyball-m/praia-clube.webp']);
    expect(volley(['Minas', 'Praia'])?.sides).toEqual(['./crests/volleyball-f/gerdau-minas.webp', './crests/volleyball-f/dentil-praia-clube.webp']);
    expect(volley(['Minas', 'Suzano'], 'Superliga Feminina')?.sides).toEqual(['./crests/volleyball-f/gerdau-minas.webp', undefined]); // no women's Suzano
  });

  it('each sport its own: football, NBB basketball and volleyball never cross', () => {
    expect(volley(['Flamengo', 'Fluminense'])?.sides).toEqual(['./crests/volleyball-f/sesc-rj-flamengo.webp', './crests/volleyball-f/fluminense.webp']);
    expect(eventCrests(index, { participants: ['Flamengo', 'Corinthians'], discipline: 'football' })?.sides?.[0]).toBe('./crests/teams/flamengo.webp');
    expect(eventCrests(index, { participants: ['Minas', 'Pinheiros'], discipline: 'basketball' })?.sides).toEqual(['./crests/nbb/kto-minas.webp', './crests/nbb/pinheiros.webp']);
    expect(volley(['Minas', 'Pinheiros'], 'Superliga Feminina')?.sides).toEqual(['./crests/volleyball-f/gerdau-minas.webp', './crests/volleyball-f/pinheiros.webp']);
    expect(volley(['Cruzeiro', 'São José'], 'Superliga Masculina')?.sides).toEqual(['./crests/volleyball-m/sada-cruzeiro.webp', './crests/volleyball-m/viapol-volei-sao-jose.webp']);
    expect(eventCrests(index, { participants: ['São José', 'Corinthians'], discipline: 'basketball' })?.sides?.[0]).toBe('./crests/nbb/sao-jose-dos-campos-basketball.webp');
    expect(volley(['Minas', 'Praia'], 'VNL')).toBeUndefined(); // another competition (national teams)
  });
});

describe('bundled Superliga B logos: volleyball only, the main Superliga first', () => {
  const volley = (participants: [string, string], competition?: string) => eventCrests(index, { participants, competition, discipline: 'volleyball' });

  it('a "Superliga B" listing uses its own clubs\' logos, also for names the main Superliga has', () => {
    expect(volley(['Joinville', 'Praia Grande'], 'Superliga B')?.sides).toEqual(['./crests/volleyball-b/joinville-volei.webp', './crests/volleyball-b/praia-grande.webp']);
    expect(volley(['Sesi', 'Flamengo'], 'Superliga B Masculina')?.sides).toEqual(['./crests/volleyball-b/sesi.webp', './crests/volleyball-b/flamengo.webp']);
    expect(volley(['Elase', 'Joinville'], 'Superliga B')?.sides?.[0]).toBe('./crests/volleyball-b/elase.webp#plate=1414a8');
  });

  it('elsewhere a club both have takes the main Superliga\'s logo; Superliga B clubs alone still resolve', () => {
    expect(volley(['Sesi', 'Suzano'], 'Superliga Masculina')?.sides).toEqual(['./crests/volleyball-m/sesi-volei.webp', './crests/volleyball-m/suzano-volei.webp']);
    expect(volley(['Flamengo', 'Fluminense'])?.sides).toEqual(['./crests/volleyball-f/sesc-rj-flamengo.webp', './crests/volleyball-f/fluminense.webp']);
    expect(volley(['Joinville', 'Vila Nova'])?.sides).toEqual(['./crests/volleyball-b/joinville-volei.webp', './crests/volleyball-b/vila-nova-f-c.webp']);
  });

  it('never across sports: Vila Nova and Flamengo of football, Brasília of the NBB', () => {
    expect(eventCrests(index, { participants: ['Vila Nova', 'Flamengo'], discipline: 'football' })?.sides?.[0]).toBeUndefined();
    expect(eventCrests(index, { participants: ['Vila Nova', 'Flamengo'], discipline: 'football' })?.sides?.[1]).toBe('./crests/teams/flamengo.webp');
    expect(eventCrests(index, { participants: ['Joinville', 'Sesi'], discipline: 'basketball' })).toBeUndefined();
  });
});

describe('the generator\'s output (public/crests, scripts/build-crests.py)', () => {
  const dir = resolve(__dirname, '../../../public/crests');
  const data = JSON.parse(readFileSync(resolve(dir, 'index.json'), 'utf8')) as CrestIndexData;

  it('index rows have the generator\'s shape and every file is there, a WebP of at most 128 px', () => {
    expect(data.v).toBe(2);
    expect(data.teams.length).toBeGreaterThan(1000);
    expect(data.comps.length).toBeGreaterThan(90);
    for (const row of data.teams) {
      expect(typeof row[0]).toBe('string');
      expect(typeof row[1]).toBe('string');
      expect(row[2]).toMatch(/^(?:[A-Z]{2})?$/);
      expect(typeof row[3]).toBe('number');
      expect(row[5]).toMatch(/^teams\/[a-z0-9-]+\.webp$/);
    }
    for (const row of data.comps) expect(row[4]).toMatch(/^comps\/[a-z0-9_.-]+\.webp$/);
    const files = [...data.teams.map((r) => r[5]), ...data.comps.map((r) => r[4] as string)];
    expect(files.every((f) => existsSync(resolve(dir, f)))).toBe(true);
    // WebP headers: a sample of files, their size (VP8X extended format: canvas width / height minus one, 24 bits each).
    for (const f of files.filter((_, i) => i % 97 === 0)) {
      const b = readFileSync(resolve(dir, f));
      expect(b.subarray(0, 4).toString()).toBe('RIFF');
      expect(b.subarray(8, 12).toString()).toBe('WEBP');
      if (b.subarray(12, 16).toString() === 'VP8X') {
        const w = 1 + b.readUIntLE(24, 3), h = 1 + b.readUIntLE(27, 3);
        expect(Math.max(w, h)).toBeLessThanOrEqual(128);
      }
    }
  });

  it('the NBA set: 30 logos, WebP with transparency, at most 128 px, every alias of the manifest resolving to its team', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-nba.json'), 'utf8')) as { teams: { name: string; file: string; aliases: string[] }[] };
    expect(manifest.teams).toHaveLength(30);
    expect(data.leagues?.nba?.teams).toHaveLength(30);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `basketball/${t.file}.webp`;
      expect(data.leagues!.nba!.teams.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(0, 4).toString()).toBe('RIFF');
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X'); // extended WebP: carries the alpha flag
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(128);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'nba')!, n)?.full, n).toBe(t.name);
      expect(matchTeam(real, t.name), `${t.name} is not a football club`).toBeUndefined();
    }
  });

  it('the MLB set: 30 logos, WebP with transparency, at most 128 px, enclosed white kept, every alias resolving to its team', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-mlb.json'), 'utf8')) as {
      teams: { name: string; file: string; aliases: string[]; cell: [number, number]; opaque?: [number, number][] }[];
    };
    expect(manifest.teams).toHaveLength(30);
    expect(new Set(manifest.teams.map((t) => t.cell.join(','))).size).toBe(30);
    expect(data.leagues?.mlb?.teams).toHaveLength(30);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `baseball/${t.file}.webp`;
      expect(data.leagues!.mlb!.teams.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(0, 4).toString()).toBe('RIFF');
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(128);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'mlb')!, n)?.full, n).toBe(t.name);
      expect(matchTeam(real, t.name), `${t.name} is not a football club`).toBeUndefined();
      expect(matchTeam(leagueSet(real, 'nba')!, t.name), `${t.name} is not an NBA team`).toBeUndefined();
    }
    // The logos whose white is enclosed (roundels, shields) declare points that must stay opaque; the generator reads
    // each written file back and stops if one is not (Node has no WebP decoder; the browser QA samples them as well).
    const probed = manifest.teams.filter((t) => t.opaque?.length).map((t) => t.name);
    expect(probed).toEqual(expect.arrayContaining(['Houston Astros', 'Seattle Mariners', 'New York Mets', 'Washington Nationals', 'Chicago Cubs', 'Cincinnati Reds', 'Milwaukee Brewers', 'New York Yankees']));
    for (const t of manifest.teams) for (const [x, y] of t.opaque ?? []) expect(x > 0 && x < 1 && y > 0 && y < 1, t.name).toBe(true);
  });

  it('the NHL set: 32 logos, WebP with transparency, at most 128 px, enclosed white kept, the white ones on their tile colour', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-nhl.json'), 'utf8')) as {
      teams: { name: string; file: string; aliases: string[]; tile: [number, number]; opaque?: [number, number][] }[];
    };
    expect(manifest.teams).toHaveLength(32);
    expect(new Set(manifest.teams.map((t) => t.tile.join(','))).size).toBe(32);
    const rows = data.leagues!.nhl!.teams;
    expect(rows).toHaveLength(32);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `hockey/${t.file}.webp`;
      expect(rows.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(128);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'nhl')!, n)?.full, n).toBe(t.name);
      expect(matchTeam(real, t.name), `${t.name} is not a football club`).toBeUndefined();
    }
    expect(manifest.teams.filter((t) => t.opaque?.length).map((t) => t.name)).toEqual(expect.arrayContaining(['Boston Bruins', 'Edmonton Oilers', 'Montréal Canadiens', 'New York Rangers', 'Winnipeg Jets']));
    // The mostly white logos carry their poster tile's colour for the plate (the generator measures them).
    expect(rows.filter((r) => /^#[0-9a-f]{6}$/.test(String((r as unknown[])[7]))).map((r) => r[0])).toEqual(expect.arrayContaining(['Toronto Maple Leafs']));
  });

  it('the NFL set: 32 logos, WebP with transparency, at most 128 px, enclosed white kept, the white ones on their tile colour', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-nfl.json'), 'utf8')) as {
      teams: { name: string; file: string; aliases: string[]; tile: [number, number]; opaque?: [number, number][] }[];
    };
    expect(manifest.teams).toHaveLength(32);
    expect(new Set(manifest.teams.map((t) => t.tile.join(','))).size).toBe(32);
    const rows = data.leagues!.nfl!.teams;
    expect(rows).toHaveLength(32);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `american-football/${t.file}.webp`;
      expect(rows.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(128);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'nfl')!, n)?.full, n).toBe(t.name);
      expect(matchTeam(real, t.name), `${t.name} is not a football club`).toBeUndefined();
    }
    expect(manifest.teams.filter((t) => t.opaque?.length).map((t) => t.name)).toEqual(expect.arrayContaining(['Pittsburgh Steelers', 'Kansas City Chiefs', 'Green Bay Packers', 'San Francisco 49ers']));
    expect(rows.filter((r) => /^#[0-9a-f]{6}$/.test(String((r as unknown[])[7]))).map((r) => r[0])).toEqual(expect.arrayContaining(['New York Jets', 'New York Giants']));
  });

  it('the NBB set: 20 logos, WebP with transparency, at their source size, every alias resolving to its club', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-nbb.json'), 'utf8')) as { teams: { name: string; file: string; aliases: string[] }[] };
    expect(manifest.teams).toHaveLength(20);
    const rows = data.leagues!.nbb!.teams;
    expect(rows).toHaveLength(20);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `nbb/${t.file}.webp`;
      expect(rows.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(96); // never enlarged (logos of ~70 px)
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'nbb')!, n)?.full, n).toBe(t.name);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'nba')!, n), `${n} is no NBA team`).toBeUndefined();
    }
  });

  it('the Superliga sets: 12 logos each, WebP with transparency (tiles too: their corners), at their source size', () => {
    for (const [id, folder] of [['superliga-f', 'volleyball-f'], ['superliga-m', 'volleyball-m']] as const) {
      const manifest = JSON.parse(readFileSync(resolve(__dirname, `../../../../../scripts/crests-${id}.json`), 'utf8')) as { teams: { name: string; file: string; aliases: string[] }[] };
      expect(manifest.teams).toHaveLength(12);
      const rows = data.leagues![id]!.teams;
      expect(rows).toHaveLength(12);
      const real = buildCrestIndex(data);
      for (const t of manifest.teams) {
        const file = `${folder}/${t.file}.webp`;
        expect(rows.some((r) => r[0] === t.name && r[5] === file), t.name).toBe(true);
        const b = readFileSync(resolve(dir, file));
        expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
        expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
        expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(96);
        for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, id)!, n)?.full, n).toBe(t.name);
      }
    }
  });

  it('the Superliga B set: the 21 readable clubs (the uncertain tiles left out), WebP with transparency, ~50 px', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../../../../scripts/crests-superliga-b.json'), 'utf8')) as { teams: { name: string; file: string; aliases: string[]; tile: [number, number] }[] };
    expect(manifest.teams).toHaveLength(21);
    const tiles = manifest.teams.map((t) => t.tile.join(','));
    for (const left of ['1,1', '2,2', '2,7', '3,2', '3,7', '4,1', '4,4']) expect(tiles, `R${left} is not a club in the set`).not.toContain(left);
    const rows = data.leagues!['superliga-b']!.teams;
    expect(rows).toHaveLength(21);
    const real = buildCrestIndex(data);
    for (const t of manifest.teams) {
      const file = `volleyball-b/${t.file}.webp`;
      const b = readFileSync(resolve(dir, file));
      expect(b.subarray(12, 16).toString(), file).toBe('VP8X');
      expect(b[20]! & 0x10, `${file} alpha`).toBe(0x10);
      expect(Math.max(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3))).toBeLessThanOrEqual(64);
      for (const n of [t.name, ...t.aliases]) expect(matchTeam(leagueSet(real, 'superliga-b')!, n)?.full, n).toBe(t.name);
    }
  });

  it('the real set: the big clubs resolve, namesakes stay strict', () => {
    const real = buildCrestIndex(data);
    const name = (n: string, ctx = {}) => matchTeam(real, n, ctx)?.full;
    for (const n of ['Flamengo', 'Palmeiras', 'Corinthians', 'São Paulo', 'Santos', 'Grêmio', 'Cruzeiro', 'Fluminense', 'Vasco', 'Bahia', 'Fortaleza',
      'Benfica', 'FC Porto', 'Sporting', 'SC Braga', 'Real Madrid', 'Man. City', 'Man Utd', 'Liverpool', 'Arsenal', 'Chelsea', 'Crystal Palace', 'PSG',
      'Juventus', 'AC Milan', 'Napoli', 'Boca Juniors', 'River Plate', 'Bayern Munich', 'Barça', 'Red Bull Bragantino', 'Al-Nassr']) {
      expect(name(n), n).toBeDefined();
    }
    expect(name('Botafogo')).toBe('Botafogo');
    expect(name('Botafogo', { country: 'BR', state: 'SP' })).toBeUndefined();
    expect(name('Atlético-MG')).toBe('Atlético Mineiro');
    expect(name('Nacional')).toBeUndefined();
    expect(name('Inter')).toBeUndefined();
    expect(name('Sporting B')).toBe('Sporting CP B');
  });
});

describe('the crest index is loaded lazily', () => {
  afterEach(() => setCrestIndexForTests(undefined));

  it('nothing is fetched until asked; then once; a failure is asked again next time', async () => {
    setCrestIndexForTests(undefined);
    const ok = vi.fn(async (_url: string) => new Response(JSON.stringify(DATA), { status: 200 }));
    const [a, b] = await Promise.all([loadCrestIndex(ok as unknown as typeof fetch), loadCrestIndex(ok as unknown as typeof fetch)]);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(ok.mock.calls[0]![0]).toBe('./crests/index.json');
    expect(a).toBe(b);
    expect(a?.teams.length).toBe(DATA.teams.length);
    setCrestIndexForTests(undefined);
    const failing = vi.fn(async () => { throw new Error('offline'); });
    expect(await loadCrestIndex(failing as unknown as typeof fetch)).toBeUndefined();
    expect(await loadCrestIndex(ok as unknown as typeof fetch)).toBeDefined(); // asked again
    // The app's own calls (no fetch given) never reach the network in unit tests.
    setCrestIndexForTests(undefined);
    expect(await loadCrestIndex()).toBeUndefined();
  });
});
