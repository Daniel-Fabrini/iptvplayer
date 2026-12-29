import { isSportsCategory, type Channel, type Programme } from '@nexus/core';

/**
 * Pure rules of the Sports hub ("Desporto", Module 6). Every event comes from the provider's own guide (XMLTV /
 * Xtream EPG) and channel list: a listing becomes a sports EVENT only when it really looks like one (a sports
 * category or a sports channel, AND "A vs B" with plausible sides, a Grand Prix session, a UFC card, or a final /
 * matchday of a named competition). Magazines, previews and news on a sports channel stay "sports programming".
 * Status is derived from the time only: there are no scores, standings or results in a guide, and none are made up.
 * Competition and team names are read from the titles with patterns; nothing here is a list of real fixtures.
 */

export type Sport = 'football' | 'basketball' | 'formula1' | 'ufc' | 'other';
/** Which sport photograph is drawn when the guide has no image for the event. */
export type Discipline = 'football' | 'basketball' | 'motorsport' | 'combat' | 'tennis' | 'other';
export type SportFilter = 'all' | Sport | 'international';
export type EventStatus = 'live' | 'upcoming' | 'finished';
export type ReplayKind = 'replay' | 'highlights' | 'delayed';

export const SPORTS: readonly Sport[] = ['football', 'basketball', 'formula1', 'ufc', 'other'];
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

// ---------------------------------------------------------------- patterns (en / pt / es)

const LIVE_TAG = /^(?:live|ao vivo|direto|directo|em direto|en directo|en vivo|d)$/;
const REPLAY_TAG = /^(?:r|rep\.?|repeticao|repeticion|replay|reprise|rediffusion|diferido|en diferido|delayed|gravado|grabado)$/;
const DELAYED_TAG = /^(?:diferido|en diferido|delayed|gravado|grabado)$/;
const LIVE_PREFIX = /^(?:live|ao vivo|direto|directo|em direto|en directo|en vivo)\s*[:!\-–—]\s*/;
const LIVE_SUFFIX = /\s+[-–—]\s+(?:live|ao vivo|direto|directo|em direto|en directo|en vivo)\s*$/;
const REPLAY_PREFIX = /^(?:repeticao|repeticion|replay|reprise|diferido|en diferido|delayed)\s*[:\-–—]\s*/;
const REPLAY_SUFFIX = /\s+[-–—]\s+(?:repeticao|repeticion|replay|reprise|diferido|en diferido|delayed)\s*$/;
const HIGHLIGHTS = /\b(?:resumo|resumen|resumos|highlights|melhores momentos|mejores momentos|compacto|best of)\b/;
/** Shows about a match rather than the match: previews, analysis, studio, news, documentaries. */
const MAGAZINE = /\b(?:antevisao|antevision|previa|preview|pre-?jogo|pre-?match|pre-?partido|pos-?jogo|pos-?match|post-?match|pos-?partido|analise|analisis|analysis|debate|tertulia|magazine|revista|noticias|news|noticiario|reportagem|reportaje|documentario|documental|documentary|entrevista|interview|talk|show|programa|especial|special|countdown|build-?up|studio|estudio|retrospectiva|flashback|ultimate knockouts|embedded)\b/;
/** Categories that are clearly not sport: a "vs" in a film or a cartoon is not a match. */
const NON_SPORT_CATEGORY = /\b(?:movie|film|filme|pelicula|cinema|series?|serie|kids|children|infantil|animacao|animation|animacion|cartoon|desenhos animados|novela|telenovela|soap|reality|music|musica|documentar\w*|comedy|comedia|drama|talk show)\b/;
/**
 * The cheap test (on the raw title: no accent folding) that lets a listing of a channel that is not a sports channel,
 * without a sports category, through to parsing. Everything else on such channels is skipped in microseconds.
 */
const QUICK_EVENT = /\s(?:vs\.?|v\.?|x|@)\s|gran(?:d|de)? pr|grand prix|\bufc\b|\bf1\b|f[oó]rmula ?1|\bnba\b/i;
/**
 * The same kind of test for a sports channel / category: without a versus, a dash, a Grand Prix or session word, a
 * fight-card word or a final / matchday word, a listing cannot be an event (a magazine): it is not parsed.
 */
