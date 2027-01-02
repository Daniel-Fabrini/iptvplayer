import { channelHints, classifyProgramme, displayTitle, isSportsChannel, type Discipline, type ReplayKind, type Sport } from './sportsModel';

/**
 * Sports classification corpus: guide listings written the way Brazilian, Portuguese, Spanish and English providers
 * write them (title, sub-title, category, description, channel name / group). Every listing is FICTIONAL but realistic:
 * written for this test (team and competition names are real ones; the fixtures and texts are not the owner's data nor
 * any provider's). Each row says what the hub must make of it: nothing, sports programming (a magazine, a studio show,
 * news) or an event, with its sport, what its label / photo says (discipline), whether the sport was only guessed, and
 * how the names are read (sides, competition, phase, display title, live / replay).
 *
 * The rule the corpus encodes: a wrong sport is worse than "other". Two teams with nothing saying which sport stay
 * "other" (guessed) on a multi-sport channel (SporTV, ESPN, BandSports, Sport TV, BTV…).
 */

interface Ch { name: string; group: string }
const ch = (name: string, group: string): Ch => ({ name, group });

// Brazil
const SPORTV = ch('SporTV FHD', 'ESPORTES');
const SPORTV2 = ch('SPORTV 2 HD', 'Esportes');
const SPORTV3 = ch('SporTV 3', '⚽ Esportes');
const ESPN = ch('ESPN Brasil HD', 'ESPORTES');
const ESPN2 = ch('ESPN 2 FHD', 'Esportes');
const ESPN4 = ch('ESPN 4 HD', 'Esportes');
const PREMIERE = ch('Premiere Clubes FHD', 'PREMIERE');
const PREMIERE2 = ch('PREMIERE 2', 'Premiere FC');
const COMBATE = ch('Combate HD', 'ESPORTES');
const BANDSPORTS = ch('BandSports HD', 'Canais | Esportes');
const TNTBR = ch('TNT Sports HD', 'Esportes');
const XSPORTS = ch('Xsports HD', 'Esportes');
const NOSSO = ch('Nosso Futebol', 'Esportes');
const GLOBO = ch('Globo SP HD', 'Abertos');
const BAND = ch('Band HD', 'ABERTOS');
const RECORD = ch('Record TV SP', 'Abertos');
const SPACE = ch('Space HD', 'Filmes e Séries');
const TELECINE = ch('Telecine Action HD', 'Filmes');
const HBO = ch('HBO HD', 'Filmes e Séries');
const CARTOON = ch('Cartoon Network', 'Infantil');
// Portugal
const STV1 = ch('Sport TV 1 HD', 'PT | Desporto');
const STV2 = ch('SPORT TV 2', 'Portugal Desporto');
const BTV = ch('BTV HD', 'PT | Desporto');
const SPORTINGTV = ch('Sporting TV', 'Desporto');
const CANAL11 = ch('Canal 11 HD', 'Desporto');
const DAZNPT = ch('DAZN 1 PT', 'Desporto');
const EUROSPORT = ch('Eurosport 1 HD', 'Desporto');
const RTP1 = ch('RTP 1 HD', 'Generalistas');
const RTP2 = ch('RTP 2', 'Generalistas');
// Spain
const MLALIGA = ch('M+ LaLiga TV HD', 'España | Deportes');
const MDEPORTES = ch('M+ Deportes', 'España | Deportes');
const TDP = ch('Teledeporte', 'ES Deportes');
// UK / USA
const SKYPL = ch('Sky Sports Premier League', 'UK Sports');
const SKYMAIN = ch('Sky Sports Main Event', 'UK Sports');
const TNTUK = ch('TNT Sports 1', 'UK Sports');
const ESPNUS = ch('ESPN', 'USA Sports');
const NBATV = ch('NBA TV', 'USA Sports');
const NFLN = ch('NFL Network', 'USA Sports');
const NHLN = ch('NHL Network', 'USA');
const MLBN = ch('MLB Network', 'USA');
const GOLFCH = ch('Golf Channel', 'USA Sports');
const TENNISCH = ch('Tennis Channel', 'USA Sports');

interface Listing { sub?: string; cat?: string; desc?: string; ch: Ch }
interface EventExpect {
  sport: Sport;
  discipline?: Discipline;
  /** True: nothing said which sport (the event stays "other"; another airing or the teams may tell). */
  guessed?: boolean;
  /** null: no competition read. */
  comp?: string | null;
  sides?: [string, string];
  title?: string;
  phase?: string;
  /** null: not a replay. */
  replay?: ReplayKind | null;
  live?: boolean;
  intl?: boolean;
  sep?: '@' | 'vs';
}
type Expect = 'none' | 'programming' | EventExpect;
type Row = [title: string, listing: Listing, expect: Expect];

const ev = (sport: Sport, more: Omit<EventExpect, 'sport'> = {}): EventExpect => ({ sport, ...more });

