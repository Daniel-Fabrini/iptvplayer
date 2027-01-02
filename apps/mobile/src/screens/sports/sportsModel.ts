import { formatFdScore, isSportsCategory, isSportsChannelName, looksLikeKidsChannel, teamNameKey, type Channel, type CrestSport, type FdState, type ListingSource, type Programme } from '@nexus/core';
import { nationalTeams } from './sportsCountries';

/**
 * Pure rules of the Sports hub ("Desporto", Module 6). Every event comes from the provider's own guide (XMLTV /
 * Xtream EPG) and channel list: a listing becomes a sports EVENT only when it really looks like one (a sports
 * category or a sports channel, AND "A vs B" with plausible sides, a Grand Prix / race session, a UFC card, or a final /
 * stage of a named competition). Magazines, previews and news on a sports channel stay "sports programming".
 * Status is derived from the time only: there are no scores, standings or results in a guide, and none are made up.
 * Competition and team names are read from the titles with patterns; nothing here is a list of real fixtures.
 *
 * Which sport: what the listing names (a sport word, a competition, a session, a sport emoji), then its description,
 * then the channel (one that shows a single sport: Premiere, NBA TV, Combate…). A wrong sport is worse than "other":
 * two teams and nothing saying which sport stay "other" (`guessedSport`) — another channel's listing of the same match,
 * another airing of it, or the teams themselves (Wikidata, see data/teamSports.ts) may tell later.
 */

/** The hub's sports (its filters and rails). `ufc` is shown as "MMA" (UFC, Bellator, PFL, Jungle Fight…); the key stays. */
export type Sport = 'football' | 'basketball' | 'volleyball' | 'tennis' | 'formula1' | 'ufc' | 'other';
/** What the event's label says and which photograph is drawn when the guide has no image (sports without a photo use "other"'s). */
export type Discipline = 'football' | 'futsal' | 'basketball' | 'volleyball' | 'beachvolleyball' | 'handball' | 'tennis' | 'motorsport' | 'combat'
  | 'americanfootball' | 'icehockey' | 'rollerhockey' | 'baseball' | 'rugby' | 'golf' | 'cycling' | 'athletics' | 'swimming' | 'esports' | 'other';
/**
 * The hub's sections (its chips and rails): its sports — football … MMA, "other" — and the sports "other" holds that the
 * guide names surely enough to get their own section (American football, hockey, baseball, handball, futsal, other
 * motorsport, combat sports other than MMA, rugby, golf, cycling, athletics, swimming). "Other" keeps the rest.
 */
export type Section = Sport | 'americanfootball' | 'icehockey' | 'baseball' | 'rollerhockey' | 'handball' | 'futsal' | 'motorsport' | 'combat'
  | 'rugby' | 'golf' | 'cycling' | 'athletics' | 'swimming';
export type SportFilter = 'all' | Section | 'international';
export type EventStatus = 'live' | 'upcoming' | 'finished';
export type ReplayKind = 'replay' | 'highlights' | 'delayed';

export const SPORTS: readonly Sport[] = ['football', 'basketball', 'volleyball', 'tennis', 'formula1', 'ufc', 'other'];
export const DISCIPLINES: readonly Discipline[] = ['football', 'futsal', 'basketball', 'volleyball', 'beachvolleyball', 'handball', 'tennis', 'motorsport', 'combat',
  'americanfootball', 'icehockey', 'rollerhockey', 'baseball', 'rugby', 'golf', 'cycling', 'athletics', 'swimming', 'esports', 'other'];
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Airings of one event on several channels start within this of each other. */
export const DEDUPE_WINDOW = 15 * MINUTE;
/** How far back the hub looks (finished recently); channels with catch-up look back as far as their archive (≤ 3 days). */
export const PAST_WINDOW = 6 * HOUR;
export const MAX_PAST_DAYS = 3;

/** Lower case, no accents (ASCII text skips the Unicode normalisation: most guide text). */
export const fold = (s: string): string => {
  const lower = s.toLowerCase();
  return /[^\x00-\x7f]/.test(lower) ? lower.normalize('NFKD').replace(/[\u0300-\u036f]/g, '') : lower;
};
const words = (list: readonly string[]) => new RegExp(`\\b(?:${list.join('|')})\\b`);

// ---------------------------------------------------------------- markers (en / pt / es)

const LIVE_WORDS = 'live|ao vivo|direto|directo|em direto|en directo|en vivo';
const LIVE_TAG = /^(?:live|ao vivo|direto|directo|em direto|en directo|en vivo|d)$/;
const REPLAY_WORDS = 'repeticao|repeticion|replay|reprise|reapresentacao|vt|jogo completo|partida completa|partido completo|full match|diferido|en diferido|delayed|gravado|grabado';
const REPLAY_TAG = new RegExp(`^(?:r|rep\\.?|rediffusion|${REPLAY_WORDS})$`);
const DELAYED = /diferido|delayed|gravado|grabado/;
const SEP = '\\s*[:!\\-–—|‖│]\\s*';
const LIVE_PREFIX = new RegExp(`^(?:${LIVE_WORDS})${SEP}`);
const LIVE_SUFFIX = new RegExp(`\\s+[-–—|‖│]\\s+(?:${LIVE_WORDS})\\s*$`);
/** "Flamengo x Palmeiras AO VIVO" (no separator): only the forms of several words. */
const LIVE_TAIL = /\s+(?:ao vivo|em direto|en directo|en vivo)\s*$/;
/** "Live Premier League: A v B": a leading live word before a listing that names a match. */
const LIVE_LEAD = /^(?:live|ao vivo|en vivo|en directo|em direto)\s+(?=\S)/;
const REPLAY_PREFIX = new RegExp(`^(?:repeticao|repeticion|replay|reprise|reapresentacao|vt|jogo completo|partida completa|partido completo|full match|diferido|en diferido|delayed)${SEP}`);
const REPLAY_SUFFIX = new RegExp(`\\s+[-–—|‖│]\\s+(?:repeticao|repeticion|replay|reprise|reapresentacao|vt|jogo completo|diferido|en diferido|delayed|gravado)\\s*$`);
/** Symbols and emoji around a title ("🔴 AO VIVO | …", "⚽ A x B"): never part of a name. */
const LEAD_SYMBOLS = /^[\p{Extended_Pictographic}\uFE0F\u200D\u20E3\s•●○◉▶►▸|·*~]+/u;
const TRAIL_SYMBOLS = /[\p{Extended_Pictographic}\uFE0F\u200D\u20E3\s•●○◉◀◄|·*~]+$/u;
const HIGHLIGHTS = /\b(?:resumo|resumen|resumos|highlights|melhores momentos|mejores momentos|compacto|best of)\b/;
/** Shows about a match rather than the match: previews, analysis, studio, news, documentaries, draws, ceremonies. */
const MAGAZINE = /\b(?:antevisao|antevision|previa|preview|pre[- ]?jogo|pre[- ]?match|pre[- ]?partido|pos[- ]?jogo|pos[- ]?match|post[- ]?match|pos[- ]?partido|analise|analisis|analysis|debate|tertulia|magazine|revista|noticias|news|noticiario|reportagem|reportaje|documentario|documental|documentary|entrevista|interview|talk|show|programa|especial|special|countdown|build-?up|studio|estudio|retrospectiva|flashback|ultimate knockouts|embedded|edicao|edition|edicion|esquenta|aquecimento|bastidores|sorteio|draw|cerimonia|premiacao|awards|gala|mesa redonda|resenha|pre[- ]?corrida|pos[- ]?corrida|pre[- ]?race|post[- ]?race|pre[- ]?carrera|post[- ]?carrera|pre[- ]?gp)\b/;
/**
 * Sports programmes that guides list like matches ("Acesso Total vs Ippon", "Bate-Bola - 1ª Edição"): studio shows,
 * documentaries, news and talk shows of BR / PT / ES / EN sports channels. A title or a side naming one is never an event.
 */
const KNOWN_SHOWS = /\b(?:acesso total|selecao sportv|troca de passes|redacao sportv|sportv news|ta na area|linha de passe|bate-?bola|sportscenter|jogo aberto|(?:os )?donos da bola|mais futebol|grande area|trio d.?ataque|trio de ataque|domingo desportivo|universo desportivo|globo esporte|esporte espetacular|bem,? amigos|arena sportv|grande circulo|planeta extremo|sportv reporter|espn fc|resenha espn|futebol no mundo|abre o jogo|cartao verde|fim de papo|show do esporte|mundo da bola|revista do esporte|esporte total|domingo esportivo|jogo limpo|central do apito|linha de fundo|conexao sportv|zona mista|bancada central|tribuna desportiva|el chiringuito|jugones|el partidazo|carrusel deportivo|tiempo de juego|el larguero|estudio estadio|deportes cuatro|el dia despues|futbol es radio|informe robinson|directo gol|match of the day|soccer saturday|football focus|final score|soccer am|good morning football|around the horn|first take|pardon the interruption|inside the nba|nba gametime|nfl gameday|the football show)\b/;
/** Categories that are clearly not sport: a "vs" in a film or a cartoon is not a match. */
const NON_SPORT_CATEGORY = /\b(?:movies?|films?|filmes?|peliculas?|cinema|series?|kids|children|infantil|animacao|animation|animacion|cartoons?|desenhos?(?: animados)?|novelas?|telenovelas?|soap|reality|music|musica|documentar\w*|comedy|comedia|drama|terror|horror|suspense|thriller|talk show|humor)\b/;
/**
 * The cheap test (on the raw title: no accent folding) that lets a listing of a channel that is not a sports channel,
 * without a sports category, through to parsing. Everything else on such channels is skipped in microseconds.
 */
const QUICK_EVENT = /\s(?:vs\.?|v\.?|x|@)\s|gran(?:d|de)? pr|grand prix|\bufc\b|\bf1\b|f[oó]rmula ?1|\bnba\b/i;
/**
 * The same kind of test for a sports channel / category: without a versus, a dash, a Grand Prix or session word, a
 * fight-card word or a final / matchday word, a listing cannot be an event (a magazine): it is not parsed.
 */
const EVENTISH = /\s(?:vs\.?|v\.?|x|×|@|at|versus|contra|[-–—])\s|gran(?:d|de)? pr|grand prix|\bgp\b|e-?prix|ufc|fight night|main card|prelims|preliminares|bellator|pfl|final|jornada|matchday|rodada|fecha|giornata|spieltag|round|ronda|qualif|clasific|classific|corrida|race|carrera|treinos?|practice|libres|\bfp[123]\b|sprint|shootout|etapa|stage/i;

const VERSUS = /^(.*?\S)\s+(?:[Vv][Ss]\.?|v\.?|[xX×@]|versus|Versus|VERSUS|contra|Contra|CONTRA)\s+(\S.*)$/;
/** "Lakers at Celtics" (US listings): read only where a US league / sport is named. */
const AT = /^(.*?\S)\s+at\s+(\S.*)$/;
const US_CONTEXT = /\b(?:nba|wnba|nfl|nhl|mlb|mls|ncaa|college|basketball|baseball|hockey|football)\b/;
/**
 * Between a competition and the match in a guide title ("Premier League: A x B", "Campeonato Inglês ‖ A x B"): a colon,
 * or any vertical bar providers use — "|", "||", "‖" and its lookalikes (∥ ǁ ǀ ׀ । ॥ ∣ ⏐ │ ┃ ║ ╎ ╏ ❘ ❙ ❚ ︱ ︲ ｜ ￨ ¦)
 * — or a bullet ("•"), one or several in a row.
 */
const SEPARATORS = '|¦ǀǁ׀।॥‖∣∥⏐│┃║╎╏❘❙❚︱︲｜￨•';
const PARTS = new RegExp(`\\s*:\\s+|[\\s\\u200b]*[${SEPARATORS}]+[\\s\\u200b]*`, 'u');
/** A piece that still has a separator in it, or is a match itself, is not a competition / phase name. */
const NOT_A_NAME = new RegExp(`[${SEPARATORS}]`, 'u');
const DASH = /\s+[-–—]\s+/;
/** "Roland Garros. Final masculina", "GP Abu Dabi. Carrera" (Spanish guides): a full stop before a phase separates like a dash. */
const DOT_PHASE = /\.\s+(?=(?:final|semi|cuartos|octavos|quartas|oitavas|carrera|clasificaci|entrenamientos|libres|sprint|qualif|corrida|treino|jornada|rodada|race|practice)\b)/gi;

// ---------------------------------------------------------------- sports (en / pt-PT / pt-BR / es)