const EVENTISH = /\s(?:vs\.?|v\.?|x|×|@|versus|contra|[-–—])\s|gran(?:d|de)? pr|grand prix|\bgp\b|ufc|fight night|main card|prelims|preliminares|bellator|pfl|final|jornada|matchday|rodada|fecha|giornata|spieltag|round|ronda|qualif|clasific|corrida|race|carrera|treinos?|practice|libres|\bfp[123]\b|sprint|shootout/i;

const VERSUS = /^(.*?\S)\s+(?:[Vv][Ss]\.?|v\.?|[xX×@]|versus|Versus|VERSUS|contra|Contra|CONTRA)\s+(\S.*)$/;
/** Between a competition and the match in a guide title ("Premier League: A x B", "Campeonato Inglês ‖ A x B"). */
const PARTS = /\s*:\s+|\s+(?:\|\|?|‖|│|¦)\s+/;
const DASH = /\s+[-–—]\s+/;

const F1 = /\b(?:formula ?1|formula one|f1)\b/;
const GP = /\b(?:gran(?:d|de)? pr(?:emio|ix)|grand prix|gp)\b/;
const SESSION = /\b(?:qualificacao|qualifying|clasificacion|corrida|race|carrera|treinos? livres?(?: \d)?|free practice(?: \d)?|practice \d|fp[123]|libres \d|entrenamientos libres|sprint(?: race| shootout| qualifying)?|shootout)\b/;
const MOTOR = /\b(?:motor ?sports?|motorsport|automobilismo|automovilismo|motor|racing|corridas)\b/;
const OTHER_MOTOR = /\b(?:motogp|moto ?gp|moto2|moto3|superbike|wsbk|wrc|rally|rali|nascar|indycar|indy ?500|formula e|formula 2|formula 3|f2|f3|dakar|dtm|wec|le mans|karting|kart)\b/;
const UFC = /\b(?:ufc|mma|bellator|pfl|cage warriors|ksw|one championship|artes marciais mistas|artes marciales mixtas|fight night)\b/;
const UFC_CARD = /\b(?:ufc \d{2,4}|ufc fight night|fight night|main card|early prelims|prelims|preliminares|card principal|main event|bellator \d+|pfl \d+)\b/;
const COMBAT = /\b(?:boxe|boxing|boxeo|kickboxing|muay thai|judo|karate|taekwondo|wrestling|luta livre|lucha libre|wwe|aew)\b/;
const BASKETBALL = /\b(?:basket\w*|basquet\w*|baloncesto|nba|wnba|euroliga|euroleague|eurocup|liga endesa|acb|nbb|lpb|fiba)\b/;
const TENNIS = /\b(?:tenis|tennis|atp|wta|davis cup|billie jean king|wimbledon|roland garros|us open|australian open|grand slam|padel)\b/;
const OTHER_SPORT = /\b(?:nfl|futebol americano|american football|super bowl|nhl|hockey|hoquei|patins|mlb|baseball|beisebol|andebol|handball|balonmano|volei\w*|volley\w*|voleibol|rugby|cricket|golfe?|pga|ryder|ciclismo|cycling|tour de france|volta a|vuelta|giro d|snooker|darts|dardos|atletismo|athletics|natacao|swimming|natacion|equitacao|hipismo|surf|ski|esqui|futsal|futebol de praia|beach soccer|esports|xadrez|chess)\b/;
const FOOTBALL = /\b(?:futebol|football|soccer|futbol|calcio|fussball|voetbal)\b/;
/** Channels that show football only (by name / group): two teams there are a football match. */
const FOOTBALL_CHANNEL = /\b(?:futebol|football|soccer|futbol|calcio|fussball|premiere|eleven|laliga ?tv|benfica ?tv|btv|sporting ?tv|porto ?canal|canal ?11|movistar ?(?:laliga|liga|futbol)|fpf ?tv)\b/;
/** Volleyball competitions as guides name them ("Superliga Masculina / Feminina", "VNL", "Liga das Nações de Vôlei"). */
const VOLLEYBALL_COMP = /\b(?:superliga (?:masculina|feminina|b)|vnl|volleyball nations league)\b/;
const FOOTBALL_COMP = /\b(?:liga|league|laliga|premier|champions|campeoes|campeones|europa league|conference league|taca|copa|cup|coupe|coppa|pokal|mundial|world cup|eurocopa|europeu|nations league|liga das nacoes|liga de naciones|serie a|bundesliga|ligue 1|eredivisie|primeira liga|brasileirao|libertadores|sudamericana|supertaca|supercopa|fa cup|carabao|primera division|championship)\b/;
/** Named competitions (patterns, not a list of fixtures). */
const COMPETITION = /\b(?:liga|ligas|league|laliga|premier|champions|campeoes|campeones|europa league|liga europa|conference league|liga conferencia|taca|copa|cup|coupe|coppa|pokal|mundial|world cup|euro ?\d{2,4}|euro|europeu|eurocopa|nations league|liga das nacoes|liga de naciones|serie a|bundesliga|ligue 1|eredivisie|primeira liga|brasileirao|libertadores|sudamericana|supertaca|supercopa|super cup|supercup|fa cup|carabao|primera division|segunda liga|championship|formula ?1|formula one|f1|motogp|ufc|bellator|nba|wnba|nfl|euroliga|euroleague|eurocup|acb|grand slam|wimbledon|roland garros|olimpic\w*|olympic\w*|jogos olimpicos|juegos olimpicos|torneio|torneo|tournament|trophy|trofeu|trofeo|campeonato|qualificacao mundial|qualificacao europeu|qualifiers?|amigavel internacional|international friendly)\b/;
const INTERNATIONAL = /\b(?:uefa|fifa|champions|campeoes|campeones|europa league|liga europa|conference league|liga conferencia|mundial|world cup|copa do mundo|copa del mundo|euro ?\d{2,4}|eurocopa|europeu|nations league|liga das nacoes|liga de naciones|nacoes|nations|naciones|copa america|libertadores|sudamericana|africa cup|gold cup|olimpic\w*|olympic\w*|qualificacao mundial|qualificacao europeu|qualifiers|amigavel internacional|international friendly|selecao|seleccion|national team|supertaca europeia|uefa super cup|mundial de clubes|club world cup|fiba|euroliga|euroleague)\b/;
const STAGE = /\b(?:final|finais|meias?-?finais|meia-?final|semi-?finals?|semifinal(?:es)?|quartos(?: de)? final|quarter-?finals?|cuartos de final|oitavos(?: de)? final|octavos de final|round of (?:16|32)|playoffs?|play-offs?)\b/;
const MATCHDAY = /\b(?:jornada|matchday|rodada|fecha|giornata|spieltag|round|ronda) ?\d{1,2}\b/;
const GENERIC = /^(?:futebol|football|soccer|futbol|desporto|desportos|deportes?|esportes?|sports?|direto|directo|live|ao vivo|en vivo|mock|basquetebol|basquete|baloncesto|basketball)$/;
/** National teams (pt / es / en spellings): both sides being countries makes a match international. */
const COUNTRIES = new Set(('portugal espanha espana spain franca francia france alemanha alemania germany italia italy inglaterra england brasil brazil argentina holanda '
  + 'netherlands belgica belgium croacia croatia uruguai uruguay mexico eua usa estados unidos marrocos marruecos morocco suica suiza switzerland polonia poland '
  + 'dinamarca denmark suecia sweden noruega norway escocia scotland gales wales irlanda ireland japao japon japan colombia chile turquia turkey servia serbia '
  + 'austria grecia greece chequia czechia hungria hungary ucrania ukraine eslovaquia slovakia eslovenia slovenia romenia rumania romania albania georgia islandia '
  + 'iceland finlandia finland peru equador ecuador paraguai paraguay venezuela bolivia canada senegal nigeria gana ghana camaroes camerun cameroon egito egipto egypt '
  + 'argelia algeria tunisia tunez angola mocambique australia catar qatar irao iran').split(' ').concat(['paises baixos', 'paises bajos', 'pais de gales',
  'republica checa', 'cabo verde', 'costa do marfim', 'costa de marfil', 'coreia do sul', 'corea del sur', 'south korea', 'arabia saudita', 'saudi arabia', 'united states']));