const CORPUS: Row[] = [
  // ------------------------------------------------------------ football (Brazil)
  ['Brasileirão Série A: Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, ev('football', { comp: 'Brasileirão Série A', sides: ['Flamengo', 'Palmeiras'], title: 'Flamengo vs Palmeiras' })],
  ['Futebol: Campeonato Brasileiro Série A 2026 - Corinthians x São Paulo', { cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Campeonato Brasileiro Série A 2026', sides: ['Corinthians', 'São Paulo'] })],
  ['Campeonato Brasileiro Série B ‖ Santos x Coritiba', { cat: 'Futebol', ch: ESPN }, ev('football', { comp: 'Campeonato Brasileiro Série B', sides: ['Santos', 'Coritiba'] })],
  ['Copa do Brasil - Final: Grêmio x Cruzeiro', { cat: 'Esportes', ch: GLOBO }, ev('football', { comp: 'Copa do Brasil', phase: 'Final', sides: ['Grêmio', 'Cruzeiro'] })],
  ['Paulistão: Palmeiras x Santos (AO VIVO)', { cat: 'Esportes', ch: RECORD }, ev('football', { comp: 'Paulistão', live: true, sides: ['Palmeiras', 'Santos'] })],
  ['Campeonato Carioca - Fluminense x Vasco', { cat: 'Futebol', ch: BAND }, ev('football', { comp: 'Campeonato Carioca', sides: ['Fluminense', 'Vasco'] })],
  ['Copa Libertadores: River Plate x Flamengo', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Copa Libertadores', intl: true })],
  ['CONMEBOL Sul-Americana: Corinthians x Racing', { cat: 'Esportes', ch: ESPN2 }, ev('football', { comp: 'CONMEBOL Sul-Americana', intl: true, sides: ['Corinthians', 'Racing'] })],
  ['Campeonato Inglês ‖ Crystal Palace x Arsenal', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Campeonato Inglês', sides: ['Crystal Palace', 'Arsenal'] })],
  ['Crystal Palace x Arsenal', { sub: 'Campeonato Inglês ‖ Crystal Palace x Arsenal', cat: 'Esportes', ch: ESPN4 }, ev('football', { comp: 'Campeonato Inglês', title: 'Crystal Palace vs Arsenal' })],
  ['Premier League: Manchester City x Liverpool', { cat: 'Futebol', ch: ESPN }, ev('football', { comp: 'Premier League' })],
  ['Campeonato Espanhol: Real Madrid x Barcelona', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Campeonato Espanhol' })],
  ['LaLiga: Atlético de Madrid x Sevilla', { cat: 'Esportes', ch: ESPN2 }, ev('football', { comp: 'LaLiga', sides: ['Atlético de Madrid', 'Sevilla'] })],
  ['Campeonato Italiano: Inter de Milão x Juventus', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Campeonato Italiano', sides: ['Inter de Milão', 'Juventus'] })],
  ['Serie A: Napoli x Roma', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Serie A' })],
  ['Bundesliga: Bayern de Munique x Borussia Dortmund', { cat: 'Esportes', ch: XSPORTS }, ev('football', { comp: 'Bundesliga' })],
  ['Campeonato Francês: PSG x Olympique de Marseille', { cat: 'Esportes', ch: ESPN }, ev('football', { comp: 'Campeonato Francês', sides: ['PSG', 'Olympique de Marseille'] })],
  ['Ligue 1: Lyon x Monaco', { cat: 'Esportes', ch: ESPN2 }, ev('football', { comp: 'Ligue 1' })],
  ['UEFA Champions League: Real Madrid x Manchester City', { cat: 'Esportes', ch: SPACE }, ev('football', { comp: 'UEFA Champions League', intl: true })],
  ['Brasileirão Feminino: Corinthians x Ferroviária', { cat: 'Esportes', ch: SPORTV2 }, ev('football', { comp: 'Brasileirão Feminino' })],
  ['Futebol Feminino: Corinthians x Palmeiras', { cat: 'Esportes', ch: SPORTV }, ev('football', { sides: ['Corinthians', 'Palmeiras'] })],
  ['MLS: Inter Miami x LA Galaxy', { cat: 'Esportes', ch: SPORTV3 }, ev('football', { comp: 'MLS', sides: ['Inter Miami', 'LA Galaxy'] })],
  ['Eliminatórias da Copa: Brasil x Argentina', { cat: 'Esportes', ch: GLOBO }, ev('football', { intl: true, sides: ['Brasil', 'Argentina'] })],
  ['Amistoso: Brasil x Japão', { cat: 'Esportes', ch: GLOBO }, ev('other', { guessed: true, intl: true })],
  ['Copa do Nordeste: Bahia x Sport', { cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Copa do Nordeste', sides: ['Bahia', 'Sport'] })],
  ['Copa São Paulo de Futebol Júnior: Palmeiras x Corinthians', { cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Copa São Paulo de Futebol Júnior' })],
  ['Recopa Sul-Americana: Botafogo x Racing', { cat: 'Esportes', ch: ESPN }, ev('football', { intl: true })],
  ['Mundial de Clubes: Real Madrid x Al-Hilal', { cat: 'Esportes', ch: GLOBO }, ev('football', { intl: true, sides: ['Real Madrid', 'Al-Hilal'] })],
  ['Supercopa do Brasil: Flamengo x Palmeiras', { cat: 'Esportes', ch: GLOBO }, ev('football', { comp: 'Supercopa do Brasil' })],
  ['Copa do Brasil 2026 - Oitavas de Final - Ida: Athletico-PR x Atlético-MG', { cat: 'Esportes', ch: PREMIERE }, ev('football', { comp: 'Copa do Brasil 2026', phase: 'Oitavas de Final', sides: ['Athletico-PR', 'Atlético-MG'] })],
  ['Futebol: Vasco x Botafogo - Campeonato Carioca (VT)', { cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Campeonato Carioca', replay: 'replay', sides: ['Vasco', 'Botafogo'] })],
  ['Jogo Completo: Flamengo x Fluminense', { cat: 'Esportes', ch: PREMIERE2 }, ev('football', { replay: 'replay', sides: ['Flamengo', 'Fluminense'] })],
  ['Reprise: Palmeiras x São Paulo', { cat: 'Esportes', ch: PREMIERE }, ev('football', { replay: 'replay' })],
  ['VT: Palmeiras x Flamengo', { cat: 'Esportes', ch: PREMIERE }, ev('football', { replay: 'replay', sides: ['Palmeiras', 'Flamengo'] })],
  ['Palmeiras x Flamengo (VT)', { cat: 'Esportes', ch: PREMIERE }, ev('football', { replay: 'replay', sides: ['Palmeiras', 'Flamengo'] })],
  ['Grêmio x Inter (Reapresentação)', { cat: 'Esportes', ch: PREMIERE }, ev('football', { replay: 'replay', sides: ['Grêmio', 'Inter'] })],
  ['Corinthians x Santos - Compacto', { cat: 'Esportes', ch: PREMIERE }, ev('football', { replay: 'highlights', sides: ['Corinthians', 'Santos'] })],
  ['Melhores Momentos: Grêmio x Internacional', { cat: 'Esportes', ch: SPORTV }, ev('other', { guessed: true, replay: 'highlights', sides: ['Grêmio', 'Internacional'] })],
  ['[AO VIVO] Brasileirão Série A: Bahia x Vitória', { cat: 'Esportes', ch: PREMIERE }, ev('football', { live: true, comp: 'Brasileirão Série A', sides: ['Bahia', 'Vitória'] })],
  ['BR | Brasileirão: Cruzeiro x Atlético-MG', { cat: 'Esportes', ch: PREMIERE }, ev('football', { comp: 'Brasileirão', sides: ['Cruzeiro', 'Atlético-MG'] })],
  ['🔴 AO VIVO | Copa do Brasil: Vasco x Fluminense', { cat: 'Esportes', ch: SPORTV }, ev('football', { live: true, comp: 'Copa do Brasil', sides: ['Vasco', 'Fluminense'] })],
  ['(AO VIVO) Libertadores: Palmeiras x Boca Juniors', { cat: 'Esportes', ch: ESPN }, ev('football', { live: true, comp: 'Libertadores', intl: true, sides: ['Palmeiras', 'Boca Juniors'] })],
  ['Flamengo x Palmeiras AO VIVO', { cat: 'Esportes', ch: PREMIERE }, ev('football', { live: true, sides: ['Flamengo', 'Palmeiras'] })],
  ['FLAMENGO X PALMEIRAS - BRASILEIRÃO SÉRIE A', { cat: 'ESPORTES', ch: PREMIERE }, ev('football', { title: 'Flamengo vs Palmeiras', comp: 'Brasileirão Série A' })],
  ['SÃO PAULO X CORINTHIANS (AO VIVO)', { cat: 'Futebol', ch: SPORTV }, ev('football', { title: 'São Paulo vs Corinthians', live: true })],
  ['ATLÉTICO-MG X CRB', { cat: 'Futebol', ch: PREMIERE }, ev('football', { title: 'Atlético-MG vs CRB' })],
  ['⚽ Palmeiras x Botafogo', { cat: 'Esportes', ch: SPORTV }, ev('football', { sides: ['Palmeiras', 'Botafogo'] })],
  // The match in the sub-title or the description when the title is only the competition / the sport.
  ['Campeonato Brasileiro', { sub: 'Flamengo x Palmeiras', cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Campeonato Brasileiro', sides: ['Flamengo', 'Palmeiras'] })],
  ['Brasileirão Série A 2026', { sub: 'Palmeiras x Flamengo', cat: 'Esportes', ch: PREMIERE }, ev('football', { comp: 'Brasileirão Série A 2026', sides: ['Palmeiras', 'Flamengo'] })],
  ['Palmeiras x Flamengo', { sub: 'Brasileirão Série A - 11ª Rodada', cat: 'Esportes', ch: PREMIERE }, ev('football', { comp: 'Brasileirão Série A', phase: '11ª Rodada' })],
  ['Futebol', { sub: 'Campeonato Brasileiro Série A', desc: 'Flamengo x Palmeiras. Direto do Maracanã, pela 11ª rodada.', cat: 'Esportes', ch: GLOBO }, ev('football', { comp: 'Campeonato Brasileiro Série A', sides: ['Flamengo', 'Palmeiras'] })],
  ['Brasileirão 2026 - 11ª Rodada', { desc: 'Santos x Grêmio, direto da Vila Belmiro.', cat: 'Futebol', ch: PREMIERE2 }, ev('football', { comp: 'Brasileirão 2026', phase: '11ª Rodada', sides: ['Santos', 'Grêmio'] })],
  // Channel hints: Premiere and "Nosso Futebol" only show football; SporTV / ESPN show every sport.
  ['Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, ev('football')],
  ['Santos x Grêmio', { ch: NOSSO }, ev('football')],
  ['Flamengo x Corinthians', { cat: 'Esportes', ch: SPORTV }, ev('other', { guessed: true })],
  ['Botafogo x Vasco', { cat: 'Esportes', ch: ESPN }, ev('other', { guessed: true })],
  ['Santos x Grêmio', { cat: 'Esportes', desc: 'Futebol ao vivo, Série A.', ch: SPORTV }, ev('football')],
  ['Brasileirão: Flamengo x Palmeiras', { ch: GLOBO }, ev('football')],
  ['Flamengo x Palmeiras', { ch: GLOBO }, 'none'],
  // A group that mixes football with every other sport says nothing; a football-only group does.
  ['Minas x Praia Clube', { cat: 'Esportes', ch: ch('SporTV 2', 'Futebol e Esportes') }, ev('other', { guessed: true })],
  ['Santos x Grêmio', { cat: 'Esportes', ch: ch('Canal 101', 'FUTEBOL') }, ev('football')],

  // ------------------------------------------------------------ football (Portugal / Spain / England)
  ['Liga dos Campeões: Benfica x Barcelona', { cat: 'Desporto', ch: STV1 }, ev('football', { comp: 'Liga dos Campeões', intl: true })],
  ['Liga Portugal Betclic: Benfica x FC Porto', { cat: 'Desporto', ch: STV1 }, ev('football', { comp: 'Liga Portugal Betclic', sides: ['Benfica', 'FC Porto'] })],
  ['I Liga - 15.ª Jornada: Sporting CP - SC Braga', { cat: 'Futebol', ch: STV2 }, ev('football', { comp: 'I Liga', phase: '15.ª Jornada', sides: ['Sporting CP', 'SC Braga'] })],
  ['Liga Portugal Betclic - 15.ª Jornada: Benfica x FC Porto (Direto)', { cat: 'Desporto', ch: STV1 }, ev('football', { live: true, phase: '15.ª Jornada', comp: 'Liga Portugal Betclic' })],
  ['Benfica x FC Porto - Liga Portugal Betclic', { cat: 'Futebol', ch: BTV }, ev('football', { comp: 'Liga Portugal Betclic', sides: ['Benfica', 'FC Porto'] })],
  ['Taça de Portugal: Sporting x Benfica', { cat: 'Desporto', ch: RTP1 }, ev('football', { comp: 'Taça de Portugal' })],
  ['Taça da Liga - Final: Sporting x SC Braga', { cat: 'Desporto', ch: STV1 }, ev('football', { comp: 'Taça da Liga', phase: 'Final' })],
  ['Liga BPI: Benfica x Sporting', { cat: 'Futebol Feminino', ch: CANAL11 }, ev('football', { comp: 'Liga BPI' })],
  ['Liga Revelação: Benfica x Sporting', { cat: 'Desporto', ch: CANAL11 }, ev('football', { comp: 'Liga Revelação' })],
  ['Liga 3: Torreense x Belenenses', { cat: 'Desporto', ch: CANAL11 }, ev('football', { comp: 'Liga 3' })],
  ['Supertaça: Benfica x Sporting', { cat: 'Desporto', ch: STV1 }, ev('other', { guessed: true, comp: 'Supertaça' })],
  ['Benfica x Sporting', { cat: 'Desporto', ch: BTV }, ev('other', { guessed: true })],
  ['Benfica - Porto', { cat: 'Desporto', ch: STV1 }, ev('other', { guessed: true, sides: ['Benfica', 'Porto'] })],
  ['LaLiga EA Sports: Real Madrid - FC Barcelona', { cat: 'Deportes', ch: MLALIGA }, ev('football', { comp: 'LaLiga EA Sports', sides: ['Real Madrid', 'FC Barcelona'] })],
  ['Fútbol: Copa del Rey - Athletic Club - Real Sociedad', { cat: 'Deportes', ch: MDEPORTES }, ev('football', { comp: 'Copa del Rey', sides: ['Athletic Club', 'Real Sociedad'] })],
  ['Real Madrid - Valencia', { cat: 'Deportes', ch: MLALIGA }, ev('football', { sides: ['Real Madrid', 'Valencia'] })],
  ['Premier League: Arsenal v Chelsea', { cat: 'Sport', ch: SKYPL }, ev('football', { comp: 'Premier League', sides: ['Arsenal', 'Chelsea'] })],
  ['Arsenal v Chelsea', { cat: 'Sport', ch: SKYPL }, ev('football')],
  ['Live: Manchester United v Liverpool', { cat: 'Football', ch: SKYPL }, ev('football', { live: true, sides: ['Manchester United', 'Liverpool'] })],
  ['Live Premier League: Man Utd v Spurs', { cat: 'Sport', ch: SKYMAIN }, ev('football', { live: true, comp: 'Premier League', sides: ['Man Utd', 'Spurs'] })],
  ['Championship: Leeds United v Sunderland', { cat: 'Football', ch: SKYMAIN }, ev('football', { comp: 'Championship' })],
  ['EFL Cup: Liverpool v Newcastle', { cat: 'Sport', ch: SKYMAIN }, ev('football', { comp: 'EFL Cup' })],
  ['Serie A: Inter v AC Milan', { cat: 'Sport', ch: TNTUK }, ev('football', { sides: ['Inter', 'AC Milan'] })],
  ['UEFA Europa League: Roma v Benfica', { cat: 'Sport', ch: TNTUK }, ev('football', { intl: true })],

  // ------------------------------------------------------------ volleyball
  ['São José x Suzano', { cat: 'Esportes', ch: SPORTV2 }, ev('other', { guessed: true, discipline: 'other' })],
  ['São José x Suzano', { cat: 'Esportes', desc: 'Superliga Masculina de Vôlei 26/27, 11ª rodada. São José recebe o Suzano.', ch: SPORTV2 }, ev('volleyball', { discipline: 'volleyball' })],
  ['Superliga Feminina de Vôlei: Minas x Praia Clube', { cat: 'Esportes', ch: SPORTV }, ev('volleyball', { comp: 'Superliga Feminina de Vôlei', sides: ['Minas', 'Praia Clube'] })],
  ['Superliga Masculina: Sada Cruzeiro x Suzano', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball', { comp: 'Superliga Masculina' })],
  ['Vôlei: Superliga Feminina - Osasco x Sesi Bauru', { cat: 'Esportes', ch: SPORTV3 }, ev('volleyball', { comp: 'Superliga Feminina', sides: ['Osasco', 'Sesi Bauru'] })],
  ['Liga das Nações de Vôlei Masculino: Brasil x Polônia', { cat: 'Esportes', ch: SPORTV }, ev('volleyball', { intl: true })],
  ['VNL: Brasil x Itália', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball', { intl: true })],
  ['Liga das Nações Feminina: Brasil x Japão', { cat: 'Esportes', ch: SPORTV }, ev('other', { guessed: true, intl: true })],
  ['Copa Brasil de Vôlei Feminino - Final: Minas x Praia Clube', { cat: 'Esportes', ch: SPORTV }, ev('volleyball', { phase: 'Final', comp: 'Copa Brasil de Vôlei Feminino' })],
  ['Vôlei de Praia: Circuito Brasileiro - Final Masculina', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball', { discipline: 'beachvolleyball', title: 'Circuito Brasileiro — Final Masculina' })],
  ['CEV Champions League: Trentino x Perugia', { cat: 'Volleyball', ch: EUROSPORT }, ev('volleyball')],
  ['Liga dos Campeões de Voleibol: Benfica x Zenit', { cat: 'Desporto', ch: STV2 }, ev('volleyball')],
  ['Voleibol: Benfica x Sporting', { cat: 'Desporto', ch: SPORTINGTV }, ev('volleyball')],
  ['Minas x Sesi', { cat: 'Esportes', desc: 'Superliga Feminina: Minas recebe o Sesi.', ch: SPORTV }, ev('volleyball')],
  ['Superliga Masculina: Cruzeiro x Minas', { cat: 'Esportes', desc: 'Depois do jogo, os melhores momentos do futebol.', ch: SPORTV }, ev('volleyball')],
  ['Minas Tênis Clube x Sesi Bauru', { cat: 'Esportes', ch: SPORTV }, ev('other', { guessed: true })],
  ['🏐 Praia Clube x Minas', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball', { sides: ['Praia Clube', 'Minas'] })],

  // ------------------------------------------------------------ basketball
  ['NBA: Boston Celtics x Miami Heat', { cat: 'Esportes', ch: ESPN }, ev('basketball', { comp: 'NBA' })],
  ['NBA: Lakers @ Warriors', { cat: 'Esportes', ch: ESPN2 }, ev('basketball', { sep: '@', sides: ['Lakers', 'Warriors'] })],
  ['NBB: Franca x Flamengo', { cat: 'Esportes', ch: SPORTV2 }, ev('basketball', { comp: 'NBB' })],
  ['NBB CAIXA - Semifinal - Jogo 3: Franca x Minas', { cat: 'Esportes', ch: SPORTV3 }, ev('basketball', { comp: 'NBB CAIXA', phase: 'Semifinal' })],
  ['Basquete: LBF - Sampaio Corrêa x Sesi Araraquara', { cat: 'Esportes', ch: BANDSPORTS }, ev('basketball', { comp: 'LBF', sides: ['Sampaio Corrêa', 'Sesi Araraquara'] })],
  ['Euroliga: Real Madrid x Olympiacos', { cat: 'Desporto', ch: STV2 }, ev('basketball', { intl: true })],
  ['Liga Endesa: Real Madrid - Barça', { cat: 'Deportes', ch: MDEPORTES }, ev('basketball', { sides: ['Real Madrid', 'Barça'] })],
  ['Baloncesto: Liga Endesa - Unicaja - Valencia Basket', { cat: 'Deportes', ch: MDEPORTES }, ev('basketball', { comp: 'Liga Endesa', sides: ['Unicaja', 'Valencia Basket'] })],
  ['ACB: Real Madrid - Unicaja', { cat: 'Baloncesto', ch: MDEPORTES }, ev('basketball')],
  ['NBA Basketball: Los Angeles Lakers at Boston Celtics', { cat: 'Sports', ch: ESPNUS }, ev('basketball', { sep: '@', sides: ['Los Angeles Lakers', 'Boston Celtics'] })],
  ['Lakers vs Celtics', { cat: 'Sports', ch: NBATV }, ev('basketball')],
  ['FIBA Copa América: Brasil x Argentina', { cat: 'Esportes', ch: SPORTV }, ev('basketball', { intl: true })],
  ['Basquetebol: Benfica x FC Porto', { cat: 'Desporto', ch: BTV }, ev('basketball')],
  ['Franca x Flamengo', { cat: 'Esportes', desc: 'NBB: Franca recebe o Flamengo.', ch: SPORTV }, ev('basketball')],
  ['🏀 Flamengo x Franca', { cat: 'Esportes', ch: SPORTV3 }, ev('basketball')],
  ['Ao Vivo: NBA - Lakers x Celtics', { cat: 'Esportes', ch: ESPN }, ev('basketball', { live: true, comp: 'NBA', sides: ['Lakers', 'Celtics'] })],

  // ------------------------------------------------------------ futsal, handball, roller hockey
  ['LNF: Magnus x Corinthians', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'futsal' })],
  ['Liga Nacional de Futsal: Joinville x Cascavel', { cat: 'Esportes', ch: SPORTV3 }, ev('other', { discipline: 'futsal' })],
  ['Futsal - Liga Placard: Sporting x Benfica', { cat: 'Desporto', ch: STV2 }, ev('other', { discipline: 'futsal', comp: 'Liga Placard' })],
  ['Futsal: Taça de Portugal - Sporting x Benfica', { cat: 'Desporto', ch: CANAL11 }, ev('other', { discipline: 'futsal', comp: 'Taça de Portugal' })],
  ['Fútbol Sala: Liga Nacional - Barça - ElPozo Murcia', { cat: 'Deportes', ch: TDP }, ev('other', { discipline: 'futsal', sides: ['Barça', 'ElPozo Murcia'] })],
  ['Corinthians x Magnus', { cat: 'Esportes', desc: 'Liga Nacional de Futsal: decisão.', ch: BANDSPORTS }, ev('other', { discipline: 'futsal' })],
  ['Liga Placard: Benfica x SC Braga', { cat: 'Desporto', ch: CANAL11 }, ev('other', { guessed: true, comp: 'Liga Placard' })],
  ['Andebol: Liga Placard - FC Porto x Sporting', { cat: 'Andebol', ch: STV1 }, ev('other', { discipline: 'handball', comp: 'Liga Placard', sides: ['FC Porto', 'Sporting'] })],
  ['Handebol: Liga Nacional - Pinheiros x Taubaté', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'handball', sides: ['Pinheiros', 'Taubaté'] })],
  ['Mundial de Handebol Masculino: Brasil x Espanha', { cat: 'Esportes', ch: SPORTV }, ev('other', { discipline: 'handball', intl: true })],
  ['EHF Champions League: Barça x Veszprém', { cat: 'Handball', ch: EUROSPORT }, ev('other', { discipline: 'handball' })],
  ['Balonmano: Liga Asobal - Barça - Granollers', { cat: 'Deportes', ch: TDP }, ev('other', { discipline: 'handball', comp: 'Liga Asobal', sides: ['Barça', 'Granollers'] })],
  ['Pinheiros x Taubaté', { cat: 'Esportes', desc: 'Handebol masculino, Liga Nacional.', ch: BANDSPORTS }, ev('other', { discipline: 'handball' })],
  ['Hóquei em Patins: Benfica x FC Porto', { cat: 'Desporto', ch: BTV }, ev('other', { discipline: 'rollerhockey' })],
  ['Benfica x Sporting', { cat: 'Desporto', desc: 'Dérbi de hóquei em patins do Campeonato Placard.', ch: BTV }, ev('other', { discipline: 'rollerhockey' })],

  // ------------------------------------------------------------ American sports
  ['NFL: Kansas City Chiefs x Buffalo Bills', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'americanfootball' })],
  ['Futebol Americano Universitário: Alabama x Georgia', { cat: 'Esportes', ch: ESPN2 }, ev('other', { discipline: 'americanfootball', intl: false })],
  ['College Football: Ohio State vs. Michigan', { cat: 'Sports', ch: ESPNUS }, ev('other', { discipline: 'americanfootball', sides: ['Ohio State', 'Michigan'] })],
  ['NFL Football: Chiefs at Bills', { cat: 'Sports', ch: NFLN }, ev('other', { discipline: 'americanfootball', sep: '@' })],
  ['Chiefs x Bills', { cat: 'Esportes', ch: ESPN }, ev('other', { guessed: true })],
  ['NHL: Toronto Maple Leafs x Montreal Canadiens', { cat: 'Esportes', ch: ESPN4 }, ev('other', { discipline: 'icehockey' })],
  ['NHL Hockey: Rangers at Bruins', { cat: 'Sports', ch: NHLN }, ev('other', { discipline: 'icehockey', sep: '@' })],
  ['MLB: New York Yankees x Boston Red Sox', { cat: 'Esportes', ch: ESPN2 }, ev('other', { discipline: 'baseball' })],
  ['MLB Baseball: Dodgers at Giants', { cat: 'Sports', ch: MLBN }, ev('other', { discipline: 'baseball', sides: ['Dodgers', 'Giants'] })],
  // Superliga (Brazilian volleyball): the device report's "São José x Suzano" is volleyball when anything says so.
  ['Superliga Masculina: São José x Suzano', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball', { discipline: 'volleyball', sides: ['São José', 'Suzano'] })],
  ['São José x Suzano', { cat: 'Vôlei', ch: SPORTV2 }, ev('volleyball', { discipline: 'volleyball', sides: ['São José', 'Suzano'] })],
  ['Superliga Feminina: Minas x Praia Clube', { cat: 'Esportes', ch: SPORTV }, ev('volleyball', { discipline: 'volleyball', sides: ['Minas', 'Praia Clube'] })],
  ['Superliga B Masculina: Joinville x Ilhabela', { cat: 'Esportes', ch: SPORTV3 }, ev('volleyball', { discipline: 'volleyball', sides: ['Joinville', 'Ilhabela'] })],
  // NBB (Brazilian basketball): the league's names say basketball; its clubs share names with football clubs.
  ['NBB: Flamengo x Franca', { cat: 'Esportes', ch: SPORTV }, ev('basketball', { discipline: 'basketball', comp: 'NBB', sides: ['Flamengo', 'Franca'] })],
  ['NBB Caixa: Minas x Paulistano', { cat: 'Esportes', ch: SPORTV2 }, ev('basketball', { discipline: 'basketball', sides: ['Minas', 'Paulistano'] })],
  ['Novo Basquete Brasil: Bauru x Mogi', { cat: 'Esportes', ch: BANDSPORTS }, ev('basketball', { discipline: 'basketball', sides: ['Bauru', 'Mogi'] })],
  // The baseball team called just "Athletics" is a side, not the sport (athletics); other leagues' names say baseball too.
  ['MLB: Athletics x Texas Rangers', { cat: 'Esportes', ch: ESPN2 }, ev('other', { discipline: 'baseball', sides: ['Athletics', 'Texas Rangers'] })],
  ['Beisebol: New York Yankees x Boston Red Sox', { cat: 'Esportes', ch: ESPN2 }, ev('other', { discipline: 'baseball', sides: ['New York Yankees', 'Boston Red Sox'] })],
  ['Basebol: Los Angeles Dodgers vs San Francisco Giants', { cat: 'Desporto', ch: STV2 }, ev('other', { discipline: 'baseball', sides: ['Los Angeles Dodgers', 'San Francisco Giants'] })],
  ['Grandes Ligas: Yanquis de Nueva York vs Medias Rojas de Boston', { cat: 'Deportes', ch: MDEPORTES }, ev('other', { discipline: 'baseball', sides: ['Yanquis de Nueva York', 'Medias Rojas de Boston'] })],
  ['KBO: LG Twins x Kia Tigers', { cat: 'Esportes', ch: ESPN2 }, ev('other', { discipline: 'baseball', sides: ['LG Twins', 'Kia Tigers'] })],
  ['MLB: Los Angeles Dodgers @ San Diego Padres', { cat: 'Sports', ch: MLBN }, ev('other', { discipline: 'baseball', sides: ['Los Angeles Dodgers', 'San Diego Padres'], sep: '@' })],
  // "World Series" alone is also poker, darts, triathlon: two teams on a multi-sport channel stay "other".
  ['World Series: Dodgers x Yankees - Jogo 1', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'other', guessed: true })],

  // ------------------------------------------------------------ tennis
  ['Tênis: ATP Finals - Sinner x Alcaraz', { cat: 'Esportes', ch: ESPN }, ev('tennis', { discipline: 'tennis', sides: ['Sinner', 'Alcaraz'] })],
  ['Roland Garros: Final Masculina', { cat: 'Esportes', ch: ESPN }, ev('tennis', { title: 'Roland Garros — Final Masculina' })],
  ['Wimbledon - Quartas de Final: Djokovic x Sinner', { cat: 'Esportes', ch: ESPN2 }, ev('tennis', { phase: 'Quartas de Final' })],
  ['Ténis: WTA 1000 Madrid - I. Swiatek vs A. Sabalenka', { cat: 'Desporto', ch: STV2 }, ev('tennis', { sides: ['I. Swiatek', 'A. Sabalenka'] })],
  ['Tenis: Roland Garros. Final masculina', { cat: 'Deportes', ch: TDP }, ev('tennis', { title: 'Roland Garros — Final masculina' })],
  ['C. Alcaraz vs J. Sinner', { cat: 'Sports', ch: TENNISCH }, ev('tennis')],
  ['Australian Open: Gauff v Sabalenka', { cat: 'Tennis', ch: EUROSPORT }, ev('tennis')],

  // ------------------------------------------------------------ motorsport
  ['Fórmula 1: GP de São Paulo - Corrida', { cat: 'Esportes', ch: GLOBO }, ev('formula1', { discipline: 'motorsport', title: 'GP de São Paulo — Corrida' })],
  ['F1 - Grande Prêmio de Mônaco - Treino Classificatório', { cat: 'Esportes', ch: BAND }, ev('formula1', { title: 'Grande Prêmio de Mônaco — Treino Classificatório' })],
  ['Fórmula 1 - GP de Abu Dhabi - Treino Livre 1', { cat: 'Automobilismo', ch: BAND }, ev('formula1', { phase: 'Treino Livre 1' })],
  ['F1: Treino Livre 2', { cat: 'Esportes', ch: BAND }, ev('formula1', { title: 'F1 — Treino Livre 2' })],
  ['Formula 1: Abu Dhabi Grand Prix - Race', { cat: 'Motorsport', ch: SKYMAIN }, ev('formula1', { title: 'Abu Dhabi Grand Prix — Race' })],
  ['Stock Car: Etapa Interlagos - Corrida', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'motorsport', comp: 'Stock Car', title: 'Etapa Interlagos — Corrida' })],
  ['MotoGP: GP de Portugal - Corrida', { cat: 'Desporto', ch: STV2 }, ev('other', { discipline: 'motorsport', title: 'GP de Portugal — Corrida' })],
  ['Fórmula E: E-Prix de São Paulo - Corrida', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'motorsport' })],

  // ------------------------------------------------------------ combat
  ['UFC 311: Makhachev x Moicano', { cat: 'Esportes', ch: COMBATE }, ev('ufc', { discipline: 'combat', comp: 'UFC 311', sides: ['Makhachev', 'Moicano'] })],
  ['UFC Fight Night: Covington x Buckley - Card Principal', { cat: 'Lutas', ch: COMBATE }, ev('ufc', { phase: 'Card Principal', sides: ['Covington', 'Buckley'] })],
  ['Pereira x Ankalaev', { cat: 'Esportes', ch: COMBATE }, ev('ufc', { discipline: 'combat' })],
  ['Combate Jiu-Jitsu: Buchecha x Pena', { cat: 'Esportes', ch: COMBATE }, ev('other', { discipline: 'combat' })],
  ['Boxe: Popó x Bambam', { cat: 'Esportes', ch: COMBATE }, ev('other', { discipline: 'combat' })],
  ['Bellator: Pitbull x Mix', { cat: 'MMA', ch: COMBATE }, ev('ufc')],
  ['PFL: Nemkov x Ferreira', { cat: 'Lutas', ch: COMBATE }, ev('ufc')],
  ['Jungle Fight 130: Silva x Souza', { cat: 'Lutas', ch: COMBATE }, ev('ufc', { comp: 'Jungle Fight 130' })],
  ['Boxing: Usyk vs. Fury', { cat: 'Sports', ch: SKYMAIN }, ev('other', { discipline: 'combat', sides: ['Usyk', 'Fury'] })],
  ['UFC Countdown', { cat: 'MMA', ch: COMBATE }, 'programming'],
  ['UFC Embedded: Makhachev x Moicano', { cat: 'MMA', ch: COMBATE }, 'programming'],

  // ------------------------------------------------------------ other sports
  ['Rugby: Seis Nações - França x Inglaterra', { cat: 'Desporto', ch: STV1 }, ev('other', { discipline: 'rugby', intl: true })],
  ['Six Nations: Ireland v Scotland', { cat: 'Sports', ch: SKYMAIN }, ev('other', { discipline: 'rugby', intl: true })],
  ['Gallagher Premiership Rugby: Bath v Saracens', { cat: 'Sport', ch: TNTUK }, ev('other', { discipline: 'rugby' })],
  ['Golfe: Ryder Cup - Europa x EUA', { cat: 'Desporto', ch: STV2 }, ev('other', { discipline: 'golf' })],
  ['Ciclismo: Tour de France - 15.ª Etapa', { cat: 'Desporto', ch: EUROSPORT }, ev('other', { discipline: 'cycling', title: 'Tour de France — 15.ª Etapa' })],
  ['Natação: Mundial de Esportes Aquáticos - Finais', { cat: 'Esportes', ch: SPORTV }, ev('other', { discipline: 'swimming', title: 'Mundial de Esportes Aquáticos — Finais' })],
  ['CBLOL: LOUD x paiN Gaming', { cat: 'Esportes', ch: SPORTV3 }, ev('other', { discipline: 'esports', sides: ['LOUD', 'paiN Gaming'] })],
  ['Atletismo: Diamond League - Zurique', { cat: 'Esportes', ch: SPORTV2 }, 'programming'],
  ['Golf Central', { cat: 'Sports', ch: GOLFCH }, 'programming'],

  // ------------------------------------------------------------ magazines, news and studio shows: never events
  ['Seleção SporTV', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Bate-Bola Debate', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Bate-Bola - 1ª Edição', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['SportsCenter', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['SportsCenter - Edição da Noite', { cat: 'Esportes', ch: ESPN2 }, 'programming'],
  ['Pré-Jogo: Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Pré Jogo - Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Pós-Jogo - Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Troca de Passes', { cat: 'Esportes', ch: SPORTV2 }, 'programming'],
  ['Redação SporTV', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Melhores Momentos', { cat: 'Esportes', ch: SPORTV3 }, 'programming'],
  ['Futebol: Melhores Momentos da Rodada', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Futebol Ao Vivo', { cat: 'Esportes', ch: BAND }, 'programming'],
  ['VT', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Reprise', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Jogo Completo', { cat: 'Esportes', ch: PREMIERE2 }, 'programming'],
  ['(AO VIVO)', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Brasileirão Série A - 11ª Rodada', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Rodada 11', { cat: 'Esportes', ch: PREMIERE }, 'programming'],
  ['Globo Esporte SP', { cat: 'Esportes', ch: GLOBO }, 'programming'],
  ['Esporte Espetacular', { cat: 'Esportes', ch: GLOBO }, 'programming'],
  ['Tá na Área', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Linha de Passe', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['ESPN FC', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Arena SporTV - Debate', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Esquenta TNT: Palmeiras x Corinthians', { cat: 'Esportes', ch: TNTBR }, 'programming'],
  ['NBA Action', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Inside the NBA', { cat: 'Sports', ch: NBATV }, 'programming'],
  ['NFL Total Access', { cat: 'Sports', ch: NFLN }, 'programming'],
  ['Lance Final', { cat: 'Esportes', ch: COMBATE }, 'programming'],
  ['Liga dos Campeões: Antevisão', { cat: 'Desporto', ch: STV1 }, 'programming'],
  ['Resumo da Jornada - Liga Portugal', { cat: 'Desporto', ch: STV1 }, 'programming'],
  ['Golos da Jornada', { cat: 'Desporto', ch: STV2 }, 'programming'],
  ['Mais Futebol', { cat: 'Desporto', ch: DAZNPT }, 'programming'],
  ['Champions League Show', { cat: 'Sport', ch: TNTUK }, 'programming'],
  ['Sorteio da Copa do Brasil', { cat: 'Esportes', ch: SPORTV }, 'programming'],

  // ------------------------------------------------------------ films, cartoons, reality: a "vs" is not a match
  ['Batman vs Superman: A Origem da Justiça', { cat: 'Filme', ch: TELECINE }, 'none'],
  ['Godzilla x Kong: O Novo Império', { cat: 'Filmes', ch: HBO }, 'none'],
  ['Alien vs. Predador', { ch: TELECINE }, 'none'],
  ['Tom & Jerry x Pernalonga', { cat: 'Infantil', ch: CARTOON }, 'none'],
  ['Freddy vs. Jason', { cat: 'Terror', ch: HBO }, 'none'],
  ['Kramer vs. Kramer', { cat: 'Drama', ch: TELECINE }, 'none'],
  ['Pokémon: Ash x Gary', { cat: 'Animação', ch: CARTOON }, 'none'],
  ['Mulher-Maravilha x Cheetah', { cat: 'Filmes', ch: GLOBO }, 'none'],
  ['Liga da Justiça x Liga da Injustiça', { cat: 'Filmes', ch: HBO }, 'none'],
  ['Copa do Mundo: O Documentário', { cat: 'Documentário', ch: GLOBO }, 'none'],
  ['MasterChef: Equipe Azul x Equipe Vermelha', { cat: 'Reality Show', ch: BAND }, 'none'],
  ['Big Brother Brasil: Paredão - Ana x Bia', { cat: 'Reality', ch: GLOBO }, 'none'],
  ['Telejornal - Edição da Noite', { cat: 'Informação', ch: RTP1 }, 'none'],
  ['Rocky vs Drago', { cat: 'Filme', ch: SPORTV }, 'programming'],

  // ------------------------------------------------------------ second batch: written after the rules above were in place
  // (46 of these 50 were right before their own fixes: beach soccer and IndyCar read as football / F1, a "Volta a
  // Portugal" stage missed, an F1 pre-race show taken for a session).
  ['Futebol: Fortaleza x Ceará - Copa do Nordeste', { cat: 'Esportes', ch: SPORTV }, ev('football', { comp: 'Copa do Nordeste' })],
  ['Campeonato Mineiro: Cruzeiro x América-MG', { cat: 'Esportes', ch: PREMIERE }, ev('football', { sides: ['Cruzeiro', 'América-MG'] })],
  ['Gauchão 2026: Grêmio x Internacional (Ao Vivo)', { cat: 'Esportes', ch: PREMIERE }, ev('football', { live: true, comp: 'Gauchão 2026' })],
  ['NBA: Golden State Warriors @ Los Angeles Lakers (AO VIVO)', { cat: 'Esportes', ch: ESPN }, ev('basketball', { live: true, sep: '@' })],
  ['Superliga Masculina de Vôlei 2026/27: Sesi Bauru x Cruzeiro', { cat: 'Esportes', ch: SPORTV2 }, ev('volleyball')],
  ['Vôlei Feminino: Brasil x Sérvia - Mundial', { cat: 'Esportes', ch: SPORTV }, ev('volleyball', { intl: true, sides: ['Brasil', 'Sérvia'] })],
  ['Liga Nacional de Futsal - Final - Jogo 2: Magnus x Jaraguá', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'futsal', phase: 'Final' })],
  ['Futebol de Areia: Brasil x Portugal', { cat: 'Esportes', ch: SPORTV3 }, ev('other', { discipline: 'other', guessed: false, intl: true })],
  ['Basquete 3x3: Brasil x EUA', { cat: 'Esportes', ch: SPORTV3 }, ev('basketball')],
  ['Rúgbi: Brasil x Argentina', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'rugby' })],
  ['Hóquei no Gelo: NHL - Rangers x Devils', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'icehockey', comp: 'NHL' })],
  ['Tênis de Mesa: Hugo Calderano x Fan Zhendong', { cat: 'Esportes', ch: SPORTV2 }, ev('other', { discipline: 'other', guessed: false })],
  ['Polo Aquático: Brasil x Hungria', { cat: 'Esportes', ch: SPORTV3 }, ev('other', { discipline: 'other', guessed: false })],
  ['UFC 312: Du Plessis x Strickland - Card Preliminar', { cat: 'Lutas', ch: COMBATE }, ev('ufc', { phase: 'Card Preliminar' })],
  ['Boxe: Canelo Álvarez x Terence Crawford', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'combat' })],
  ['WWE Raw', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Fórmula 1 - GP do Brasil - Corrida Sprint', { cat: 'Esportes', ch: BAND }, ev('formula1', { title: 'GP do Brasil — Corrida Sprint' })],
  ['Moto GP: GP da Espanha - Treino Classificatório', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'motorsport' })],
  ['Copa Libertadores Feminina: Corinthians x Santa Fe', { cat: 'Esportes', ch: SPORTV }, ev('football', { intl: true })],
  ['Campeonato Paulista Feminino: Palmeiras x São Paulo', { cat: 'Esportes', ch: SPORTV }, ev('football')],
  ['NFL: Super Bowl LXI - Chiefs x Eagles', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'americanfootball' })],
  ['Liga dos Campeões de Futsal: Sporting x Barça', { cat: 'Desporto', ch: STV1 }, ev('other', { discipline: 'futsal' })],
  ['Taça de Portugal de Hóquei em Patins: FC Porto x Benfica', { cat: 'Desporto', ch: STV1 }, ev('other', { discipline: 'rollerhockey' })],
  ['Volta a Portugal - 5.ª Etapa', { cat: 'Desporto', ch: RTP2 }, ev('other', { discipline: 'cycling', title: 'Volta a Portugal — 5.ª Etapa' })],
  ['Esports: CBLOL - Final - paiN Gaming x LOUD', { cat: 'Esportes', ch: SPORTV3 }, ev('other', { discipline: 'esports', sides: ['paiN Gaming', 'LOUD'] })],
  ['Futebol Americano: NFL - Cowboys x Giants', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'americanfootball' })],
  ['Beisebol: MLB - Yankees x Red Sox', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'baseball' })],
  ['Brasileirão Série A: Palmeiras x Flamengo - Rodada 38', { cat: 'Esportes', ch: PREMIERE }, ev('football', { phase: 'Rodada 38' })],
  ['Copa do Brasil Sub-20: Flamengo x Palmeiras', { cat: 'Esportes', ch: SPORTV }, ev('football')],
  ['Libertadores: Flamengo x Racing - Semifinal (Volta)', { cat: 'Esportes', ch: GLOBO }, ev('football', { sides: ['Flamengo', 'Racing'] })],
  ['Mundial de Clubes FIFA: Flamengo x Chelsea', { cat: 'Esportes', ch: GLOBO }, ev('football', { intl: true })],
  ['Copa América: Brasil x Uruguai', { cat: 'Esportes', ch: GLOBO }, ev('football', { intl: true })],
  ['Eurocopa Feminina: Portugal x Espanha', { cat: 'Desporto', ch: RTP2 }, ev('football', { intl: true })],
  ['Liga das Nações UEFA: Portugal x Croácia', { cat: 'Desporto', ch: STV1 }, ev('football', { intl: true })],
  ['Handebol Feminino: Brasil x Noruega - Mundial', { cat: 'Esportes', ch: SPORTV2 }, ev('other', { discipline: 'handball' })],
  ['Basquete Feminino: Brasil x Canadá', { cat: 'Esportes', ch: SPORTV2 }, ev('basketball', { intl: true })],
  ['Superliga B: Vôlei Ribeirão x Apan', { cat: 'Esportes', ch: SPORTV3 }, ev('volleyball')],
  ['Vôlei Renata x Sada Cruzeiro', { cat: 'Esportes', ch: SPORTV }, ev('volleyball')],
  ['Sesi Bauru x Osasco', { cat: 'Vôlei', ch: SPORTV }, ev('volleyball')],
  ['Jogo da Seleção: Brasil x Chile', { cat: 'Esportes', ch: GLOBO }, ev('other', { guessed: true, intl: true })],
  ['NBA Countdown', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Fórmula 1: Pré-Corrida', { cat: 'Esportes', ch: BAND }, 'programming'],
  ['SporTV News: Flamengo x Palmeiras', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Fórmula Indy: GP de Long Beach - Corrida', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'motorsport' })],
  ['Stock Car Pro Series: Corrida 2 - Interlagos', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'motorsport' })],
  ['Fórmula 2: GP do Bahrein - Corrida Sprint', { cat: 'Esportes', ch: BANDSPORTS }, ev('other', { discipline: 'motorsport' })],
  ['Moto2: GP de Portugal - Corrida', { cat: 'Desporto', ch: STV1 }, ev('other', { discipline: 'motorsport' })],
  ['Sinuca: Mundial - Final', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'other', guessed: false })],
  ['Ginástica Artística: Final por Aparelhos', { cat: 'Esportes', ch: SPORTV }, 'programming'],
  ['Placar Esportivo', { cat: 'Esportes', ch: BAND }, 'programming'],

  // ------------------------------------------------------------ third batch: a sport only when ~90% sure (owner's rule)
  // A sport word always beats a competition name that several sports share ("Grand Slam": tennis, judo, darts, rugby;
  // "US Open": tennis, golf; "Masters": tennis, golf, snooker; "World Series": baseball, poker, darts; "Fight Night":
  // MMA and boxing; "Champions Trophy": cricket, hockey), and a sport named in the listing beats a one-sport channel.
  // Device report: a judo final on Combate showed in the Tennis rail, its title repeated after a "‖".
  ['Grand Slam de Judô: Tóquio, Japão — Finais ‖ Tóquio, Japão — Finais', { cat: 'Esportes', ch: ch('Combate FHD', 'ESPORTES') }, ev('other', { discipline: 'combat', comp: 'Grand Slam de Judô', title: 'Tóquio, Japão — Finais' })],
  ['Grand Slam de Judô', { sub: 'Tóquio, Japão — Finais‖Tóquio, Japão — Finais', cat: 'Esportes', ch: ch('Combate FHD', 'ESPORTES') }, ev('other', { discipline: 'combat', title: 'Grand Slam de Judô — Finais' })],
  ['Judô: Grand Slam de Paris - Final', { cat: 'Lutas', ch: COMBATE }, ev('other', { discipline: 'combat' })],
  ['Taekwondo: Grand Prix de Roma - Finais', { cat: 'Esportes', ch: COMBATE }, ev('other', { discipline: 'combat' })],
  ['Karatê: Liga Mundial - Final', { cat: 'Esportes', ch: COMBATE }, ev('other', { discipline: 'combat' })],
  ['Boxe: Fight Night - Silva x Costa', { cat: 'Esportes', ch: COMBATE }, ev('other', { discipline: 'combat', sides: ['Silva', 'Costa'] })],
  ['Fight Night: Silva x Costa', { cat: 'Esportes', ch: SPORTV }, ev('other', { guessed: true })],
  ['US Open: Sinner x Alcaraz', { cat: 'Esportes', ch: ESPN }, ev('other', { guessed: true })],
  ['US Open: Sinner x Alcaraz', { cat: 'Tênis', ch: ESPN }, ev('tennis')],
  ['The Masters: Ronnie O\'Sullivan x Judd Trump', { cat: 'Snooker', ch: EUROSPORT }, ev('other', { discipline: 'other', guessed: false })],
  ['Grand Slam of Darts: Littler x Humphries', { cat: 'Sports', ch: SKYMAIN }, ev('other', { discipline: 'other', guessed: false })],
  ['World Series of Poker', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Champions Trophy: Índia x Austrália', { cat: 'Esportes', ch: ESPN }, ev('other', { guessed: true, intl: true })],
  ['ICC Champions Trophy: Índia x Austrália', { cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'other', guessed: false })],
  ['Monday Night Football: Arsenal v Chelsea', { cat: 'Football', ch: SKYMAIN }, ev('football', { sides: ['Arsenal', 'Chelsea'] })],

  // ------------------------------------------------------------ live only when the guide says so; programmes are not matches
  // Device report: "Paris Saint-Germain vs Mamelodi Sundowns" on a channel named "Brasileirão" (an old Club World Cup
  // match replayed) wore the red live badge, and "Acesso Total vs Ippon" (a SporTV series) was a match.
  // Device report (test APK 5): "NFL ‖ BALTIMORE RAVENS X CLEVELA…" and "COPA LIBERTADORES DA AMÉRICA ‖ FI…" as card
  // overlines. The league / competition alone, wherever the "‖" (or a lookalike bar) comes: title, sub-title (long too),
  // description; its phase apart.
  ['NFL ‖ Baltimore Ravens x Cleveland Browns', { cat: 'Futebol Americano', ch: ch('ESPN 5 FHD', 'Esportes') }, ev('other', { discipline: 'americanfootball', comp: 'NFL', sides: ['Baltimore Ravens', 'Cleveland Browns'] })],
  ['NFL ║ Baltimore Ravens x Cleveland Browns', { cat: 'Esportes', ch: ch('ESPN 5 FHD', 'Esportes') }, ev('other', { discipline: 'americanfootball', comp: 'NFL', sides: ['Baltimore Ravens', 'Cleveland Browns'] })],
  ['NFL ॥ Baltimore Ravens x Cleveland Browns', { cat: 'Esportes', ch: ch('ESPN 5 FHD', 'Esportes') }, ev('other', { discipline: 'americanfootball', comp: 'NFL', sides: ['Baltimore Ravens', 'Cleveland Browns'] })],
  ['Baltimore Ravens x Cleveland Browns', { sub: 'NFL ‖ Baltimore Ravens x Cleveland Browns ‖ Semana 17 ‖ Temporada Regular 2025/2026 da NFL', cat: 'Futebol Americano', ch: ch('ESPN 5 FHD', 'Esportes') }, ev('other', { discipline: 'americanfootball', comp: 'NFL', title: 'Baltimore Ravens vs Cleveland Browns' })],
  ['Baltimore Ravens x Cleveland Browns', { sub: 'NFL ❘ Baltimore Ravens x Cleveland Browns', cat: 'Futebol Americano', ch: ch('ESPN 5 FHD', 'Esportes') }, ev('other', { discipline: 'americanfootball', comp: 'NFL' })],
  ['Copa Libertadores da América ‖ Final ‖ Palmeiras x Estudiantes', { cat: 'Futebol', ch: ch('Brasileirão', 'Esportes') }, ev('football', { comp: 'Copa Libertadores da América', phase: 'Final', sides: ['Palmeiras', 'Estudiantes'] })],
  ['Palmeiras x Estudiantes', { sub: 'Copa Libertadores da América ‖ Final', cat: 'Futebol', ch: ch('Brasileirão', 'Esportes') }, ev('football', { comp: 'Copa Libertadores da América', phase: 'Final' })],
  ['Palmeiras x Estudiantes', { sub: 'Copa Libertadores da América ║ Final', cat: 'Futebol', ch: ch('Brasileirão', 'Esportes') }, ev('football', { comp: 'Copa Libertadores da América', phase: 'Final' })],
  ['Copa Libertadores da América', { cat: 'Futebol', desc: 'Copa Libertadores da América ‖ Final ‖ Palmeiras x Estudiantes. Transmissão ao vivo.', ch: ch('Brasileirão', 'Esportes') }, ev('football', { comp: 'Copa Libertadores da América', phase: 'Final', sides: ['Palmeiras', 'Estudiantes'] })],
  ['Libertadores • Palmeiras x Estudiantes', { cat: 'Futebol', ch: ch('Brasileirão', 'Esportes') }, ev('football', { comp: 'Libertadores', sides: ['Palmeiras', 'Estudiantes'] })],
  ['Paris Saint-Germain vs Mamelodi Sundowns', { cat: 'Esportes', ch: ch('Brasileirão', 'Esportes') }, ev('football', { live: false, replay: null, sides: ['Paris Saint-Germain', 'Mamelodi Sundowns'] })],
  ['Paris Saint-Germain vs Mamelodi Sundowns', { ch: ch('Brasileirão', 'Canais 24h') }, ev('football', { live: false })],
  ['🔴 Flamengo x Palmeiras', { cat: 'Esportes', ch: PREMIERE }, ev('football', { live: true, sides: ['Flamengo', 'Palmeiras'] })],
  ['Flamengo x Palmeiras - EN VIVO', { cat: 'Deportes', ch: PREMIERE }, ev('football', { live: true })],
  ['Acesso Total vs Ippon', { cat: 'Esportes', ch: SPORTV3 }, 'programming'],
  ['Acesso Total - Flamengo', { cat: 'Esportes', ch: SPORTV3 }, 'programming'],
  ['Acesso Total: Os Bastidores do Palmeiras', { cat: 'Esportes', ch: SPORTV3 }, 'programming'],
  ['Jogo Aberto: Corinthians x Palmeiras', { cat: 'Esportes', ch: BAND }, 'programming'],
  ['Linha de Passe: Flamengo x Vasco', { cat: 'Esportes', ch: ESPN }, 'programming'],
  ['Grande Área: Benfica x Porto', { cat: 'Desporto', ch: STV1 }, 'programming'],
  ['Domingo Desportivo', { cat: 'Desporto', ch: RTP1 }, 'programming'],
  ['El Chiringuito: Real Madrid x Barcelona', { cat: 'Deportes', ch: MDEPORTES }, 'programming'],
  ['Match of the Day: Arsenal v Chelsea', { cat: 'Sport', ch: SKYMAIN }, 'programming'],
  // A separator without spaces ("NFL‖Jacksonville…") in the sub-title is read like any other.
  ['Jacksonville Jaguars x Tennessee Titans', { sub: 'NFL‖Jacksonville Jaguars x Tennessee Titans', cat: 'Esportes', ch: ESPN }, ev('other', { discipline: 'americanfootball', comp: 'NFL' })],
];