const F1 = /\b(?:formula ?1|formula one|f1)\b/;
const GP = /\b(?:gran(?:d|de)? pr(?:emio|ix)|grand prix|gp|e-?prix)\b/;
const SESSION = /\b(?:qualificacao|classificacao|treino classificatorio|classificatorio|qualifying|clasificacion|corrida(?: sprint)?|race|carrera|treinos? livres?(?: \d)?|free practice(?: \d)?|practice \d|fp[123]|libres \d|entrenamientos libres|sprint(?: race| shootout| qualifying)?|shootout)\b/;
const MOTOR = /\b(?:motor ?sports?|motorsport|automobilismo|automovilismo|motociclismo|motor|racing|corridas)\b/;
const OTHER_MOTOR = /\b(?:motogp|moto ?gp|moto2|moto3|superbike|wsbk|wrc|rally|rali|nascar|indycar|indy ?car|indy ?500|formula indy|formula e|formula 2|formula 3|f2|f3|dakar|dtm|wec|le mans|karting|kart|stock car|porsche cup|tc2000|turismo carretera|imsa|supercars|motocross|supercross)\b/;
const UFC = /\b(?:ufc|mma|bellator|pfl|cage warriors|ksw|one championship|one fc|artes marciais mistas|artes marciales mixtas|jungle fight|lfa|shooto)\b/;
const UFC_CARD = /\b(?:ufc \d{2,4}|ufc fight night|fight night|main card|early prelims|prelims|preliminares|card principal|card preliminar|main event|bellator \d+|pfl \d+)\b/;
const COMBAT = /\b(?:boxe|boxing|boxeo|kickboxing|muay thai|judo|karate|taekwondo|wrestling|luta livre|lucha libre|luta olimpica|wwe|aew|jiu-?jitsu|bjj|grappling|sumo)\b/;
const FUTSAL = /\b(?:futsal|futebol de salao|futbol sala|futbol de salon|lnf|lnfs|liga nacional de futsal)\b/;
const BEACH_VOLLEY = /\b(?:volei de praia|voleibol de praia|voley playa|voleibol de playa|beach volley(?:ball)?)\b/;
const AMERICAN_FOOTBALL = /\b(?:nfl|futebol americano|futbol americano|american football|college football|ncaa football|ncaaf|super bowl|cfl|xfl)\b/;
const BASKETBALL = /\b(?:basket\w*|basquet\w*|baloncesto|nba|wnba|g league|euroliga|euroleague|eurocup|eurobasket|liga endesa|acb|nbb|lpb|lbf|fiba|march madness)\b/;
const VOLLEYBALL = /\b(?:volei|voleibol|volleyball|voley|volley|vnl|volleyball nations league|superliga (?:masculina|feminina|b|c)|superliga de volei|cev|superlega|plusliga)\b/;
const HANDBALL = /\b(?:andebol|handebol|handball|balonmano|ehf|asobal)\b/;
const ICE_HOCKEY = /\b(?:nhl|ice hockey|hoquei no gelo|hockey (?:sobre|en) hielo|hockey hielo|khl|stanley cup)\b/;
const ROLLER_HOCKEY = /\b(?:hoquei em patins|hoquei sobre patins|hoquei patins|hockey (?:sobre|en) patines|hockey patines|roller hockey|rink hockey)\b/;
const BASEBALL = /\b(?:mlb|baseball|beisebol|basebol|beisbol|grandes ligas|kbo|npb|nippon professional baseball|lmb|liga mexicana de beisbol|lvbp|lidom|cpbl|serie del caribe|caribbean series)\b/;
const RUGBY = /\b(?:rugby|rugbi|raguebi|six nations|seis nacoes|seis naciones|super rugby|top 14)\b/;
const GOLF = /\b(?:golfe?|pga|lpga|ryder cup|dp world tour|liv golf|masters de augusta|augusta masters)\b/;
/** Sports that contain another sport's word: table tennis, beach soccer, water polo (before tennis, football, swimming). */
const LOOKALIKE = /\b(?:tenis de mesa|table tennis|ping[- ]pong|futebol de praia|futebol de areia|beach soccer|futbol playa|futbol de playa|polo aquatico|water ?polo|waterpolo)\b/;
const TENNIS = /\b(?:tenis(?! clube| club)|tennis(?! club)|atp|wta|davis cup|copa davis|taca davis|billie jean king|wimbledon|roland garros|australian open|aberto da australia|masters 1000|laver cup)\b/;
const CYCLING = /\b(?:ciclismo|cycling|tour de france|volta a (?:portugal|franca|espanha|italia|catalunha|catalunya|suica)|vuelta|giro d ?italia|paris-?roubaix|uci)\b/;
const ATHLETICS = /\b(?:atletismo|athletics|diamond league|maratona|marathon|sao silvestre)\b/;
const SWIMMING = /\b(?:natacao|swimming|natacion|esportes aquaticos|desportos aquaticos|deportes acuaticos|aquatics|saltos ornamentais)\b/;
const ESPORTS = /\b(?:e-?sports?|cblol|league of legends|counter-?strike|cs2|csgo|valorant|dota ?2|free fire|fortnite|rainbow six)\b/;
const OTHER_SPORT = /\b(?:cricket|icc|ipl|indian premier league|snooker|sinuca|bilhar|darts|dardos|padel|equitacao|hipismo|surf|surfe|skate|skateboarding|ski|esqui|xadrez|chess|ginastica|gymnastics|badminton|triatlo|triathlon|bocha|bowling|softbol|softball|lacrosse|curling|biathlon|esgrima|fencing|canoagem|canoeing|levantamento de peso|weightlifting|hockey|hoquei|hoquei em campo|field hockey|afl|gaelic|poker)\b/;
const FOOTBALL = /\b(?:futebol|football|soccer|futbol|calcio|fussball|voetbal)\b/;
const BR_STATES = 'paulista|carioca|mineiro|gaucho|paranaense|baiano|pernambucano|cearense|goiano|catarinense|brasiliense|potiguar|paraibano|alagoano|sergipano|maranhense|piauiense|paraense|amazonense|capixaba|mato-grossense|sul-mato-grossense|tocantinense|rondoniense|acreano|amapaense|roraimense';
/**
 * Competitions that are football and nothing else (as pt / es / en guides name them). Generic words ("Liga", "Copa",
 * "Taça", "Supertaça", "Nations League"…) are not on it: every sport has a "Liga Placard" or a "Supertaça".
 */
const FOOTBALL_COMP = words([
  'brasileirao', 'campeonato brasileiro', 'serie [a-d][1-3]?', 'copa do brasil', 'copa do nordeste', 'nordestao', 'copa verde', 'copinha', 'copa sao paulo',
  'libertadores', 'sul-?americana', 'sudamericana', 'recopa', 'paulistao', 'cariocao', 'gauchao', 'baianao', 'goianao', `campeonato (?:${BR_STATES})`,
  'campeonato (?:ingles|espanhol|italiano|alemao|frances|portugues|holandes|argentino|saudita|turco|belga|escoces|mexicano)', 'eliminatorias',
  'copa america', 'copa do mundo', 'copa del mundo', 'world cup', 'mundial de clubes', 'club world cup', 'fifa', 'uefa', 'conmebol', 'concacaf',
  'premier league', 'laliga', 'la liga', 'copa del rey', 'supercopa de espana', 'supercopa do brasil', 'coppa italia', 'bundesliga', 'dfb-?pokal',
  'ligue [12]', 'coupe de france', 'eredivisie', 'liga portugal', 'primeira liga', 'i liga', 'ii liga', 'liga [23]', 'liga revelacao', 'liga bpi',
  'taca de portugal', 'taca da liga', 'allianz cup', 'supertaca candido de oliveira', 'campeonato de portugal', 'saudi pro league', 'liga profesional',
  'liga mx', 'mls', 'major league soccer', 'champions league', 'champions(?! (?:trophy|tour|cup|series))', 'liga dos campeoes', 'liga de campeones', 'europa league', 'liga europa',
  'conference league', 'liga conferencia', 'eurocopa', 'euro \\d{4}', 'fa cup', 'efl', 'carabao', 'league cup', 'scottish premiership', 'spfl',
]);
/** Channels that show football only (by name / group): two teams there are a football match. Club channels (BTV, Sporting TV…) also show their other sports. */
const FOOTBALL_CHANNEL = /\b(?:futebol|football|soccer|futbol|calcio|fussball|(?<!cinema |sky )premiere(?! (?:movies?|filmes?|cinema))|laliga|la liga|premier league|serie a|bundesliga|ligue 1|movistar (?:liga|futbol)|mutv|lfctv|chelsea tv|real madrid tv)\b/;
/** Channels that show one other sport, as their name says. */
const CHANNEL_SPORTS: readonly [RegExp, Sport, Discipline][] = [
  [F1, 'formula1', 'motorsport'],
  [/\b(?:ufc|mma|bellator|pfl|combate|fight ?(?:network|channel|pass))\b/, 'ufc', 'combat'],
  [BASKETBALL, 'basketball', 'basketball'],
  [/\b(?:tennis|tenis)\b/, 'tennis', 'tennis'],
  [/\bgolf\b/, 'other', 'golf'],
  [/\bnfl\b/, 'other', 'americanfootball'],
  [/\bnhl\b/, 'other', 'icehockey'],
  [/\bmlb\b/, 'other', 'baseball'],
  [MOTOR, 'other', 'motorsport'],
];
/** Sport words / competitions → the sport, most specific first (futsal before football, beach volleyball before volleyball…). */
const NAMED: readonly [RegExp, Sport, Discipline][] = [
  [UFC, 'ufc', 'combat'],
  [OTHER_MOTOR, 'other', 'motorsport'],
  [FUTSAL, 'other', 'futsal'],
  [BEACH_VOLLEY, 'volleyball', 'beachvolleyball'],
  [AMERICAN_FOOTBALL, 'other', 'americanfootball'],
  [BASKETBALL, 'basketball', 'basketball'],
  [VOLLEYBALL, 'volleyball', 'volleyball'],
  [HANDBALL, 'other', 'handball'],
  [ICE_HOCKEY, 'other', 'icehockey'],
  [ROLLER_HOCKEY, 'other', 'rollerhockey'],
  [BASEBALL, 'other', 'baseball'],
  [RUGBY, 'other', 'rugby'],
  [GOLF, 'other', 'golf'],
  [LOOKALIKE, 'other', 'other'],
  [TENNIS, 'tennis', 'tennis'],
  [COMBAT, 'other', 'combat'],
  [CYCLING, 'other', 'cycling'],
  [ATHLETICS, 'other', 'athletics'],
  [SWIMMING, 'other', 'swimming'],
  [ESPORTS, 'other', 'esports'],
  [OTHER_SPORT, 'other', 'other'],
];
/** A sport emoji in the provider's title ("⚽ A x B", "🏐 A x B") names the sport as surely as a word. */
const EMOJI: readonly [RegExp, Sport, Discipline][] = [
  [/⚽/u, 'football', 'football'], [/🏀/u, 'basketball', 'basketball'], [/🏐/u, 'volleyball', 'volleyball'], [/🎾/u, 'tennis', 'tennis'],
  [/🏎|🏁|🏍/u, 'other', 'motorsport'], [/🥊|🥋/u, 'other', 'combat'], [/🏈/u, 'other', 'americanfootball'], [/⚾/u, 'other', 'baseball'],
  [/🏒/u, 'other', 'icehockey'], [/⛳|🏌/u, 'other', 'golf'], [/🚴/u, 'other', 'cycling'], [/🏉/u, 'other', 'rugby'], [/🤾/u, 'other', 'handball'], [/🏊/u, 'other', 'swimming'],
];