// ---------------------------------------------------------------- channels

/** Sports channels by name / group, as providers name them (en / pt / es) — hints, not a list of brands. */
const SPORTS_CHANNEL = /\b(?:sports?|desporto|deportes?|esportes?|sportv|sport ?tv|eleven|dazn|eurosport|espn|bein|arena ?sports?|sky ?sports?|tnt ?sports?|premier ?sports?|laliga ?tv|movistar ?(?:deportes|laliga|liga|f1|futbol)|benfica ?tv|btv|canal ?11|sporting ?tv|porto ?canal|f1 ?tv|f1|formula ?1|ufc|fight ?(?:network|channel|pass)|combate|motor ?(?:sport|tv)?|motorvision|racing|golf|tennis|nba ?tv|nba|nfl|futebol|football|soccer|fussball|calcio|liga)\b/;

/** True when a channel's name, group or canonical category says sports. */
export function isSportsChannel(c: Pick<Channel, 'name' | 'group' | 'category'>): boolean {
  return c.category === 'sports' || SPORTS_CHANNEL.test(fold(`${c.group} ${c.name}`));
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
  /** A Grand Prix session or a fight card. */
  eventKeyword: boolean;
  /** A final / semi-final / matchday (an event only with a named competition). */
  stageKeyword: boolean;
}