/** The listing as the hub reads it (buildSportsData: the channel's name / group give the context and the hints). */
function classify(title: string, l: Listing) {
  const channel = { name: l.ch.name, group: l.ch.group };
  const sports = isSportsChannel(channel);
  const channelText = sports ? channelHints([channel]) : '';
  return classifyProgramme({ title, subtitle: l.sub, category: l.cat, description: l.desc }, sports, channelText);
}

/** The row's expectation with its implicit part: a sport named outright (anything but plain "other") is never "guessed". */
function expected(want: Expect): unknown {
  if (want === 'none' || want === 'programming') return want;
  const guessed = want.guessed ?? (want.sport === 'other' && !want.discipline ? undefined : false);
  return Object.fromEntries(Object.entries({ ...want, guessed }).filter(([, v]) => v !== undefined));
}

/** What the hub made of a listing, in the corpus's terms (only the fields the row asks about). */
function outcome(title: string, l: Listing, want: Expect): unknown {
  const c = classify(title, l);
  if (c.kind !== 'event' || want === 'none' || want === 'programming') return c.kind;
  const p = c.parsed!;
  const asked = expected(want) as Record<string, unknown>;
  const got: Record<string, unknown> = { sport: c.sport };
  if ('discipline' in asked) got.discipline = c.discipline;
  if ('guessed' in asked) got.guessed = !!c.guessedSport;
  if ('comp' in asked) got.comp = p.competition ?? null;
  if ('sides' in asked) got.sides = p.participants;
  if ('title' in asked) got.title = displayTitle(p);
  if ('phase' in asked) got.phase = p.phase;
  if ('replay' in asked) got.replay = p.replay ?? null;
  if ('live' in asked) got.live = p.live;
  if ('intl' in asked) got.intl = !!c.international;
  if ('sep' in asked) got.sep = p.separator;
  return got;
}

describe('sports corpus (pt-BR / pt-PT / es / en guide listings)', () => {
  it.each(CORPUS.map((r, i) => [i + 1, ...r] as const))('#%i %s', (_i, title, listing, want) => {
    expect(outcome(title, listing, want)).toEqual(expected(want));
  });

  it('covers every visible sport, the main disciplines and the non-events', () => {
    const sports = new Set(CORPUS.flatMap(([, , w]) => (typeof w === 'string' ? [] : [w.sport])));
    expect([...sports].sort()).toEqual(['basketball', 'football', 'formula1', 'other', 'tennis', 'ufc', 'volleyball']);
    expect(CORPUS.filter(([, , w]) => w === 'programming').length).toBeGreaterThan(30);
    expect(CORPUS.filter(([, , w]) => w === 'none').length).toBeGreaterThan(10);
    expect(CORPUS.length).toBeGreaterThan(300);
  });
});