/** Named competitions (patterns, not a list of fixtures): generic words and the sports' own. */
const COMPETITION = words([
  'liga', 'ligas', 'league', 'laliga', 'premier', 'champions', 'campeoes', 'campeones', 'europa league', 'liga europa', 'conference league', 'liga conferencia',
  'taca', 'copa', 'cup', 'coupe', 'coppa', 'pokal', 'mundial', 'world cup', 'euro ?\\d{2,4}', 'euro', 'europeu', 'eurocopa', 'nations league', 'liga das nacoes',
  'liga de naciones', 'serie [a-d]', 'bundesliga', 'ligue [12]', 'eredivisie', 'primeira liga', 'brasileirao', 'paulistao', 'cariocao', 'gauchao', 'libertadores',
  'sudamericana', 'sul-?americana', 'recopa', 'copinha', 'eliminatorias', 'supertaca', 'supercopa', 'super cup', 'supercup', 'fa cup', 'carabao', 'efl', 'mls',
  'primera division', 'segunda liga', 'championship', 'conmebol', 'concacaf', 'uefa', 'fifa', 'formula ?1', 'formula one', 'formula e', 'f1', 'motogp',
  'stock car', 'indycar', 'nascar', 'wec', 'wrc', 'ufc', 'bellator', 'pfl', 'jungle fight', 'nba', 'wnba', 'nbb', 'lbf', 'nfl', 'nhl', 'mlb', 'euroliga',
  'euroleague', 'eurocup', 'acb', 'superliga', 'superlega', 'vnl', 'cev', 'ehf', 'asobal', 'lnf', 'grand slam', 'wimbledon', 'roland garros', 'us open',
  'australian open', 'atp', 'wta', 'ryder cup', 'pga', 'tour de france', 'vuelta', 'volta a [a-z]+', 'giro', 'circuito', 'circuit', 'diamond league', 'six nations',
  'seis nacoes', 'cblol', 'olimpic\\w*', 'olympic\\w*', 'jogos olimpicos', 'juegos olimpicos', 'torneio', 'torneo', 'tournament', 'trophy', 'trofeu',
  'trofeo', 'campeonato', 'qualificacao mundial', 'qualificacao europeu', 'qualifiers?', 'amigavel internacional', 'international friendly',
]);
const INTERNATIONAL = words([
  'uefa', 'fifa', 'conmebol', 'concacaf', 'champions', 'campeoes', 'campeones', 'europa league', 'liga europa', 'conference league', 'liga conferencia',
  'mundial', 'world cup', 'copa do mundo', 'copa del mundo', 'euro ?\\d{2,4}', 'eurocopa', 'europeu', 'nations league', 'liga das nacoes', 'liga de naciones',
  'nacoes', 'nations', 'naciones', 'copa america', 'libertadores', 'sudamericana', 'sul-?americana', 'recopa', 'eliminatorias', 'africa cup', 'gold cup',
  'olimpic\\w*', 'olympic\\w*', 'qualificacao mundial', 'qualificacao europeu', 'qualifiers', 'amigavel internacional', 'international friendly', 'selecao',
  'seleccion', 'national team', 'supertaca europeia', 'uefa super cup', 'mundial de clubes', 'club world cup', 'fiba', 'euroliga', 'euroleague', 'vnl', 'cev',
  'ehf', 'davis cup', 'copa davis', 'ryder cup', 'six nations', 'seis nacoes', 'seis naciones',
]);
const STAGE = /\b(?:final|finais|finals?|grande final|meias?-?finais|meia-?final|semi-?finals?|semifinal(?:es)?|semifinais|quartos(?: de)? final|quartas(?: de)? final|quarter-?finals?|cuartos de final|oitavos(?: de)? final|oitavas(?: de)? final|octavos de final|round of (?:16|32)|playoffs?|play-offs?|repescagem|decisao)\b/;
/** "Jornada 12", "Rodada 11", "11ª Rodada", "15.ª Jornada": a matchday is a phase, never an event alone (a matchday has many matches). */
const MATCHDAY = /\b(?:(?:jornada|matchday|rodada|fecha|giornata|spieltag|round|ronda) ?\d{1,2}|\d{1,2}\.?(?:a|o)? ?(?:jornada|rodada|fecha|giornata|round|ronda))\b/;
/** A stage of a race ("15.ª Etapa", "Stage 15"): one event with a named competition. */
const ETAPA = /\b(?:\d{1,2}\.?(?:a|o)? ?etapa|etapa \d{1,2}|stage \d{1,2}|tappa \d{1,2})\b/;
/** Pieces of a title that are only a label (a sport, "live", "Desporto"): never a name, a competition or a side. */
const GENERIC = /^(?:futebol|football|soccer|futbol|desporto|desportos|deportes?|esportes?|sports?|direto|directo|live|ao vivo|en vivo|mock|futsal|futbol sala|futebol de salao|futebol feminino|futbol femenino|women'?s football|volei|voleibol|volleyball|voley|volei de praia|voleibol de praia|beach volley(?:ball)?|basquete|basquetebol|basket|basketball|baloncesto|tenis|tennis|andebol|handebol|handball|balonmano|hoquei(?: em patins| no gelo)?|hockey(?: sobre patines| sobre hielo)?|rugby|golfe?|ciclismo|cycling|atletismo|athletics|natacao|swimming|natacion|boxe|boxing|boxeo|mma|lutas?|automobilismo|automovilismo|motorsport|motociclismo|futebol americano|american football|basebol|beisebol|baseball|e-?sports?)$/;

// ---------------------------------------------------------------- channels

/** Sports channels by name / group, as providers name them (en / pt / es) — hints, not a list of brands. */
const SPORTS_CHANNEL = /\b(?:sports?|desporto|deportes?|esportes?|sportv|sport ?tv|bandsports|xsports|teledeporte|eleven|dazn|eurosport|espn|bein|arena ?sports?|sky ?sports?|tnt ?sports?|premier ?sports?|(?<!cinema |sky )premiere(?! (?:movies?|filmes?|cinema))|laliga ?tv|movistar ?(?:deportes|laliga|liga|f1|futbol)|benfica ?tv|btv|canal ?11|sporting ?tv|porto ?canal|a bola tv|f1 ?tv|f1|formula ?1|ufc|fight ?(?:network|channel|pass)|combate|motor ?(?:sport|tv)?|motorvision|racing|golf|tennis|nba ?tv|nba|nfl|nhl|mlb|futebol|football|soccer|fussball|calcio|laliga|la liga|primeira liga|liga (?:portugal|nos|bpi|mx|profesional|betplay|revelacao|[123]|f|de campeones|dos campeoes|europa|conferencia|endesa|acb|pro))\b/;

/**
 * The text the classifier reads a guide's channel hints from ("Premiere", "NBA TV", "Combate", "F1"…): the folded names
 * of the channels sharing the guide, then — after " ¦ " — their groups.
 */
export const channelHints = (channels: readonly Pick<Channel, 'name' | 'group'>[]): string =>
  fold(`${channels.map((c) => c.name).join(' ')} ¦ ${channels.map((c) => c.group).join(' ')}`);
/** A group that also says "sports" in general ("Futebol e Esportes") is not a football-only group. */
const MIXED_GROUP = /\b(?:esportes?|desportos?|deportes?|sports?|outros|others|varios)\b/;

/** True when a channel's name, group or canonical category says sports. */
export function isSportsChannel(c: Pick<Channel, 'name' | 'group' | 'category'>): boolean {
  // A channel named after a football competition ("Brasileirão", "Premier League") is a sports channel too.
  // Or a sports channel by name wherever the provider filed it ("SporTV 2", "Premiere 3", "CazéTV"; device test).
  if (isSportsChannelName(c.name)) return true;
  // Never a cartoon, even under a sports group or with a sports word in its name ("Pokémon: Liga Índigo"; device test).
  if (looksLikeKidsChannel(c.group, c.name)) return false;
  return c.category === 'sports' || SPORTS_CHANNEL.test(fold(`${c.group} ${c.name}`)) || FOOTBALL_COMP.test(fold(c.name));
}

// ---------------------------------------------------------------- titles

export interface ParsedTitle {
  /** The title without provider tags and live / replay markers. */
  clean: string;
  /** Teams or athletes ("A vs B"), in the guide's order; empty when the title has none. */
  participants: string[];
  /** "@" for "Away @ Home" (basketball listings), "vs" otherwise. */
  separator: 'vs' | '@';
  /** The sides were separated by a dash only ("Benfica - Porto"): accepted only in a sports context. */
  dashVersus: boolean;
  competition?: string;
  /** "Qualificação", "Final", "Jornada 12", "Main Card"… */
  phase?: string;
  /** The event's own name when it has no sides ("Grande Prémio Mock"). */
  name?: string;
  live: boolean;
  replay?: ReplayKind;
  magazine: boolean;
  /** A Grand Prix / race session or a fight card. */
  eventKeyword: boolean;
  /** A final / semi-final / race stage (an event only with a named competition). */
  stageKeyword: boolean;
}

const plausibleSide = (s: string): boolean => {
  const t = s.trim();
  if (t.length < 2 || t.length > 48 || !/\p{L}/u.test(t)) return false;
  if (t.split(/\s+/).length > 6) return false;
  const f = fold(t);
  // "Sport" is a club (Sport Recife), not only a label.
  // "Sport" (Recife) and "Athletics" (the baseball team) are names of teams, not only sport words.
  return !MAGAZINE.test(f) && !KNOWN_SHOWS.test(f) && !HIGHLIGHTS.test(f) && !(GENERIC.test(f) && f !== 'sport' && f !== 'athletics');
};
const isPhase = (f: string) => SESSION.test(f) || UFC_CARD.test(f) || STAGE.test(f) || MATCHDAY.test(f) || ETAPA.test(f);
/** A side separated only by a dash must also look like a team name: short, capitalised, no competition / stage words. */
const dashSide = (s: string): boolean => {
  if (!plausibleSide(s)) return false;
  const t = s.trim();
  const f = fold(t);
  return t.split(/\s+/).length <= 4 && /^[\p{Lu}\d]/u.test(t) && !COMPETITION.test(f) && !isPhase(f) && !GP.test(f);
};

function stripMarkers(title: string): { s: string; live: boolean; replay?: ReplayKind } {
  // "🔴" is how many providers write "live" in a title.
  let live = /\u{1F534}/u.test(title);
  let replay: ReplayKind | undefined;
  let s = title.trim().replace(LEAD_SYMBOLS, '').replace(TRAIL_SYMBOLS, '').replace(/^(?:\s*\[[^\]]{1,24}\])+\s*/, (m) => {
    for (const tag of m.matchAll(/\[([^\]]{1,24})\]/g)) {
      const f = fold(tag[1]!).trim();
      if (LIVE_TAG.test(f)) live = true;
      else if (REPLAY_TAG.test(f)) replay = DELAYED.test(f) ? 'delayed' : 'replay';
    }
    return '';
  });
  s = s.replace(/\s*[([]([^)\]]{1,24})[)\]]/g, (m, inner: string) => {
    const f = fold(inner).trim();
    if (LIVE_TAG.test(f)) { live = true; return ''; }
    if (REPLAY_TAG.test(f)) { replay ??= DELAYED.test(f) ? 'delayed' : 'replay'; return ''; }
    return m;
  });
  s = s.replace(LEAD_SYMBOLS, '');
  for (let i = 0; i < 3; i++) {
    const f = fold(s);
    let m = LIVE_PREFIX.exec(f) ?? LIVE_SUFFIX.exec(f) ?? LIVE_TAIL.exec(f);
    if (m) { live = true; s = m.index === 0 ? s.slice(m[0].length) : s.slice(0, m.index); continue; }
    if (/\s+LIVE\s*$/.test(s)) { live = true; s = s.replace(/\s+LIVE\s*$/, ''); continue; }
    m = REPLAY_PREFIX.exec(f) ?? REPLAY_SUFFIX.exec(f);
    if (m) { replay ??= DELAYED.test(m[0]) ? 'delayed' : 'replay'; s = m.index === 0 ? s.slice(m[0].length) : s.slice(0, m.index); continue; }
    m = LIVE_LEAD.exec(f);
    if (m && VERSUS.test(s.slice(m[0].length))) { live = true; s = s.slice(m[0].length); continue; }
    break;
  }
  return { s: s.replace(/\s+/g, ' ').trim(), live, replay };
}

/** Title parts, trimmed, without empty ones or a piece repeated ("Tóquio, Japão — Finais ‖ Tóquio, Japão — Finais"). */
function uniqueParts(parts: readonly string[]): string[] {
  const seen = new Set<string>();
  return parts.map((x) => x.trim()).filter((x) => { const k = fold(x); if (!x || seen.has(k)) return false; seen.add(k); return true; });
}
/** Splits a title part on dashes, keeping only non-empty pieces. */
const dashPieces = (s: string): string[] => s.split(DASH).map((x) => x.trim()).filter(Boolean);
/** Whether a piece of text is the same match as the sides already read ("Crystal Palace x Arsenal" again, any separator). */
function sameMatch(s: string, sides: readonly string[]): boolean {
  const m = VERSUS.exec(s.trim());
  if (!m) return false;
  const key = (x: string) => fold(x).replace(/[^a-z0-9]+/g, ' ').trim();
  const pair = [key(m[1]!), key(m[2]!)].sort().join('|');
  return pair === sides.map(key).sort().join('|');
}
/** A trailing "(…)" of a side ("Porto (Liga Portugal)") goes to the descriptors. */
function takeParens(s: string, into: string[]): string {
  return s.replace(/\s*\(([^)]{2,40})\)\s*$/, (_, inner: string) => { into.push(inner.trim()); return ''; }).trim();
}