const plausibleSide = (s: string): boolean => {
  const t = s.trim();
  if (t.length < 2 || t.length > 48 || !/\p{L}/u.test(t)) return false;
  if (t.split(/\s+/).length > 6) return false;
  const f = fold(t);
  return !MAGAZINE.test(f) && !HIGHLIGHTS.test(f) && !GENERIC.test(f);
};
/** A side separated only by a dash must also look like a team name: short, capitalised, no competition / stage words. */
const dashSide = (s: string): boolean => {
  if (!plausibleSide(s)) return false;
  const t = s.trim();
  const f = fold(t);
  return t.split(/\s+/).length <= 4 && /^[\p{Lu}\d]/u.test(t) && !COMPETITION.test(f) && !STAGE.test(f) && !MATCHDAY.test(f) && !SESSION.test(f) && !UFC_CARD.test(f) && !GP.test(f);
};

function stripMarkers(title: string): { s: string; live: boolean; replay?: ReplayKind } {
  let live = false;
  let replay: ReplayKind | undefined;
  let s = title.trim().replace(/^(?:\s*\[[^\]]{1,24}\])+\s*/, (m) => {
    for (const tag of m.matchAll(/\[([^\]]{1,24})\]/g)) {
      const f = fold(tag[1]!).trim();
      if (LIVE_TAG.test(f)) live = true;
      else if (REPLAY_TAG.test(f)) replay = DELAYED_TAG.test(f) ? 'delayed' : 'replay';
    }
    return '';
  });
  s = s.replace(/\s*[([]([^)\]]{1,24})[)\]]/g, (m, inner: string) => {
    const f = fold(inner).trim();
    if (LIVE_TAG.test(f)) { live = true; return ''; }
    if (REPLAY_TAG.test(f)) { replay ??= DELAYED_TAG.test(f) ? 'delayed' : 'replay'; return ''; }
    return m;
  });
  for (let i = 0; i < 2; i++) {
    const f = fold(s);
    let m = LIVE_PREFIX.exec(f);
    if (m) { live = true; s = s.slice(m[0].length); continue; }
    m = LIVE_SUFFIX.exec(f);
    if (m) { live = true; s = s.slice(0, m.index); continue; }
    m = REPLAY_PREFIX.exec(f);
    if (m) { replay ??= /diferido|delayed/.test(m[0]) ? 'delayed' : 'replay'; s = s.slice(m[0].length); continue; }
    m = REPLAY_SUFFIX.exec(f);
    if (m) { replay ??= /diferido|delayed/.test(m[0]) ? 'delayed' : 'replay'; s = s.slice(0, m.index); continue; }
  }
  return { s: s.replace(/\s+/g, ' ').trim(), live, replay };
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

/**
 * Reads a guide title (and sub-title): provider tags and live / replay markers, the sides of "A vs B" / "A x B" /
 * "A @ B" / "A - B", the competition, the phase and an event name. Pure text work: whether it is an event is decided
 * by classifyProgramme with the category and the channel.
 */