interface Sides { participants: string[]; separator: 'vs' | '@'; dashVersus: boolean; descriptors: string[] }

/** The sides of "A vs B" / "A x B" / "A @ B" / "A at B" (US) / "A - B" in title parts, and the other pieces (descriptors). */
function readSides(parts: readonly string[], us: boolean): Sides {
  const descriptors: string[] = [];
  let participants: string[] = [];
  let separator: 'vs' | '@' = 'vs';
  let dashVersus = false;
  for (const part of parts) {
    let m = participants.length ? null : VERSUS.exec(part);
    const at = !m && !participants.length && us ? AT.exec(part) : null;
    m ??= at;
    if (m) {
      const left = dashPieces(m[1]!);
      const right = dashPieces(m[2]!);
      const extra: string[] = [];
      const a = takeParens(left.pop() ?? '', extra);
      const b = takeParens(right.shift() ?? '', extra);
      if (plausibleSide(a) && plausibleSide(b)) {
        participants = [a, b];
        separator = at || /\s@\s/.test(part) ? '@' : 'vs';
        descriptors.push(...left, ...right, ...extra);
        continue;
      }
    }
    descriptors.push(...dashPieces(part));
  }
  if (!participants.length) {
    // "Benfica - Porto": two dash pieces that both look like team names; "Liga Endesa - Unicaja - Valencia Basket"
    // (Spanish guides): a competition, then the two sides.
    for (const part of parts) {
      const pieces = dashPieces(part);
      const from = pieces.length === 2 ? 0 : pieces.length === 3 && COMPETITION.test(fold(pieces[0]!)) ? 1 : -1;
      if (from >= 0 && dashSide(pieces[from]!) && dashSide(pieces[from + 1]!)) {
        participants = [pieces[from]!, pieces[from + 1]!];
        dashVersus = true;
        const i = descriptors.indexOf(pieces[from]!);
        if (i >= 0) descriptors.splice(i, 2);
        break;
      }
    }
  }
  return { participants, separator, dashVersus, descriptors };
}

/** 3-letter words written in capitals that are words, not acronyms ("SÃO PAULO", "RIO AVE"). */
const WORD3 = new Set(['sao', 'rio', 'san', 'boa', 'new', 'man', 'sul', 'mar', 'sol', 'paz', 'luz', 'bay', 'red', 'ilha', 'vila', 'leo', 'ivo', 'ana']);
const SMALL = new Set(['de', 'da', 'do', 'dos', 'das', 'del', 'la', 'las', 'los', 'of', 'the', 'and', 'di', 'van', 'von', 'le', 'du']);
/** A name written in capitals in a title written in capitals ("SÃO PAULO X CORINTHIANS"): "São Paulo"; acronyms stay ("CRB", "Atlético-MG"). */
function tidyCase(s: string): string {
  if (/\p{Ll}/u.test(s)) return s;
  let first = true;
  return s.replace(/\p{L}[\p{L}'’]*/gu, (w) => {
    const f = fold(w);
    const isFirst = first;
    first = false;
    if (!isFirst && SMALL.has(f)) return w.toLocaleLowerCase('pt');
    if ([...w].length <= 3 && !WORD3.has(f) && !SMALL.has(f)) return w;
    return w.charAt(0) + w.slice(1).toLocaleLowerCase('pt');
  });
}

/** The first sentence of a description ("Flamengo x Palmeiras. Direto do Maracanã…" → "Flamengo x Palmeiras"), when short. */
export function descriptionLead(description: string): string {
  const first = description.trim().split(/(?<=[.!?;])\s|\n|,\s/)[0]?.replace(/[.!?;:]+$/, '').trim() ?? '';
  return first.length <= 80 ? first : '';
}

/**
 * Reads a guide title (and sub-title, and — when the title is only a competition or a sport, as in "Futebol" /
 * "Campeonato Brasileiro" — the first sentence of the description, `lead`): provider tags and live / replay markers,
 * the sides of "A vs B" / "A x B" / "A @ B" / "A - B", the competition, the phase and an event name. Pure text work:
 * whether it is an event is decided by classifyProgramme with the category and the channel.
 */
export function parseEventTitle(title: string, subtitle?: string, lead?: string): ParsedTitle {
  const { s: clean, live: liveTitle, replay: marked } = stripMarkers(title);
  let live = liveTitle;
  let replay = marked;
  const capitals = !/\p{Ll}/u.test(clean) && /\p{Lu}.*\p{Lu}/u.test(clean);
  const cleanFold = fold(clean);
  const parts = uniqueParts(clean.replace(DOT_PHASE, ' - ').split(PARTS));
  const us = US_CONTEXT.test(cleanFold);
  let { participants, separator, dashVersus, descriptors } = readSides(parts, us);
  // The sub-title: the match when the title has none ("Campeonato Brasileiro" / "Flamengo x Palmeiras"); otherwise its
  // pieces, without the ones that only repeat the match ("Campeonato Inglês ‖ A x B" under "A x B").
  let sub: string[] = [];
  const subMarked = subtitle ? stripMarkers(subtitle) : undefined;
  const subText = subMarked?.s ?? '';
  if (subMarked) { live ||= subMarked.live; replay ??= subMarked.replay; }
  if (subText && fold(subText) !== cleanFold) {
    const seen = new Set(parts.map(fold));
    // Its pieces (a long sub-title — "NFL ‖ A x B ‖ Semana 17 ‖ Temporada regular…" — still names the league), without a
    // piece that is really a sentence.
    const subParts = uniqueParts(subText.replace(DOT_PHASE, ' - ').split(PARTS)).filter((x) => !seen.has(fold(x)) && x.length <= 80);
    if (!participants.length) {
      const fromSub = readSides(subParts, us || US_CONTEXT.test(fold(subText)));
      if (fromSub.participants.length && !fromSub.dashVersus) ({ participants, separator } = fromSub);
      sub = fromSub.participants.length && !fromSub.dashVersus ? fromSub.descriptors : subParts.flatMap(dashPieces);
    } else {
      sub = subParts.flatMap(dashPieces).filter((x) => fold(x) !== cleanFold && !sameMatch(x, participants));
    }
  }
  // The description's first sentence, only for a bare title (only a sport, a competition, a phase) and only "A x B".
  if (!participants.length && lead && descriptors.every((d) => { const f = fold(d); return GENERIC.test(f) || COMPETITION.test(f) || isPhase(f); })) {
    // Its pieces too ("Copa Libertadores da América ‖ Final ‖ Palmeiras x Estudiantes"): the match is one of them, the
    // others (a phase) join the sub-title's.
    const pieces = uniqueParts(lead.split(PARTS));
    const ok = (x: string | undefined) => !!x && plausibleSide(x) && x.trim().split(/\s+/).length <= 4 && /^[\p{Lu}\d]/u.test(x.trim());
    const at = pieces.findIndex((x) => { const m = VERSUS.exec(x); return !!m && ok(m[1]) && ok(m[2]); });
    if (at >= 0) {
      const m = VERSUS.exec(pieces[at]!)!;
      participants = [m[1]!.trim(), m[2]!.trim()];
      separator = /\s@\s/.test(pieces[at]!) ? '@' : 'vs';
      const seen = new Set([...parts, ...sub].map(fold));
      sub = [...sub, ...pieces.filter((x, i) => i !== at && !seen.has(fold(x)) && x.length <= 40)];
    }
  }
  const all = [...descriptors, ...sub];
  const folded = all.map(fold);
  const subFold = sub.map(fold).join(' ');
  if (HIGHLIGHTS.test(cleanFold) || HIGHLIGHTS.test(subFold)) replay = 'highlights';
  // A competition / phase is a name: never a piece that still holds a separator or a match ("NFL ‖ A x B" unsplit).
  const named = (i: number) => !NOT_A_NAME.test(all[i]!) && !VERSUS.test(all[i]!.trim());
  const compIndex = folded.findIndex((f, i) => named(i) && COMPETITION.test(f) && !GENERIC.test(f) && !HIGHLIGHTS.test(f) && !(isPhase(f) && !/\b(?:liga|league|cup|taca|copa|ufc|formula|f1|nba)\b/.test(f)));
  const phaseIndex = folded.findIndex((f, i) => i !== compIndex && named(i) && isPhase(f) && f.length <= 40);
  const nameIndex = folded.findIndex((f, i) => i !== compIndex && i !== phaseIndex && GP.test(f));
  const otherIndex = folded.findIndex((f, i) => i !== compIndex && i !== phaseIndex && !GENERIC.test(f) && !HIGHLIGHTS.test(f) && i < descriptors.length);
  const magazineText = [cleanFold, ...sub.filter((x) => x.length <= 40).map(fold)].join(' ');
  const session = SESSION.test(`${cleanFold} ${subFold}`);
  const motor = OTHER_MOTOR.test(cleanFold) || MOTOR.test(cleanFold);
  const tidy = (s: string | undefined) => (s && capitals ? tidyCase(s) : s);
  return {
    clean,
    participants: participants.map((p) => tidy(p)!),
    separator,
    dashVersus,
    competition: tidy(compIndex >= 0 ? all[compIndex] : undefined),
    phase: tidy(phaseIndex >= 0 ? all[phaseIndex] : undefined),
    name: tidy(participants.length ? undefined : nameIndex >= 0 ? all[nameIndex] : otherIndex >= 0 ? all[otherIndex] : undefined),
    live,
    replay,
    magazine: MAGAZINE.test(magazineText) || KNOWN_SHOWS.test(magazineText),
    eventKeyword: UFC_CARD.test(cleanFold) || GP.test(cleanFold) || ((F1.test(cleanFold) || motor) && session),
    stageKeyword: STAGE.test(cleanFold) || ETAPA.test(cleanFold) || STAGE.test(subFold) || ETAPA.test(subFold),
  };
}

// ---------------------------------------------------------------- classification

export interface Classified {
  kind: 'none' | 'programming' | 'event';
  sport?: Sport;
  discipline?: Discipline;
  international?: boolean;
  parsed?: ParsedTitle;
  /** Nothing said which sport it is: another channel's listing of the same match may tell (EventCollector). */
  guessedSport?: boolean;
}

const NONE: Classified = { kind: 'none' };
const PROGRAMMING: Classified = { kind: 'programming' };
/** Both sides "Initial. Surname" (tennis, boxing listings): athletes, not teams. */
const individuals = (p: readonly string[]) => p.length === 2 && p.every((x) => /^\p{Lu}\.\s?\p{L}/u.test(x.trim()));

/** `guessed`: nothing (listing, description, channel) said which sport it is. */
type SportOf = { sport: Sport; discipline: Discipline; guessed?: true };
/** The sport a text names outright (a sport word, a competition, a session), if any. */
function namedSport(text: string, channelText: string): SportOf | undefined {
  if (F1.test(text) && !OTHER_MOTOR.test(text)) return { sport: 'formula1', discipline: 'motorsport' };
  for (const [re, sport, discipline] of NAMED) if (re.test(text)) return { sport, discipline };
  if (GP.test(text) || SESSION.test(text)) {
    if (MOTOR.test(text) || MOTOR.test(channelText) || F1.test(channelText) || (GP.test(text) && SESSION.test(text))) return { sport: 'formula1', discipline: 'motorsport' };
  }
  if (FOOTBALL.test(text) || FOOTBALL_COMP.test(text)) return { sport: 'football', discipline: 'football' };
  return undefined;
}
const emojiSport = (raw: string): SportOf | undefined => {
  if (!/[\u2600-\u27bf\u{1f300}-\u{1faff}]/u.test(raw)) return undefined;
  const hit = EMOJI.find(([re]) => re.test(raw));
  return hit ? { sport: hit[1], discipline: hit[2] } : undefined;
};

/**
 * Sport (the hub's filters) and discipline (its label and photograph) from the listing (`text`: its folded title,
 * sub-title and category; `raw`: its title as written, for a sport emoji), then its description, then the channel.
 * Two teams and nothing else saying which sport is not taken for football (a volleyball "São José x Suzano" on a
 * multi-sport channel is not): only a channel that shows one sport names it; otherwise it is "other", guessed.
 */
export function detectSport(text: string, channelText: string, participants: readonly string[], description = '', raw = ''): SportOf {
  const named = namedSport(text, channelText) ?? emojiSport(raw) ?? (description ? namedSport(description, channelText) : undefined);
  if (named) return named;
  for (const [re, sport, discipline] of CHANNEL_SPORTS) if (re.test(channelText)) return { sport, discipline };
  // Football only from a channel's name ("Premiere", "Nosso Futebol", "M+ LaLiga") or a group that is only football.
  const [names = '', groups = ''] = channelText.split(' ¦ ');
  const footballChannel = FOOTBALL_CHANNEL.test(names) || FOOTBALL_COMP.test(names) || (FOOTBALL_CHANNEL.test(groups) && !MIXED_GROUP.test(groups));
  if (participants.length === 2 && !individuals(participants) && footballChannel) return { sport: 'football', discipline: 'football' };
  return { sport: 'other', discipline: 'other', guessed: true };
}

// ---------------------------------------------------------------- channels dedicated to one competition / sport

/**
 * The same competition under the names guides and channels give it: a channel named after one ("Brasileirão",
 * "Premier League") carries that competition's events only.
 */
const COMPETITION_FAMILIES: readonly [string, RegExp][] = [
  ['brasileirao', words(['brasileirao', 'campeonato brasileiro'])],
  ['copa-do-brasil', words(['copa do brasil'])],
  ['libertadores', words(['libertadores'])],
  ['sul-americana', words(['sul-?americana', 'sudamericana'])],
  ['premier-league', words(['premier league', 'campeonato ingles'])],
  ['laliga', words(['laliga', 'la liga', 'campeonato espanhol'])],
  ['champions', words(['champions league', 'liga dos campeoes', 'liga de campeones'])],
  ['europa-league', words(['europa league', 'liga europa'])],
  ['bundesliga', words(['bundesliga', 'campeonato alemao'])],
  ['ligue-1', words(['ligue 1', 'campeonato frances'])],
  ['liga-portugal', words(['liga portugal', 'primeira liga', 'i liga', 'campeonato portugues'])],
  ['paulistao', words(['paulistao', 'campeonato paulista'])],
  ['cariocao', words(['cariocao', 'campeonato carioca'])],
  ['copa-do-nordeste', words(['copa do nordeste', 'nordestao'])],
  ['mls', words(['mls', 'major league soccer'])],
  ['saudi', words(['saudi pro league', 'campeonato saudita'])],
];

/**
 * What a channel is dedicated to, by its name: one football competition ("Brasileirão", "Premier League TV"), one
 * sport ("Premiere", "Nosso Futebol", "NBA TV", "F1 TV", "Combate"…), or nothing (SporTV, ESPN, a club's channel —
 * BTV, Sporting TV — that shows several sports).
 */