export function parseEventTitle(title: string, subtitle?: string): ParsedTitle {
  const { s: clean, live, replay: marked } = stripMarkers(title);
  let replay = marked;
  const parts = clean.split(PARTS).map((x) => x.trim()).filter(Boolean);
  const descriptors: string[] = [];
  let participants: string[] = [];
  let separator: 'vs' | '@' = 'vs';
  let dashVersus = false;
  for (const part of parts) {
    const m = participants.length ? null : VERSUS.exec(part);
    if (m) {
      const left = dashPieces(m[1]!);
      const right = dashPieces(m[2]!);
      const extra: string[] = [];
      const a = takeParens(left.pop() ?? '', extra);
      const b = takeParens(right.shift() ?? '', extra);
      if (plausibleSide(a) && plausibleSide(b)) {
        participants = [a, b];
        separator = /\s@\s/.test(part) ? '@' : 'vs';
        descriptors.push(...left, ...right, ...extra);
        continue;
      }
    }
    descriptors.push(...dashPieces(part));
  }
  if (!participants.length) {
    // "Benfica - Porto": two dash pieces that both look like team names (only these, nothing else in the part).
    for (const part of parts) {
      const pieces = dashPieces(part);
      if (pieces.length === 2 && dashSide(pieces[0]!) && dashSide(pieces[1]!)) {
        participants = [pieces[0]!, pieces[1]!];
        dashVersus = true;
        const i = descriptors.indexOf(pieces[0]!);
        if (i >= 0) descriptors.splice(i, 2);
        break;
      }
    }
  }
  // The sub-title's pieces, without the ones that only repeat the match ("Campeonato Inglês ‖ A x B" under "A x B").
  const sub = subtitle && subtitle.trim().length <= 60 && fold(subtitle.trim()) !== fold(clean)
    ? subtitle.trim().split(PARTS).flatMap(dashPieces).filter((x) => fold(x) !== fold(clean) && !(participants.length === 2 && sameMatch(x, participants)))
    : [];
  const all = [...descriptors, ...sub];
  const folded = all.map(fold);
  const titleFold = fold(clean);
  const subFold = sub.map(fold).join(' ');
  if (HIGHLIGHTS.test(titleFold) || HIGHLIGHTS.test(subFold)) replay = 'highlights';
  const isPhase = (f: string) => SESSION.test(f) || UFC_CARD.test(f) || STAGE.test(f) || MATCHDAY.test(f);
  const compIndex = folded.findIndex((f) => COMPETITION.test(f) && !GENERIC.test(f) && !HIGHLIGHTS.test(f) && !(isPhase(f) && !/\b(?:liga|league|cup|taca|copa|ufc|formula|f1|nba)\b/.test(f)));
  const phaseIndex = folded.findIndex((f, i) => i !== compIndex && isPhase(f) && f.length <= 40);
  const nameIndex = folded.findIndex((f, i) => i !== compIndex && i !== phaseIndex && GP.test(f));
  const otherIndex = folded.findIndex((f, i) => i !== compIndex && i !== phaseIndex && !GENERIC.test(f) && !HIGHLIGHTS.test(f) && i < descriptors.length);
  const magazineText = [titleFold, ...sub.filter((x) => x.length <= 40).map(fold)].join(' ');
  const session = SESSION.test(`${titleFold} ${subFold}`);
  return {
    clean,
    participants,
    separator,
    dashVersus,
    competition: compIndex >= 0 ? all[compIndex] : undefined,
    phase: phaseIndex >= 0 ? all[phaseIndex] : undefined,
    name: participants.length ? undefined : nameIndex >= 0 ? all[nameIndex] : otherIndex >= 0 ? all[otherIndex] : undefined,
    live,
    replay,
    magazine: MAGAZINE.test(magazineText),
    eventKeyword: UFC_CARD.test(titleFold) || GP.test(titleFold) || (F1.test(titleFold) && session),
    stageKeyword: STAGE.test(titleFold) || MATCHDAY.test(titleFold),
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
const countryName = (s: string) => COUNTRIES.has(fold(s).replace(/\b(?:sub-?|u)\d{2}\b|\((?:f|m)\)|\b(?:feminino|femenino|women|masculino)\b/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim());

/** `guessed`: nothing (listing, description, channel) said which sport it is. */
type SportOf = { sport: Sport; discipline: Discipline; guessed?: true };
/** The sport a text names outright (a sport word, a competition, a session), if any. */
function namedSport(text: string, channelText: string): SportOf | undefined {
  if (F1.test(text) && !OTHER_MOTOR.test(text)) return { sport: 'formula1', discipline: 'motorsport' };
  if (UFC.test(text)) return { sport: 'ufc', discipline: 'combat' };
  if (OTHER_MOTOR.test(text)) return { sport: 'other', discipline: 'motorsport' };
  if (BASKETBALL.test(text)) return { sport: 'basketball', discipline: 'basketball' };
  if (TENNIS.test(text)) return { sport: 'other', discipline: 'tennis' };
  if (COMBAT.test(text)) return { sport: 'other', discipline: 'combat' };
  if (OTHER_SPORT.test(text) || VOLLEYBALL_COMP.test(text)) return { sport: 'other', discipline: 'other' };
  if (GP.test(text) || SESSION.test(text)) {
    if (MOTOR.test(text) || MOTOR.test(channelText) || F1.test(channelText) || (GP.test(text) && SESSION.test(text))) return { sport: 'formula1', discipline: 'motorsport' };
  }
  if (FOOTBALL.test(text) || FOOTBALL_COMP.test(text)) return { sport: 'football', discipline: 'football' };
  return undefined;
}

/**
 * Sport (the hub's filters) and discipline (its photograph) from the listing, then its description, then the channel.
 * Two teams and nothing else saying which sport is not taken for football (a volleyball "São José x Suzano" on a
 * multi-sport channel is not): only a football channel makes it football; otherwise it is "other".
 */
export function detectSport(text: string, channelText: string, participants: readonly string[], description = ''): SportOf {
  const named = namedSport(text, channelText) ?? (description ? namedSport(description, channelText) : undefined);
  if (named) return named;
  if (F1.test(channelText)) return { sport: 'formula1', discipline: 'motorsport' };
  if (UFC.test(channelText)) return { sport: 'ufc', discipline: 'combat' };
  if (BASKETBALL.test(channelText)) return { sport: 'basketball', discipline: 'basketball' };
  if (TENNIS.test(channelText)) return { sport: 'other', discipline: 'tennis' };
  if (MOTOR.test(channelText)) return { sport: 'other', discipline: 'motorsport' };
  if (participants.length === 2 && !individuals(participants) && FOOTBALL_CHANNEL.test(channelText)) return { sport: 'football', discipline: 'football' };
  return { sport: 'other', discipline: individuals(participants) ? 'tennis' : 'other', guessed: true };
}

/**
 * Whether a listing is a sports event, sports programming (a magazine, news, a studio show on a sports channel or
 * with a sports category) or neither. `sportsChannel`: the channel's name / group / category says sports;
 * `channelText`: its folded name and group (sport hints such as "F1", "NBA TV").
 */
export function classifyProgramme(p: Pick<Programme, 'title' | 'subtitle' | 'category'> & { description?: string }, sportsChannel: boolean, channelText = ''): Classified {
  const catSport = isSportsCategory(p.category);
  if (!catSport && !sportsChannel && !QUICK_EVENT.test(p.title)) return NONE;
  if (!EVENTISH.test(p.title) && !(p.subtitle && EVENTISH.test(p.subtitle))) return catSport || sportsChannel ? PROGRAMMING : NONE;
  const catText = p.category ? fold(p.category) : '';
  const titleText = fold(p.title);
  const nonSportCategory = !catSport && !!catText && NON_SPORT_CATEGORY.test(catText);
  if (!catSport && !sportsChannel && nonSportCategory) return NONE;
  const parsed = parseEventTitle(p.title, p.subtitle);
  const context = catSport || sportsChannel;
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
  const { sport, discipline, guessed } = detectSport(text, channelText, parsed.participants, p.description ? fold(p.description.slice(0, 280)) : '');
  const compText = fold(`${parsed.competition ?? ''} ${titleText}`);
  const international = INTERNATIONAL.test(compText) || (parsed.participants.length === 2 && parsed.participants.every(countryName));
  return { kind: 'event', sport, discipline, international, parsed, ...(guessed ? { guessedSport: true } : {}) };
}

// ---------------------------------------------------------------- names, keys and follows

/** Club-type words that are not part of a team's name for matching ("FC Porto" = "Porto", "Benfica SAD" = "Benfica"). */
const CLUB_WORDS = new Set(['fc', 'sc', 'cf', 'sad', 'afc', 'cfc', 'ac', 'cd', 'ud', 'sl', 'fk', 'sk', 'sv', 'bk', 'ssc', 'as', 'rc', 'cp', 'club', 'clube', 'futebol', 'football', 'calcio']);

/** Lower case, no accents, no punctuation, single spaces. */
export const normWords = (s: string): string => fold(s).replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Matching key of a team or athlete: case, accents, punctuation and club-type words (FC, SC, CF, SAD…) ignored. */
export function teamKey(name: string): string {
  // "F.C." / "S.A.D." first lose their dots, so they read as the words "fc" / "sad".
  const words = normWords(name.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, '$1').replace(/\b(\p{L}{1,2})\.(?=\s|$)/gu, '$1')).split(' ').filter(Boolean);
  const kept = words.filter((w) => !CLUB_WORDS.has(w));
  // A name made only of such words ("SC") keeps them; leftover joiners at the edges go ("Futebol Clube do Porto").
  const out = kept.length ? kept : words;
  while (out.length > 1 && /^(?:do|da|de|del|dos|das)$/.test(out[0]!)) out.shift();
  return out.join(' ');
}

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

export interface Airing {
  channelKey: string;
  programme: Programme;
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
  /** Every channel that carries it (first airing first). */
  airings: Airing[];
}

function hash36(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Dedupe key of a classified listing. */
export function eventKey(c: Classified, title: string): string {
  const p = c.parsed;
  if (p && p.participants.length === 2) return `${c.sport}|${p.participants.map(teamKey).sort().join('|')}`;
  const name = p?.name ?? p?.clean ?? title;
  return `${c.sport}|${normWords(`${name} ${p?.phase ?? ''}`)}`;
}

/** The hub's title for a classified listing. */
export function displayTitle(p: ParsedTitle): string {
  if (p.participants.length === 2) return `${p.participants[0]} ${p.separator === '@' ? '@' : 'vs'} ${p.participants[1]}`;
  const name = p.name ?? p.competition ?? p.clean;
  return p.phase && !fold(name).includes(fold(p.phase)) ? `${name} — ${p.phase}` : name;
}

const replayOf = (p: Programme, parsed: ParsedTitle | undefined): ReplayKind | undefined =>
  parsed?.replay ?? (p.rerun && !p.live ? 'replay' : undefined);

/**
 * Collects classified listings into events. The same event on several channels (same key, starts within ±15 min)
 * becomes ONE event with every channel. A later broadcast of an event already seen (same key, starting after the
 * first one ended, within 36 h) is a replay even when the guide does not say so.
 */
export class EventCollector {
  private readonly byKey = new Map<string, SportsEvent[]>();
  /** Events whose sport nobody named yet ("other" by default): the same match named elsewhere gives them its sport. */
  private readonly guessed = new WeakSet<SportsEvent>();

  add(channelKeys: readonly string[], p: Programme, c: Classified): void {
    if (c.kind !== 'event' || !c.parsed || !channelKeys.length) return;
    let key = eventKey(c, p.title);
    const near = (x: SportsEvent) => Math.abs(x.start - p.start) <= DEDUPE_WINDOW;
    const sides = c.parsed.participants.length === 2 ? `|${c.parsed.participants.map(teamKey).sort().join('|')}` : '';
    let sport = c.sport ?? 'other', discipline = c.discipline ?? 'other';
    if (sides && c.guessedSport) {
      // This channel does not say which sport: the same match from a channel that does is the event.
      for (const [k, l] of this.byKey) {
        const known = l.find((x) => near(x) && !this.guessed.has(x));
        if (k !== key && k.endsWith(sides) && known) { key = k; sport = known.sport; discipline = known.discipline; break; }
      }
    } else if (sides) {
      // An earlier airing of this match whose sport was only guessed takes this one's sport (and joins its event).
      const otherKey = `other${sides}`;
      const others = otherKey !== key ? this.byKey.get(otherKey) : undefined;
      const i = others ? others.findIndex((x) => near(x) && this.guessed.has(x)) : -1;
      if (others && i >= 0) {
        const [g] = others.splice(i, 1);
        if (!others.length) this.byKey.delete(otherKey);
        this.guessed.delete(g!);
        const target = this.byKey.get(key)?.find(near);
        if (target) {
          for (const a of g!.airings) if (!target.airings.some((x) => x.channelKey === a.channelKey)) target.airings.push(a);
          target.start = Math.min(target.start, g!.start); target.stop = Math.max(target.stop, g!.stop);
          if (g!.liveFlag) target.liveFlag = true;
          if (!g!.replay) target.replay = undefined;
        } else {
          Object.assign(g!, { key, sport, discipline });
          let l = this.byKey.get(key);
          if (!l) this.byKey.set(key, (l = []));
          l.push(g!);
        }
      }
    }
    let list = this.byKey.get(key);
    if (!list) this.byKey.set(key, (list = []));
    let e = list.find(near);
    const replay = replayOf(p, c.parsed);
    if (!e) {
      e = {
        id: '', key, sport, discipline, international: !!c.international,
        title: displayTitle(c.parsed), participants: [...c.parsed.participants], separator: c.parsed.separator,
        competition: c.parsed.competition, phase: c.parsed.phase, start: p.start, stop: p.stop, rawTitle: p.title,
        description: p.description, category: p.category, icon: p.icon, liveFlag: !!(c.parsed.live || p.live), replay, airings: [],
      };
      list.push(e);
      if (c.guessedSport && sport === 'other') this.guessed.add(e);
    } else {
      e.start = Math.min(e.start, p.start);
      e.stop = Math.max(e.stop, p.stop);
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

  /** The events, sorted by start, with their ids and inferred replays. */
  finish(): SportsEvent[] {
    const out: SportsEvent[] = [];
    for (const list of this.byKey.values()) {
      list.sort((a, b) => a.start - b.start);
      const first = list[0]!;
      list.forEach((e, i) => {
        if (i > 0 && !e.replay && !e.liveFlag && e.start >= first.stop && e.start - first.stop <= 36 * HOUR) e.replay = 'replay';
        e.airings.sort((a, b) => a.programme.start - b.programme.start);
        e.id = `e${hash36(e.key)}${Math.round(e.start / MINUTE).toString(36)}`;
        out.push(e);
      });
    }
    return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
  }
}

/** Live, still to come or over at `now` (from the times only). */
export function eventStatus(e: Pick<SportsEvent, 'start' | 'stop'>, now: number): EventStatus {
  if (e.stop <= now) return 'finished';
  return e.start <= now ? 'live' : 'upcoming';
}

/** 0..1 through an event on air. */
export function eventProgress(e: Pick<SportsEvent, 'start' | 'stop'>, now: number): number {
  const len = e.stop - e.start;
  return len > 0 ? Math.min(1, Math.max(0, (now - e.start) / len)) : 0;
}

/** What can be followed in an event: its competition and each side (teams, or athletes for fights and individual sports). */
export function followTargets(e: Pick<SportsEvent, 'competition' | 'participants' | 'sport' | 'discipline'>): FollowTarget[] {
  const out: FollowTarget[] = [];
  if (e.competition) out.push({ kind: 'competition', name: competitionBase(e.competition), key: competitionKey(e.competition) });
  const athletes = e.sport === 'ufc' || e.discipline === 'combat' || e.discipline === 'tennis' || individuals(e.participants);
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

export function matchesFilter(e: Pick<SportsEvent, 'sport' | 'international'>, filter: SportFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'international') return e.international;
  return e.sport === filter;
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

/** The hero: the most relevant live event, else the next featured one (within two days). */
export function heroEvent(events: readonly SportsEvent[], now: number, isFollowed: (e: SportsEvent) => boolean): SportsEvent | undefined {
  const live = events.filter((e) => !e.replay && eventStatus(e, now) === 'live');
  const pool = live.length ? live : events.filter((e) => !e.replay && e.start > now && e.start - now <= 2 * DAY);
  let best: SportsEvent | undefined, score = -Infinity;
  for (const e of pool) {
    const s = importance(e, isFollowed(e)) - (live.length ? 0 : (e.start - now) / (2 * HOUR));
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