export type Dedication = { kind: 'competition'; family: string; test: RegExp } | { kind: 'sport'; sport: Sport; discipline: Discipline };
export function channelDedication(c: Pick<Channel, 'name'>): Dedication | undefined {
  const name = fold(c.name);
  const comp = FOOTBALL_COMP.exec(name);
  if (comp) {
    const family = COMPETITION_FAMILIES.find(([, re]) => re.test(name));
    return family ? { kind: 'competition', family: family[0], test: family[1] } : { kind: 'competition', family: comp[0], test: words([comp[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]) };
  }
  for (const [re, sport, discipline] of CHANNEL_SPORTS) if (re.test(name)) return { kind: 'sport', sport, discipline };
  if (FOOTBALL_CHANNEL.test(name)) return { kind: 'sport', sport: 'football', discipline: 'football' };
  return undefined;
}

/**
 * Whether a channel dedicated to a competition / sport carries a classified listing of its guide. Providers lend such
 * channels another channel's guide (six "Brasileirão" channels on ESPN 4's): a volleyball game, a Premier League match
 * there is not theirs. `borrowed`: the guide is also another, general channel's — what it does not say surely (an
 * unknown sport or competition) is then not the dedicated channel's either.
 */
export function carries(d: Dedication | undefined, c: Pick<Classified, 'sport' | 'discipline' | 'guessedSport' | 'parsed'>, borrowed: boolean): boolean {
  if (!d) return true;
  // One sport: its discipline (a motorsport channel shows F1 and MotoGP, "Combate" MMA and boxing); an F1 channel, F1.
  if (d.kind === 'sport') return !c.guessedSport && c.discipline === d.discipline && (d.sport !== 'formula1' || c.sport === 'formula1');
  if (c.guessedSport || c.discipline !== 'football') return false;
  const competition = c.parsed?.competition;
  return competition ? d.test.test(fold(competition)) : !borrowed;
}

/** Whether an event's competition name already says its sport ("Superliga Feminina", "NBA", "ATP Finals", "UFC 300"). */
export function competitionNamesSport(e: Pick<SportsEvent, 'competition' | 'sport' | 'discipline'>): boolean {
  const named = e.competition ? namedSport(fold(e.competition), '') : undefined;
  return !!named && named.sport === e.sport && named.discipline === e.discipline;
}

/** A description whose first sentence is a match ("Flamengo x Palmeiras. Direto do…"): cheap test before parsing. */
const LEAD_VERSUS = /^[^.!?\n]{2,40}\s(?:x|vs\.?|v|×|@)\s/i;

/**
 * Whether a listing is a sports event, sports programming (a magazine, news, a studio show on a sports channel or
 * with a sports category) or neither. `sportsChannel`: the channel's name / group / category says sports;
 * `channelText`: its names and groups (channelHints: sport hints such as "F1", "NBA TV", "Premiere").
 */
export function classifyProgramme(p: Pick<Programme, 'title' | 'subtitle' | 'category'> & { description?: string }, sportsChannel: boolean, channelText = ''): Classified {
  const catSport = isSportsCategory(p.category);
  const context = catSport || sportsChannel;
  if (!context && !QUICK_EVENT.test(p.title)) return NONE;
  const head = context && p.description ? p.description.slice(0, 400).trimStart() : '';
  // A description that opens with the match — or whose first sentence has it as one of its "‖" pieces.
  const leadVersus = !!head && (LEAD_VERSUS.test(head) || (head.split(/[.!?\n]/)[0] ?? '').split(PARTS).some((x) => LEAD_VERSUS.test(`${x.trim()} `)));
  const lead = leadVersus ? descriptionLead(head) : '';
  if (!EVENTISH.test(p.title) && !(p.subtitle && EVENTISH.test(p.subtitle)) && !lead) return context ? PROGRAMMING : NONE;
  const catText = p.category ? fold(p.category) : '';
  const titleText = fold(p.title);
  const nonSportCategory = !catSport && !!catText && NON_SPORT_CATEGORY.test(catText);
  if (!context && nonSportCategory) return NONE;
  const parsed = parseEventTitle(p.title, p.subtitle, lead || undefined);
  const catMagazine = catSport && /\b(?:non-?event|talk|magazine|magazin|revista|noticias|news|informacao|documentar\w*)\b/.test(catText);
  const versus = parsed.participants.length === 2 && (!parsed.dashVersus || context);
  let event = false;
  if (!parsed.magazine && !catMagazine && !nonSportCategory) {
    if (versus && (context || !!parsed.competition)) event = true;
    else if (parsed.eventKeyword && context) event = true;
    else if (parsed.stageKeyword && !!parsed.competition && context) event = true;
  }
  if (!event) return context ? PROGRAMMING : NONE;
  if (!versus) parsed.participants = [];
  const text = `${titleText} ${fold(p.subtitle ?? '')} ${catText}`;
  // The description only ever names the sport (never makes a listing an event): its first lines, folded.
  const { sport, discipline, guessed } = detectSport(text, channelText, parsed.participants, p.description ? fold(p.description.slice(0, 280)) : '', p.title);
  const compText = fold(`${parsed.competition ?? ''} ${titleText}`);
  const international = INTERNATIONAL.test(compText) || nationalTeams(parsed.participants);
  return { kind: 'event', sport, discipline, international, parsed, ...(guessed ? { guessedSport: true } : {}) };
}

// ---------------------------------------------------------------- names, keys and follows

/** Lower case, no accents, no punctuation, single spaces. */
export const normWords = (s: string): string => fold(s).replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Matching key of a team or athlete (core sportsNames.ts): case, accents, punctuation and club-type words ignored,
 * short forms expanded and Brazilian state suffixes read the same ("FC Porto" = "Porto", "Atlético-MG" = "Atlético
 * Mineiro", "Man. City" = "Manchester City").
 */
export const teamKey = (name: string): string => teamNameKey(name);

/**
 * A competition as it is followed: no season / edition number ("UFC 300" → "UFC", "Liga Portugal 2025/26" → "Liga
 * Portugal"); a single digit is part of the name ("Fórmula 1", "Ligue 1").
 */
export function competitionBase(name: string): string {
  const base = name.replace(/\s+(?:\d{2,4}(?:[/-]\d{2,4})?)\s*$/, '').replace(/\s+(?:season|temporada|epoca)\s*$/i, '').trim();
  return base || name.trim();
}
export const competitionKey = (name: string): string => normWords(competitionBase(name));

export type FollowKind = 'team' | 'competition' | 'athlete';
export interface FollowTarget { kind: FollowKind; name: string; key: string }

export const followKeyOf = (kind: FollowKind, name: string): string => (kind === 'competition' ? competitionKey(name) : teamKey(name));

/** Whether a followed competition key covers an event's competition key: the same words, or its first words ("Liga Portugal" ⊂ "Liga Portugal Betclic"). */
export function competitionCovers(followed: string, key: string): boolean {
  if (!followed || !key) return false;
  return key === followed || key.startsWith(`${followed} `);
}

// ---------------------------------------------------------------- events

/** An event's crests as URLs: its two sides (in its order) and its competition. */
export interface EventCrests { sides?: [string | undefined, string | undefined]; comp?: string }

export interface Airing {
  channelKey: string;
  programme: Programme;
  /**
   * Added from a TV listing (core listings.ts: Trivela, Onde Dá?), not from this channel's guide: `programme` is then the
   * listing's game on that channel (its kick-off, 115 minutes), for "Onde ver", reminders and the archive.
   */
  listing?: ListingSource;
}

export interface SportsEvent {
  /** Stable while the guide lists it (hash of the event's key and its first start). */
  id: string;
  /** Dedupe key (sport + normalised sides, or the event's normalised name). */
  key: string;
  sport: Sport;
  discipline: Discipline;
  international: boolean;
  /** What the hub shows as its title ("A vs B", "Grande Prémio Mock"). */
  title: string;
  participants: string[];
  separator: 'vs' | '@';
  competition?: string;
  phase?: string;
  start: number;
  stop: number;
  /** The guide's own title (of the first airing), shown in small print when the hub's title differs. */
  rawTitle: string;
  description?: string;
  category?: string;
  icon?: string;
  /** The guide says it is live (`<live/>`, "(Direto)"). */
  liveFlag: boolean;
  /** A replay, highlights or a delayed broadcast: never featured as live. */
  replay?: ReplayKind;
  /** The replay was inferred (a later broadcast of the same sides), not marked by the guide: maybe another game of a series. */
  replayInferred?: boolean;
  /** Nothing in the guide said which sport ("other" until another airing or the teams tell). */
  guessedSport?: boolean;
  /** The country of its competition (ISO code), when the competition's — or a channel's — name says it ("Brasileirão" → BR): picks a club among namesakes. */
  country?: string;
  /** Its crests, resolved while the hub's data is built (bundled set, else Wikidata answers already known). */
  crests?: EventCrests;
  /** Every channel that carries it (first airing first). */
  airings: Airing[];
  /** The official fixture it is (football-data.org, data/footballData.ts), when matched surely: kick-off, state, score. */
  official?: OfficialMatch;
  /**
   * Built from the TV listings alone (no guide of the list has the game, but it is on one of the viewer's channels): it
   * starts at the listing's kick-off and lasts 115 minutes; it is live only by its official state (football-data), else
   * "on air" during that time.
   */
  source?: 'listing';
  /** What the TV listings add: which listings said so, and where else it is shown that the viewer's list has no channel for. */
  listing?: { sources: ListingSource[]; also: string[] };
}

/** What the official fixture of a matched football event says (sides in the EVENT's order, whatever the API's). */
export interface OfficialMatch {
  id: number;
  kickoff: number;
  state: FdState;
  score?: [number, number];
  penalties?: [number, number];
  /** The competition's code ("PPL") and the API's name ("Primeira Liga"). */
  code: string;
  competition: string;
  emblem?: string;
  matchday?: number;
  stage?: string;
  group?: string;
  /** The two teams as the API knows them (ids for the standings, crests), in the event's order. */
  teams: [{ id: number; name: string; crest?: string }, { id: number; name: string; crest?: string }];
  /** When the fixtures were fetched: a live state older than OFFICIAL_STALE is not trusted. */
  at: number;
}

/** A short stable hash (FNV-1a, base 36): event ids. */
export function hash36(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const sportTag = (sport: Sport, discipline: Discipline) => (sport === 'other' ? `other/${discipline}` : sport);

/** Dedupe key of a classified listing. */
export function eventKey(c: Classified, title: string): string {
  const p = c.parsed;
  const tag = sportTag(c.sport ?? 'other', c.discipline ?? 'other');
  if (p && p.participants.length === 2) return `${tag}|${p.participants.map(teamKey).sort().join('|')}`;
  const name = p?.name ?? p?.clean ?? title;
  return `${tag}|${normWords(`${name} ${p?.phase ?? ''}`)}`;
}

/** The hub's title for a classified listing. */
export function displayTitle(p: ParsedTitle): string {
  if (p.participants.length === 2) return `${p.participants[0]} ${p.separator === '@' ? '@' : 'vs'} ${p.participants[1]}`;
  const name = p.name ?? p.competition ?? p.clean;
  return p.phase && !fold(name).includes(fold(p.phase)) ? `${name} — ${p.phase}` : name;
}

const replayOf = (p: Programme, parsed: ParsedTitle | undefined): ReplayKind | undefined =>
  parsed?.replay ?? (p.rerun && !p.live ? 'replay' : undefined);

/** Words after a shorter name that make another team (B side, youth, women's), not a longer spelling of the same one. */
const TEAM_VARIANT = /^(?:b|c|ii|iii|sub|u|f|w|fem|feminino|feminina|femenino|femenina|women|womens|reservas|reserves|juniores|juvenil|youth|academy|\d{1,2})$/;
/** 2: the same key; 1: one is a longer spelling of the other ("vasco" / "vasco da gama", "atletico" / "atletico mg"); 0: different. */
function sideMatch(a: string, b: string): 0 | 1 | 2 {
  if (a === b) return 2;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (!s || !l.startsWith(`${s} `)) return 0;
  return l.slice(s.length + 1).split(' ').some((w) => TEAM_VARIANT.test(w)) ? 0 : 1;
}
/** Two pairs of side keys are the same match (either order): one side the same, the other the same or a longer spelling. */
export function sidesMatch(a: readonly string[], b: readonly string[]): boolean {
  const ok = (x: number, y: number) => x > 0 && y > 0 && (x === 2 || y === 2);
  return ok(sideMatch(a[0]!, b[0]!), sideMatch(a[1]!, b[1]!)) || ok(sideMatch(a[0]!, b[1]!), sideMatch(a[1]!, b[0]!));
}

/**
 * Collects classified listings into events. The same event on several channels (the same sides — spelled the same or
 * one a longer spelling of the other — or the same name, starts within ±15 min) becomes ONE event with every channel; a
 * channel that does not say which sport joins the same match from a channel that does (and gives it its sport). A
 * later broadcast of an event already seen (starting after the first one ended, within 36 h) is a replay even when the
 * guide does not say so, and takes that event's sport when its own channel named none.
 */
/** What the collector may know of the teams and the channels (the hub's data layer gives it; tests may leave it out). */
export interface CollectorOptions {
  /** A team's identity in a sport when it is known surely (a bundled crest's team), so "Minas" and "KTO Minas" are one side. */
  sideId?: (name: string, discipline: Discipline) => string | undefined;
  /** A channel's quality-version group: versions of one channel (SD / HD / FHD / ²…) share it. */
  channelGroup?: (key: string) => string;
  /** The version a viewer gets by default among some versions of one channel (FHD², FHD, HD², HD…). */
  defaultVersion?: (keys: readonly string[]) => string | undefined;
}

export class EventCollector {
  constructor(private readonly opts: CollectorOptions = {}) {}
  private readonly events: SportsEvent[] = [];
  /** Events by 15-minute slot of their start (dedupe looks at the neighbouring slots only). */
  private readonly slots = new Map<number, SportsEvent[]>();
  /** Events by the first word of each side's key (the same match spelled differently, at any time). */
  private readonly bySide = new Map<string, SportsEvent[]>();
  private readonly sides = new WeakMap<SportsEvent, string[]>();

  private slot(t: number): number { return Math.floor(t / DEDUPE_WINDOW); }
  private file(e: SportsEvent): void {
    const s = this.slot(e.start);
    const l = this.slots.get(s);
    if (!l) this.slots.set(s, [e]); else if (!l.includes(e)) l.push(e);
  }
  private nearby(t: number): Set<SportsEvent> {
    const s = this.slot(t);
    return new Set([s - 1, s, s + 1].flatMap((x) => this.slots.get(x) ?? []));
  }
  /** The key of an event of the same match and sport already seen at another time (replays, other spellings). */
  private sameMatchKey(tag: string, sideKeys: readonly string[]): string | undefined {
    for (const w of new Set(sideKeys.map((k) => k.split(' ')[0]!))) {
      for (const x of this.bySide.get(w) ?? []) {
        if (sportTag(x.sport, x.discipline) === tag && sidesMatch(this.sides.get(x)!, sideKeys)) return x.key;
      }
    }
    return undefined;
  }
  private keyFor(c: Classified, title: string, sport: Sport, discipline: Discipline, sideKeys: readonly string[] | undefined): string {
    const own = eventKey({ ...c, sport, discipline }, title);
    return sideKeys ? this.sameMatchKey(sportTag(sport, discipline), sideKeys) ?? own : own;
  }

  add(channelKeys: readonly string[], p: Programme, c: Classified): void {
    if (c.kind !== 'event' || !c.parsed || !channelKeys.length) return;
    const sport = c.sport ?? 'other', discipline = c.discipline ?? 'other';
    const guessed = !!c.guessedSport;
    const sideKeys = c.parsed.participants.length === 2 ? c.parsed.participants.map(teamKey) : undefined;
    const ownKey = eventKey(c, p.title);
    let e: SportsEvent | undefined;
    let best = 0;
    for (const x of this.nearby(p.start)) {
      if (Math.abs(x.start - p.start) > DEDUPE_WINDOW) continue;
      let score = 0;
      if (sideKeys) {
        const xs = this.sides.get(x);
        if (!xs || !sidesMatch(xs, sideKeys)) continue;
        // The same sport first; else one of the two does not know its sport (it joins the other).
        score = x.sport === sport && x.discipline === discipline ? (x.key === ownKey ? 3 : 2) : guessed !== !!x.guessedSport ? 1 : 0;
      } else if (!this.sides.has(x) && x.key === ownKey) score = 3;
      if (score > best) { best = score; e = x; }
    }
    const replay = replayOf(p, c.parsed);
    if (!e) {
      e = {
        id: '', key: this.keyFor(c, p.title, sport, discipline, sideKeys), sport, discipline, international: !!c.international,
        title: displayTitle(c.parsed), participants: [...c.parsed.participants], separator: c.parsed.separator,
        competition: c.parsed.competition, phase: c.parsed.phase, start: p.start, stop: p.stop, rawTitle: p.title,
        description: p.description, category: p.category, icon: p.icon, liveFlag: !!(c.parsed.live || p.live), replay, airings: [],
        ...(guessed ? { guessedSport: true } : {}),
      };
      this.events.push(e);
      this.file(e);
      if (sideKeys) {
        this.sides.set(e, sideKeys);
        for (const w of new Set(sideKeys.map((k) => k.split(' ')[0]!))) { const l = this.bySide.get(w); if (l) l.push(e); else this.bySide.set(w, [e]); }
      }
    } else {
      if (e.guessedSport && !guessed) {
        // This channel says which sport the match is: the event takes it.
        e.sport = sport; e.discipline = discipline;
        delete e.guessedSport;
        e.key = this.keyFor(c, p.title, sport, discipline, this.sides.get(e));
      }
      e.start = Math.min(e.start, p.start);
      e.stop = Math.max(e.stop, p.stop);
      this.file(e);
      e.competition ??= c.parsed.competition;
      e.phase ??= c.parsed.phase;
      e.icon ??= p.icon;
      e.international ||= !!c.international;
      if (p.description && (!e.description || p.description.length > e.description.length)) e.description = p.description;
      if (c.parsed.live || p.live) e.liveFlag = true;
      // A replay only when every airing is one (one channel live, another marking "(R)" at the same time: live).
      if (!replay) e.replay = undefined;
    }
    for (const k of channelKeys) if (!e.airings.some((a) => a.channelKey === k)) e.airings.push({ channelKey: k, programme: p });
  }

  /** Whether two names are the same team: the same key, a longer spelling, a sponsor in front ("KTO Minas"), the same crest. */
  private sameTeam(x: string, y: string, discipline: Discipline): boolean {
    const kx = teamKey(x), ky = teamKey(y);
    if (sideMatch(kx, ky) > 0) return true;
    const [sh, lo] = kx.length < ky.length ? [kx, ky] : [ky, kx];
    if (sh && lo.endsWith(` ${sh}`) && !lo.slice(0, lo.length - sh.length - 1).split(' ').some((w) => TEAM_VARIANT.test(w))) return true;
    const id = discipline !== 'other' ? this.opts.sideId : undefined;
    const ix = id?.(x, discipline);
    return !!ix && ix === id!(y, discipline);
  }

  /**
   * One event per match on air at one time: two events of the same match (a channel spelled the teams differently —
   * "Minas" / "KTO Minas", "NBB: Minas x Botafogo" / "Minas x Botafogo"; one did not know the sport) starting within the
   * dedupe window become one, with every channel. The one gone gives its key to the one kept (its other airings follow).
   */
  private mergeSame(): void {
    const list = [...this.events].sort((a, b) => a.start - b.start);
    const gone = new Set<SportsEvent>();
    const remap = new Map<string, string>();
    for (let i = 0; i < list.length; i++) {
      let a = list[i]!;
      if (gone.has(a) || a.participants.length !== 2) continue;
      for (let j = i + 1; j < list.length && list[j]!.start - a.start <= DEDUPE_WINDOW; j++) {
        const b = list[j]!;
        if (gone.has(b) || b.participants.length !== 2) continue;
        const sameSport = a.sport === b.sport && a.discipline === b.discipline;
        if (!sameSport && !a.guessedSport && !b.guessedSport) continue;
        const d = a.guessedSport ? b.discipline : a.discipline;
        const [a0, a1] = a.participants as [string, string], [b0, b1] = b.participants as [string, string];
        const same = (this.sameTeam(a0, b0, d) && this.sameTeam(a1, b1, d)) || (this.sameTeam(a0, b1, d) && this.sameTeam(a1, b0, d));
        if (!same) continue;
        const [keep, drop] = a.guessedSport && !b.guessedSport ? [b, a] : [a, b];
        for (const air of drop.airings) {
          if (!keep.airings.some((x) => x.channelKey === air.channelKey && x.programme.start === air.programme.start)) keep.airings.push(air);
        }
        keep.start = Math.min(keep.start, drop.start);
        keep.stop = Math.max(keep.stop, drop.stop);
        keep.competition ??= drop.competition;
        keep.phase ??= drop.phase;
        keep.icon ??= drop.icon;
        keep.international ||= drop.international;
        keep.liveFlag ||= drop.liveFlag;
        if (!drop.replay) keep.replay = undefined;
        if (drop.description && (!keep.description || drop.description.length > keep.description.length)) keep.description = drop.description;
        gone.add(drop);
        remap.set(drop.key, keep.key);
        if (drop === a) a = keep;
      }
    }
    if (!gone.size) return;
    this.events.splice(0, this.events.length, ...this.events.filter((e) => !gone.has(e)));
    for (const e of this.events) {
      let k = e.key;
      for (let n = 0; remap.has(k) && n < 8; n++) k = remap.get(k)!;
      e.key = k;
    }
  }

  /**
   * Versions of one channel whose guides keep different clocks (two guide sources, a whole-hour shift): the same event
   * on them 1–3 hours apart, with the same length, is ONE airing — at the time most of that channel's versions give
   * (a tie: its default version's). Other channels' airings at other times stay (a real repeat).
   */
  private foldClockOffsets(): void {
    const groupOf = this.opts.channelGroup;
    if (!groupOf) return;
    const byKey = new Map<string, SportsEvent[]>();
    for (const e of this.events) { const l = byKey.get(e.key); if (l) l.push(e); else byKey.set(e.key, [e]); }
    const gone = new Set<SportsEvent>();
    const groupsOf = (e: SportsEvent) => {
      const m = new Map<string, string[]>();
      for (const a of e.airings) { const g = groupOf(a.channelKey); const l = m.get(g); if (l) { if (!l.includes(a.channelKey)) l.push(a.channelKey); } else m.set(g, [a.channelKey]); }
      return m;
    };
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      list.sort((x, y) => x.start - y.start);
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i]!, b = list[j]!;
          if (gone.has(a) || gone.has(b)) continue;
          const d = b.start - a.start;
          const h = Math.round(d / HOUR);
          if (h < 1 || h > 3 || Math.abs(d - h * HOUR) > 2 * MINUTE || Math.abs((b.stop - b.start) - (a.stop - a.start)) > 2 * MINUTE) continue;
          const ga = groupsOf(a), gb = groupsOf(b);
          for (const [g, ka] of ga) {
            const kb = gb.get(g);
            // Not when one version has both (its own guide shows it twice: a real repeat).
            if (!kb || kb.some((k) => ka.includes(k))) continue;
            const def = this.opts.defaultVersion?.([...ka, ...kb]);
            const toA = ka.length > kb.length || (ka.length === kb.length && !!def && ka.includes(def));
            const [into, from, shift, moving] = toA ? [a, b, -d, new Set(kb)] : [b, a, d, new Set(ka)];
            for (const air of from.airings) {
              if (!moving.has(air.channelKey) || into.airings.some((x) => x.channelKey === air.channelKey)) continue;
              into.airings.push({ channelKey: air.channelKey, programme: { ...air.programme, start: air.programme.start + shift, stop: air.programme.stop + shift } });
            }
            from.airings = from.airings.filter((x) => !moving.has(x.channelKey));
          }
          for (const e of [a, b]) {
            if (!e.airings.length) { gone.add(e); continue; }
            e.start = Math.min(...e.airings.map((x) => x.programme.start));
            e.stop = Math.max(...e.airings.map((x) => x.programme.stop));
          }
        }
      }
    }
    if (gone.size) this.events.splice(0, this.events.length, ...this.events.filter((e) => !gone.has(e)));
  }

  /** The events, sorted by start, with their ids and inferred replays. */
  finish(): SportsEvent[] {
    // Another airing of the same match (its replay, its archive, its highlights) whose channel named the sport gives
    // it to an airing whose channel did not: within 12 hours, or 36 hours when this one is a replay. Two different
    // sports among them: nothing is taken.
    for (const g of this.events) {
      const gs = this.sides.get(g);
      if (!g.guessedSport || !gs) continue;
      const found = new Map<string, SportsEvent>();
      for (const w of new Set(gs.map((k) => k.split(' ')[0]!))) {
        for (const x of this.bySide.get(w) ?? []) {
          if (x.guessedSport || !sidesMatch(this.sides.get(x)!, gs) || Math.abs(x.start - g.start) > (g.replay ? 36 : 12) * HOUR) continue;
          found.set(sportTag(x.sport, x.discipline), x);
        }
      }
      if (found.size !== 1) continue;
      const [k] = found.values();
      g.sport = k!.sport; g.discipline = k!.discipline; g.key = k!.key;
      delete g.guessedSport;
    }
    this.mergeSame();
    this.foldClockOffsets();
    const groups = new Map<string, SportsEvent[]>();
    for (const e of this.events) { const l = groups.get(e.key); if (l) l.push(e); else groups.set(e.key, [e]); }
    const out: SportsEvent[] = [];
    const ids = new Set<string>();
    for (const list of groups.values()) {
      list.sort((a, b) => a.start - b.start);
      const first = list[0]!;
      list.forEach((e, i) => {
        if (i > 0 && !e.replay && !e.liveFlag && e.start >= first.stop && e.start - first.stop <= 36 * HOUR) { e.replay = 'replay'; e.replayInferred = true; }
        e.airings.sort((a, b) => a.programme.start - b.programme.start);
        // The id comes from the sides (or the name) and the start, not the sport: a match read as "other" in the first
        // pass keeps its page when a later pass or its teams give it a sport. The same sides at the same minute in two
        // sports (rare) keep apart by their sport.
        const sides = this.sides.get(e);
        const minute = Math.round(e.start / MINUTE).toString(36);
        let id = `e${hash36(sides ? [...sides].sort().join('|') : e.key)}${minute}`;
        if (ids.has(id)) id = `e${hash36(e.key)}${minute}`;
        ids.add(id);
        e.id = id;
        out.push(e);
      });
    }
    return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
  }
}

// ---------------------------------------------------------------- the country of a competition

/** Domestic football competitions whose name says their country (international ones and a bare "Série A" do not). */
const COMPETITION_COUNTRIES: readonly [RegExp, string][] = [
  [words(['brasileirao', 'campeonato brasileiro', 'copa do brasil', 'copa do nordeste', 'nordestao', 'copa verde', 'copinha', 'copa sao paulo', 'paulistao',
    'cariocao', 'gauchao', 'baianao', 'goianao', `campeonato (?:${BR_STATES})`, 'supercopa do brasil']), 'BR'],
  [words(['liga portugal', 'primeira liga', 'i liga', 'ii liga', 'liga revelacao', 'liga bpi', 'taca de portugal', 'taca da liga', 'allianz cup',
    'supertaca candido de oliveira', 'campeonato de portugal', 'campeonato portugues']), 'PT'],
  [words(['laliga', 'la liga', 'copa del rey', 'supercopa de espana', 'campeonato espanhol']), 'ES'],
  [words(['premier league', 'fa cup', 'efl', 'carabao', 'campeonato ingles', 'scottish premiership', 'spfl']), 'GB'],
  [words(['campeonato italiano', 'coppa italia']), 'IT'],
  [words(['bundesliga', 'dfb-?pokal', 'campeonato alemao']), 'DE'],
  [words(['ligue [12]', 'coupe de france', 'campeonato frances']), 'FR'],
  [words(['eredivisie', 'campeonato holandes']), 'NL'],
  [words(['mls', 'major league soccer']), 'US'],
  [words(['liga mx', 'campeonato mexicano']), 'MX'],
  [words(['saudi pro league', 'campeonato saudita']), 'SA'],
  [words(['campeonato argentino', 'liga profesional']), 'AR'],
];
/** Whether a competition's name says it is international (UEFA, CONMEBOL, World Cup, Champions League, a friendly…). */
export const isInternationalCompetition = (name: string | undefined): boolean => !!name && INTERNATIONAL.test(fold(name));

/** The country a competition's name says ("Brasileirão Série A" → BR, "Taça de Portugal" → PT), if any. */
export function competitionCountry(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const f = fold(name);
  const hits = new Set(COMPETITION_COUNTRIES.filter(([re]) => re.test(f)).map(([, c]) => c));
  return hits.size === 1 ? [...hits][0] : undefined;
}

// ---------------------------------------------------------------- sports of teams (Wikidata, data/teamSports.ts)

/** The hub's sport and discipline of a team sport named by Wikidata. */
const OF_CREST: Readonly<Record<CrestSport, { sport: Sport; discipline: Discipline }>> = {
  football: { sport: 'football', discipline: 'football' }, futsal: { sport: 'other', discipline: 'futsal' },
  basketball: { sport: 'basketball', discipline: 'basketball' }, volleyball: { sport: 'volleyball', discipline: 'volleyball' },
  handball: { sport: 'other', discipline: 'handball' }, icehockey: { sport: 'other', discipline: 'icehockey' },
  rollerhockey: { sport: 'other', discipline: 'rollerhockey' }, americanfootball: { sport: 'other', discipline: 'americanfootball' },
  baseball: { sport: 'other', discipline: 'baseball' }, rugby: { sport: 'other', discipline: 'rugby' },
};
/** The team sport whose crests an event's badges show (none for athletes, national teams use flags). */
export function crestSportOf(e: Pick<SportsEvent, 'sport' | 'discipline' | 'participants'>): CrestSport | undefined {
  if (isAthleteEvent(e)) return undefined;
  return (Object.keys(OF_CREST) as CrestSport[]).find((s) => OF_CREST[s].discipline === e.discipline);
}

/**
 * The team names worth asking Wikidata about: the two sides of events whose sport nobody named, on air or coming up in
 * the next two days (not national teams, not athletes), most imminent first, at most `limit` names.
 */
export function teamSportCandidates(events: readonly SportsEvent[], now: number, limit = 40): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pool = events.filter((e) => e.guessedSport && e.participants.length === 2 && e.stop > now - HOUR && e.start - now <= 2 * DAY
    && !individuals(e.participants) && !nationalTeams(e.participants)).sort((a, b) => a.start - b.start);
  for (const e of pool) {
    for (const p of e.participants) {
      const k = teamKey(p);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(p);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/**
 * Gives events whose sport nobody named the sport their two teams play, when Wikidata names the same single team
 * sport for both (`sportOf`: by team name; see core pickTeamSport for how strict that is). Returns the same array when
 * nothing changed, else a new one (changed events are new objects; ids and keys stay).
 */
export function applyTeamSports(events: readonly SportsEvent[], sportOf: (team: string) => CrestSport | undefined): readonly SportsEvent[] {
  let changed = false;
  const out = events.map((e) => {
    if (!e.guessedSport || e.participants.length !== 2 || nationalTeams(e.participants)) return e;
    const a = sportOf(e.participants[0]!), b = sportOf(e.participants[1]!);
    if (!a || a !== b) return e;
    changed = true;
    const { guessedSport: _g, ...rest } = e;
    return { ...rest, ...OF_CREST[a] };
  });
  return changed ? out : events;
}

type Occurrence = Pick<SportsEvent, 'key' | 'start' | 'stop' | 'replay' | 'replayInferred'>;
/**
 * The occurrences of one event (the collector gives them one key): broadcasts on at the same time (another channel a
 * little later), and the replays, highlights, delayed broadcasts the guide marks as such within 48 hours. Another
 * broadcast of the same sides that nothing marks (the next game of a series: MLB, NHL, NBA playoffs) is its own event.
 * Each event maps to its occurrences (itself included), by start.
 */
export function eventOccurrences<T extends Occurrence>(events: readonly T[]): Map<T, T[]> {
  const byKey = new Map<string, T[]>();
  for (const e of events) { const l = byKey.get(e.key); if (l) l.push(e); else byKey.set(e.key, [e]); }
  const out = new Map<T, T[]>();
  for (const list of byKey.values()) {
    let cur: T[] = [], first = 0, end = 0;
    for (const e of [...list].sort((a, b) => a.start - b.start)) {
      const joins = cur.length > 0 && (e.start < end || (!!e.replay && !e.replayInferred && e.start - first <= 48 * HOUR));
      if (!joins) { cur = []; first = e.start; end = e.stop; }
      cur.push(e);
      end = Math.max(end, e.stop);
      out.set(e, cur);
    }
  }
  return out;
}

/**
 * One card per event: its occurrences (eventOccurrences) are shown once, by the one that matters now — on now, else the
 * next, else the latest. The others are the event page's "other airings". Order kept.
 */
export function oneCardPerEvent<T extends Occurrence>(events: readonly T[], now: number): T[] {
  const rank = (e: T) => (e.start <= now && e.stop > now ? 0 : e.start > now ? 1 : 2);
  const better = (a: T, b: T) => (rank(a) !== rank(b) ? rank(a) < rank(b) : rank(a) === 2 ? a.start > b.start : a.start < b.start);
  const occ = eventOccurrences(events);
  const best = new Map<T[], T>();
  for (const e of events) { const g = occ.get(e)!; const b = best.get(g); if (!b || better(e, b)) best.set(g, e); }
  return events.filter((e) => best.get(occ.get(e)!) === e);
}

/** Live, still to come or over at `now` (from the times only). */
export function eventStatus(e: Pick<SportsEvent, 'start' | 'stop'>, now: number): EventStatus {
  if (e.stop <= now) return 'finished';
  return e.start <= now ? 'live' : 'upcoming';
}

/** A live / half-time state fetched longer ago than this is not shown (the fixtures could not be refreshed). */
export const OFFICIAL_STALE = 20 * MINUTE;
/** The official state that can be trusted now: live / half-time only while fresh, the others always. */
export function officialState(e: Pick<SportsEvent, 'official'>, now: number): FdState | undefined {
  const o = e.official;
  if (!o) return undefined;
  return (o.state === 'live' || o.state === 'halftime') && now - o.at > OFFICIAL_STALE ? undefined : o.state;
}
export type OfficialChip = Exclude<FdState, 'scheduled'>;
/**
 * The official state a matched event's chip shows (Direto / Intervalo / Terminado / Adiado / Cancelado / Suspenso), or
 * none: not matched, a replay, not started, stale — or over while this airing has not started yet (a later broadcast:
 * its result is not given away).
 */
export function officialChip(e: Pick<SportsEvent, 'official' | 'replay' | 'start' | 'stop'>, now: number): OfficialChip | undefined {
  if (e.replay) return undefined;
  const o = officialState(e, now);
  if (!o || o === 'scheduled') return undefined;
  if (o === 'finished' && eventStatus(e, now) === 'upcoming') return undefined;
  return o;
}
/** "2–1" in the event's order of sides, when its chip may show a result (live, half-time, over, suspended). */
export function officialScore(e: Pick<SportsEvent, 'official' | 'replay' | 'start' | 'stop'>, now: number): string | undefined {
  const chip = officialChip(e, now);
  const s = e.official?.score;
  if (!s || !chip || chip === 'postponed' || chip === 'cancelled') return undefined;
  return formatFdScore({ home: s[0], away: s[1] });
}

/**
 * What the hub may claim about an event's state. "live" only when the guide marks the airing live (XMLTV `<live/>`,
 * "AO VIVO", "(Direto)", "EN VIVO", "LIVE", "🔴") and it is not a replay: an old match replayed now is not live just
 * because it is on now. On now without such a mark: "onair". A replay (marked, `<previously-shown>` or inferred) is
 * "replay" until it ends.
 */
export type ShownStatus = 'live' | 'onair' | 'replay' | 'upcoming' | 'finished';
export function shownStatus(e: Pick<SportsEvent, 'start' | 'stop' | 'liveFlag' | 'replay' | 'official'>, now: number): ShownStatus {
  const s = eventStatus(e, now);
  // A matched football game follows its official state: live only while it is being played, over once it is over, never
  // "live" before its kick-off (a build-up on air) or when it is postponed / cancelled / suspended.
  const chip = officialChip(e, now);
  if (chip === 'live' || chip === 'halftime') return 'live';
  if (chip === 'finished') return 'finished';
  if (chip) return s === 'live' ? 'onair' : s;
  if (e.official && !e.replay && s === 'live' && e.official.state === 'scheduled' && now < e.official.kickoff) return 'onair';
  if (s === 'finished') return 'finished';
  if (e.replay) return 'replay';
  if (s === 'live') return e.liveFlag ? 'live' : 'onair';
  return 'upcoming';
}
/** On now and marked live by the guide (the red live badge and progress). */
export const isMarkedLive = (e: Pick<SportsEvent, 'start' | 'stop' | 'liveFlag' | 'replay' | 'official'>, now: number): boolean => shownStatus(e, now) === 'live';

/** 0..1 through an event on air. */
export function eventProgress(e: Pick<SportsEvent, 'start' | 'stop'>, now: number): number {
  const len = e.stop - e.start;
  return len > 0 ? Math.min(1, Math.max(0, (now - e.start) / len)) : 0;
}

/** Sports of athletes rather than teams (fights, tennis, golf, races, beach volleyball pairs). */
const ATHLETE_DISCIPLINES: ReadonlySet<Discipline> = new Set(['combat', 'tennis', 'beachvolleyball', 'golf', 'cycling', 'athletics', 'swimming', 'motorsport']);
/** The sides of an event are athletes, not teams. */
export function isAthleteEvent(e: Pick<SportsEvent, 'sport' | 'discipline' | 'participants'>): boolean {
  return e.sport === 'ufc' || ATHLETE_DISCIPLINES.has(e.discipline) || individuals(e.participants);
}

/** What can be followed in an event: its competition and each side (teams, or athletes for fights and individual sports). */
export function followTargets(e: Pick<SportsEvent, 'competition' | 'participants' | 'sport' | 'discipline'>): FollowTarget[] {
  const out: FollowTarget[] = [];
  if (e.competition) out.push({ kind: 'competition', name: competitionBase(e.competition), key: competitionKey(e.competition) });
  const athletes = isAthleteEvent(e);
  for (const p of e.participants) out.push({ kind: athletes ? 'athlete' : 'team', name: p.trim(), key: teamKey(p) });
  return out.filter((t, i) => t.key && out.findIndex((x) => x.kind === t.kind && x.key === t.key) === i);
}

export interface FollowIndex { teams: ReadonlySet<string>; competitions: readonly string[] }

/** Whether an event involves something followed (a team / athlete by key, a competition by its words). */
export function isFollowedEvent(e: Pick<SportsEvent, 'competition' | 'participants'>, f: FollowIndex): boolean {
  if (e.participants.some((p) => f.teams.has(teamKey(p)))) return true;
  if (e.competition && f.competitions.length) {
    const key = competitionKey(e.competition);
    return f.competitions.some((c) => competitionCovers(c, key));
  }
  return false;
}

// ---------------------------------------------------------------- selections (rails, hero, calendar)

const OWN_SECTION: ReadonlySet<Discipline> = new Set<Discipline>(['americanfootball', 'icehockey', 'baseball', 'rollerhockey', 'handball', 'futsal',
  'motorsport', 'combat', 'rugby', 'golf', 'cycling', 'athletics', 'swimming']);
/** An event's section: its sport, or — for "other" — the sport it is surely of when that one has a section. */
export function sectionOf(e: Pick<SportsEvent, 'sport' | 'discipline'>): Section {
  return e.sport === 'other' && OWN_SECTION.has(e.discipline) ? e.discipline as Section : e.sport;
}
/** The first sections, in this order (the owner's market): then the US leagues; the rest follow by how many events they have. */
const SECTION_HEAD: readonly Section[] = ['football', 'basketball', 'volleyball', 'tennis', 'formula1', 'ufc', 'americanfootball', 'icehockey', 'baseball'];
const SECTION_REST: readonly Section[] = ['handball', 'futsal', 'motorsport', 'combat', 'rugby', 'rollerhockey', 'golf', 'cycling', 'athletics', 'swimming'];
/** Every section, in its fixed order ("other" last). */
export const SECTIONS: readonly Section[] = [...SECTION_HEAD, ...SECTION_REST, 'other'];
/**
 * The sections the events have, in the hub's order: football, basketball, volleyball, tennis, F1, MMA, then American
 * football, hockey and baseball, then the others by how many events they have (ties in the fixed order), "other" last.
 */
export function sectionOrder(events: readonly Pick<SportsEvent, 'sport' | 'discipline'>[]): Section[] {
  const count = new Map<Section, number>();
  for (const e of events) { const s = sectionOf(e); count.set(s, (count.get(s) ?? 0) + 1); }
  const rest = SECTION_REST.filter((s) => count.has(s)).sort((a, b) => count.get(b)! - count.get(a)! || SECTION_REST.indexOf(a) - SECTION_REST.indexOf(b));
  return [...SECTION_HEAD.filter((s) => count.has(s)), ...rest, ...(count.has('other') ? ['other' as const] : [])];
}
/** A league that most of a section's events share, to name beside it ("Futebol americano · NFL"): an acronym, 60% at least. */
export function dominantLeague(events: readonly Pick<SportsEvent, 'competition'>[]): string | undefined {
  const count = new Map<string, number>();
  for (const e of events) if (e.competition && /^[A-Z][A-Z0-9]{1,4}$/.test(e.competition)) count.set(e.competition, (count.get(e.competition) ?? 0) + 1);
  const [best] = [...count].sort((a, b) => b[1] - a[1]);
  return best && events.length >= 2 && best[1] / events.length >= 0.6 ? best[0] : undefined;
}

export function matchesFilter(e: Pick<SportsEvent, 'sport' | 'discipline' | 'international'>, filter: SportFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'international') return e.international;
  return sectionOf(e) === filter;
}

/** How much an event deserves the spotlight: followed, international, a named competition, carried by several channels. */
export function importance(e: SportsEvent, followed: boolean): number {
  return (followed ? 50 : 0) + (e.international ? 20 : 0) + (e.competition ? 12 : 0) + (e.participants.length ? 6 : 0)
    + (e.sport !== 'other' ? 4 : 0) + Math.min(3, e.airings.length - 1) * 3 + (e.icon ? 2 : 0) + (e.liveFlag ? 2 : 0);
}

/**
 * "Em destaque": what is live now (not replays), then the most important events of the coming 24 hours (in time
 * order), at most `limit`.
 */
export function featuredEvents(events: readonly SportsEvent[], now: number, isFollowed: (e: SportsEvent) => boolean, limit = 16): SportsEvent[] {
  const live = events.filter((e) => !e.replay && eventStatus(e, now) === 'live')
    .sort((a, b) => importance(b, isFollowed(b)) - importance(a, isFollowed(a)) || a.start - b.start);
  const next = events.filter((e) => !e.replay && e.start > now && e.start - now <= DAY)
    .map((e) => ({ e, s: importance(e, isFollowed(e)) - (e.start - now) / HOUR }))
    .sort((a, b) => b.s - a.s || a.e.start - b.e.start).slice(0, Math.max(0, limit - live.length)).map((x) => x.e)
    .sort((a, b) => a.start - b.start);
  return [...live, ...next].slice(0, limit);
}

/** The hero: the most relevant event on now (one the guide marks live first), else the next featured one (within two days). */
export function heroEvent(events: readonly SportsEvent[], now: number, isFollowed: (e: SportsEvent) => boolean): SportsEvent | undefined {
  const live = events.filter((e) => !e.replay && eventStatus(e, now) === 'live');
  const pool = live.length ? live : events.filter((e) => !e.replay && e.start > now && e.start - now <= 2 * DAY);
  let best: SportsEvent | undefined, score = -Infinity;
  for (const e of pool) {
    const s = importance(e, isFollowed(e)) + (e.liveFlag ? 10 : 0) - (live.length ? 0 : (e.start - now) / (2 * HOUR));
    if (s > score) { best = e; score = s; }
  }
  return best;
}

/** Events of a rail: not over yet (live first, then by time), at most `limit`. */
export function upcomingOf(events: readonly SportsEvent[], now: number, pick: (e: SportsEvent) => boolean, limit = 20): SportsEvent[] {
  const out: SportsEvent[] = [];
  for (const e of events) if (e.stop > now && pick(e)) out.push(e);
  const rank = (e: SportsEvent) => (eventStatus(e, now) === 'live' && !e.replay ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.start - b.start).slice(0, limit);
}

/** "Terminados recentemente": events over in the last `within` (most recent first). No scores: only that they ended. */
export function recentlyFinished(events: readonly SportsEvent[], now: number, within = PAST_WINDOW, limit = 16): SportsEvent[] {
  return events.filter((e) => !e.replay && e.stop <= now && now - e.stop <= within).sort((a, b) => b.stop - a.stop).slice(0, limit);
}

// ---------------------------------------------------------------- days (calendar)

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t: number, n: number): number {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() + n);
  return d.getTime();
}
export const dayOffset = (a: number, b: number): number => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

export interface CalendarDay { start: number; offset: number; count: number }

/**
 * The days the calendar offers: today always, the following days up to the last one with events (as far as the guide
 * goes, at most `maxAhead`), and past days only when `pastDays` > 0 (catch-up) and they have events.
 */
export function calendarDays(events: readonly SportsEvent[], now: number, pastDays: number, maxAhead = 7): CalendarDay[] {
  const today = startOfDay(now);
  const counts = new Map<number, number>();
  for (const e of events) { const d = startOfDay(e.start); counts.set(d, (counts.get(d) ?? 0) + 1); }
  const days: CalendarDay[] = [];
  for (let n = Math.min(MAX_PAST_DAYS, Math.max(0, Math.floor(pastDays))); n >= 1; n--) {
    const start = addDays(today, -n);
    const count = counts.get(start);
    if (count) days.push({ start, offset: -n, count });
  }
  days.push({ start: today, offset: 0, count: counts.get(today) ?? 0 });
  let last = today;
  for (const d of counts.keys()) if (d > last) last = d;
  for (let n = 1; n <= maxAhead; n++) {
    const start = addDays(today, n);
    if (start > last) break;
    days.push({ start, offset: n, count: counts.get(start) ?? 0 });
  }
  return days;
}

/** A day's events in time order; today also lists events still live that began the day before. */
export function eventsOnDay(events: readonly SportsEvent[], day: number, now: number): SportsEvent[] {
  const end = addDays(day, 1);
  const today = startOfDay(now) === day;
  return events.filter((e) => (e.start >= day && e.start < end) || (today && e.start < day && e.stop > now)).sort((a, b) => a.start - b.start);
}

/** Index of the row the calendar opens on for today: the first event live or still to come (else the last one). */
export function nowIndex(dayEvents: readonly Pick<SportsEvent, 'stop'>[], now: number): number {
  const i = dayEvents.findIndex((e) => e.stop > now);
  return i >= 0 ? i : Math.max(0, dayEvents.length - 1);
}

// ---------------------------------------------------------------- channels of an event

/** "HD", "FHD", "4K"… from a channel name: shown next to the channel in "Onde ver". */
export function qualityOf(name: string): string | undefined {
  const m = /\b(4k|uhd|fhd|full ?hd|hd|sd)\b/i.exec(name);
  if (!m) return undefined;
  const q = m[1]!.toUpperCase().replace(/\s/g, '');
  return q === 'FULLHD' ? 'FHD' : q;
}
