/**
 * Automatic organisation of channels from real-world playlists:
 * country detection and canonical categories, from tvg-* attributes, group titles and names.
 */

/** ISO 3166-1 alpha-2 codes accepted from playlist prefixes (avoids false positives such as "HD", "TV", "VIP"). */
const COUNTRY_CODES = new Set([
  'AD', 'AE', 'AL', 'AM', 'AO', 'AR', 'AT', 'AU', 'AZ', 'BA', 'BD', 'BE', 'BG', 'BH', 'BO', 'BR', 'BY', 'CA', 'CH', 'CL', 'CN', 'CO',
  'CR', 'CU', 'CV', 'CY', 'CZ', 'DE', 'DK', 'DO', 'DZ', 'EC', 'EE', 'EG', 'ES', 'FI', 'FR', 'GB', 'GE', 'GH', 'GR', 'GT', 'HK',
  'HN', 'HR', 'HU', 'ID', 'IE', 'IL', 'IN', 'IQ', 'IR', 'IS', 'IT', 'JM', 'JO', 'JP', 'KE', 'KR', 'KW', 'KZ', 'LB', 'LT', 'LU',
  'LV', 'LY', 'MA', 'MD', 'ME', 'MK', 'MT', 'MX', 'MY', 'MZ', 'NG', 'NI', 'NL', 'NO', 'NZ', 'OM', 'PA', 'PE', 'PH', 'PK', 'PL',
  'PR', 'PT', 'PY', 'QA', 'RO', 'RS', 'RU', 'SA', 'SE', 'SG', 'SI', 'SK', 'SN', 'SV', 'SY', 'TH', 'TN', 'TR', 'TW', 'UA', 'US',
  'UY', 'VE', 'VN', 'YE', 'ZA',
]);

/** Common non-ISO spellings found in playlists. */
const ALIASES: Record<string, string> = {
  UK: 'GB', EN: 'GB', ENG: 'GB', USA: 'US', POR: 'PT', BRA: 'BR', ESP: 'ES', SPA: 'ES', FRA: 'FR', GER: 'DE', DEU: 'DE', ITA: 'IT',
  NED: 'NL', HOL: 'NL', POL: 'PL', TUR: 'TR', ARG: 'AR', MEX: 'MX', CAN: 'CA', SUI: 'CH', AUT: 'AT', BEL: 'BE', SWE: 'SE', NOR: 'NO',
  DEN: 'DK', FIN: 'FI', GRE: 'GR', ROU: 'RO', RUS: 'RU', UKR: 'UA', IRL: 'IE', AUS: 'AU', ALB: 'AL', LAT: 'MX', ARA: 'SA', AR: 'AR',
};

/** Country names in several languages → code (lower-case, accent-free keys). */
const NAMES: Record<string, string> = {
  portugal: 'PT', brasil: 'BR', brazil: 'BR', espana: 'ES', spain: 'ES', france: 'FR', franca: 'FR', germany: 'DE', deutschland: 'DE',
  alemanha: 'DE', italy: 'IT', italia: 'IT', 'united kingdom': 'GB', 'reino unido': 'GB', england: 'GB', 'united states': 'US', usa: 'US',
  'estados unidos': 'US', canada: 'CA', mexico: 'MX', argentina: 'AR', netherlands: 'NL', holland: 'NL', belgium: 'BE', belgica: 'BE',
  switzerland: 'CH', suica: 'CH', austria: 'AT', poland: 'PL', polska: 'PL', turkey: 'TR', turkiye: 'TR', greece: 'GR', ireland: 'IE',
  angola: 'AO', mocambique: 'MZ', mozambique: 'MZ', 'cabo verde': 'CV', sweden: 'SE', norway: 'NO', denmark: 'DK', finland: 'FI',
  romania: 'RO', ukraine: 'UA', russia: 'RU', india: 'IN', japan: 'JP', australia: 'AU', arabic: 'SA', 'saudi arabia': 'SA',
};

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function toCode(token: string | undefined): string | undefined {
  if (!token) return undefined;
  const t = token.trim().toUpperCase();
  if (COUNTRY_CODES.has(t)) return t;
  return ALIASES[t];
}

/** Matches "PT |", "PT:", "[PT]", "|PT|", "PT -", "(PT)", "PT▎" at the start of a label. */
const PREFIX = /^\s*[[(|]?\s*([A-Za-z]{2,3})\s*(?:[\])|:▎•]|\s[|\-–])\s*/;

/** An ISO 3166-1 alpha-2 code for a playlist's country token ("PT", "BRA", "UK" → "GB"), or undefined. */
export const countryCode = (token: string | undefined): string | undefined => toCode(token);

/** A label's leading country marker ("PT |", "[BR]", "US:", "BR -"), written in capitals: its code and the rest of the label. */
export function splitCountryPrefix(label: string): { country: string; rest: string } | undefined {
  const m = label.match(PREFIX);
  if (!m || m[1] !== m[1]!.toUpperCase()) return undefined;
  const country = toCode(m[1]);
  const rest = label.slice(m[0].length).trim();
  return country && rest ? { country, rest } : undefined;
}

export interface CountrySignals {
  name: string;
  group?: string;
  epgId?: string;
  attrs?: Record<string, string>;
}

/** Best-effort country of a channel (ISO 3166-1 alpha-2), or undefined. */
export function detectCountry({ name, group, epgId, attrs }: CountrySignals): string | undefined {
  const explicit = attrs?.['tvg-country']?.split(/[;,\s]+/)[0];
  const fromAttr = toCode(explicit);
  if (fromAttr) return fromAttr;
  if (group) {
    const m = group.match(PREFIX);
    const fromPrefix = m && /[A-Z]/.test(m[1]![0]!) ? toCode(m[1]) : undefined;
    if (fromPrefix) return fromPrefix;
    const g = fold(group);
    for (const [k, v] of Object.entries(NAMES)) if (g === k || g.startsWith(`${k} `) || g.endsWith(` ${k}`)) return v;
  }
  const np = name.match(PREFIX);
  const fromName = np && np[1] === np[1]!.toUpperCase() ? toCode(np[1]) : undefined;
  if (fromName) return fromName;
  const suffix = name.match(/\(([A-Z]{2})\)\s*$/)?.[1];
  if (toCode(suffix)) return toCode(suffix);
  const tld = epgId?.split('@')[0]?.match(/\.([a-z]{2})$/i)?.[1];
  if (toCode(tld)) return toCode(tld);
  // Last resort: Brazilian networks and Brazilian-Portuguese group words (playlists from Brazil often
  // have no country marker at all). "Sport TV" (Portugal) is not "SporTV" (Brazil).
  const n = fold(name);
  if (BR_NAME.test(n)) return 'BR';
  if (group && BR_GROUP.test(fold(group))) return 'BR';
  return undefined;
}

const BR_NAME = /\b(globo\w*|sportv\d*|premiere|band(news|sports)?|sbt|record(\s?news)?|redetv|rede tv|telecine|multishow|gnt|megapix|canal brasil|gloob\w*|cnn brasil|espn brasil|espn br|tnt sports brasil|jovem pan|tv cultura|tv gazeta|combate|universal tv|tv aparecida|cancao nova|rede vida|tv brasil|brasil)\b/;
const BR_GROUP = /\b(esportes?|canais abertos|abertos|brasil|brasileiros?|br)\b/;

export function cleanGroupLabel(group: string): string {
  const m = group.match(PREFIX);
  if (m && toCode(m[1]) && /[A-Z]/.test(m[1]![0]!)) {
    const rest = group.slice(m[0].length).trim();
    if (rest) return rest;
  }
  return group.trim() || 'Uncategorized';
}

export type CanonicalCategory =
  | 'news' | 'sports' | 'movies' | 'series' | 'kids' | 'music' | 'documentary'
  | 'entertainment' | 'lifestyle' | 'religion' | 'adult' | 'general';

export const CATEGORY_ORDER: readonly CanonicalCategory[] = [
  'news', 'sports', 'movies', 'series', 'documentary', 'kids', 'music', 'entertainment', 'lifestyle', 'religion', 'general',
];

const CATEGORY_KEYWORDS: [CanonicalCategory, RegExp][] = [
  // Provider spellings seen in pt/es/br lists too: "Adultos", "Adulto", "+18", "18 +", "Pornô", "Eróticos".
  ['adult', /(?:^|[^a-z0-9])(?:adult(?:s|os?|as?|es)?|xxx+|\+ ?18|18 ?\+|porn\w*|erotic\w*|erotik\w*|for adults|playboy|hustler)(?=$|[^a-z0-9])/],
  ['sports', /\b(sports?|desporto|deportes?|esportes?|futebol|football|soccer|futbol|calcio|fussball|f1|formula ?1|motogp|nba|nfl|nhl|mlb|ufc|boxing|boxe|boxeo|tennis|tenis|golf|cricket|rugby|eurosport|dazn|espn|sport ?tv|eleven|arena sport|racing|laliga|la liga|primeira liga|liga (?:portugal|nos|bpi|mx|profesional|betplay|revelacao|[123]|f|de campeones|dos campeoes|europa|conferencia|endesa|acb|pro)|premier league|champions)\b/],
  ['news', /\b(news|noticias|informacao|info|nachrichten|actualites|notizie|journal|cnn|bbc world|euronews|sky news|al jazeera|cnbc|bloomberg|france ?24|dw)\b/],
  ['kids', /\b(kids?|infantil|criancas|ninos|enfants|kinder|bambini|cartoons?|junior|disney (?:junior|channel)|nickelodeon|nick ?jr|baby ?tv|panda|boomerang|cartoon network)\b/],
  ['documentary', /\b(documentar(?:y|ies|io|ios)|docs?|discovery|national geographic|nat ?geo|history|odisseia|animal planet|nature|science|ciencia)\b/],
  ['music', /\b(music|musica|musik|musique|mtv|vh1|radio|hits|jazz|classica|classical|concert)\b/],
  ['series', /\b(series|seriados|serien|fox life|axn|tv ?shows?|novelas?|telenovelas?|sitcom)\b/],
  ['movies', /\b(movies?|cinema|filmes?|films?|peliculas|kino|cine|tvcine|hollywood|action|thriller)\b/],
  ['religion', /\b(relig\w*|church|igreja|faith|god tv|catolica|gospel|islam|quran)\b/],
  ['lifestyle', /\b(lifestyle|food|cozinha|cocina|travel|viagens|fashion|moda|home|casa|garden|24kitchen|tlc)\b/],
  ['entertainment', /\b(entertainment|entretenimento|entretenimiento|generalistas?|general|variety|comedy|reality|tv ?generalista)\b/],
];

/**
 * Channels whose name alone says sports, wherever the provider filed them ("SporTV 2" under "Globo", "Premiere Clubes"
 * under "Canais Fechados", "CazéTV" under "Variedades"). Device test: SporTV 1/2/3, CazéTV, Premiere… were missing from
 * Sports. A number may follow the name ("SporTV2", "ESPN 4", "Premiere 3"); "Sky Premiere" / "Premiere Filmes" are films.
 */
const SPORTS_CHANNEL_NAME = new RegExp(
  '(?:^|[^a-z0-9])(?:' + [
    'sportv', 'sport ?tv', '(?<!sky |cinema )premiere(?! ?(?:movies?|filmes?|cinema|series|max))', 'premiere ?(?:fc|clubes)', 'caze ?tv',
    'espn', 'fox ?sports?', 'tnt ?sports?', 'band ?sports?', 'combate', 'x ?sports', 'dazn', 'eleven ?sports?', 'eurosport',
    'bein(?: ?sports?)?', 'sky ?sports?', 'arena ?sports?', 'setanta(?: ?sports?)?', 'sport ?klub', 'premier ?sports?',
    'nba ?tv', 'nfl ?network', 'mlb ?network', 'nhl ?network', 'golf ?channel', 'tennis ?channel', 'f1 ?tv', 'motorvision',
    'benfica ?tv', 'sporting ?tv', 'porto ?canal', 'a bola ?tv', 'canal ?11(?!\\d)', 'laliga ?tv', 'movistar ?(?:deportes|laliga|liga de campeones|f1|golf)',
    'gol ?tv', 'tyc ?sports?', 'directv ?sports?', 'claro ?sports?', 'win ?sports?', 'tudn', 'sportitalia', 'nosso ?futebol',
    'canal ?goat', 'ufc(?: ?(?:tv|fight ?pass))?', 'fight ?pass',
  ].join('|') + ')\\d*(?=$|[^a-z0-9])',
);

/**
 * Cartoons and kids' channels, even when a sports word is in their name or group ("Pokémon: Liga Índigo 24h" under
 * "Esportes"). Device test: Pokémon was in Sports.
 */
const KIDS_MARKER = /\b(?:pokemon|desenhos?(?: animados)?|animes?|cartoons?|infantil|infantis|kids|criancas|ninos|bob esponja|peppa|patrulha canina|dragon ball|naruto|disney ?(?:junior|channel|xd)|nickelodeon|nick ?jr|gloob\w*|discovery kids|cartoon network|boomerang|tooncast|baby ?tv)\b/;

/** True when a channel's name or group says cartoons / kids (see KIDS_MARKER). */
export function looksLikeKidsChannel(group: string, name: string): boolean {
  return KIDS_MARKER.test(fold(`${group} ${name}`));
}

/** True when a channel's name alone says it is a sports channel (see SPORTS_CHANNEL_NAME). */
export function isSportsChannelName(name: string): boolean {
  return !!name && SPORTS_CHANNEL_NAME.test(fold(name));
}

/**
 * A channel's category as shown: the one stored at import, except that a channel named as a sports channel is sports
 * (lists imported before its name was known keep their old category until the next update).
 */
export function channelCategory(c: { category?: string; group: string; name: string }): CanonicalCategory {
  const stored = (c.category as CanonicalCategory | undefined) ?? canonicalCategory(c.group, c.name);
  if (stored === 'adult') return stored;
  if (stored !== 'sports' && isSportsChannelName(c.name)) return 'sports';
  // A cartoon stored as sports by an older import ("Pokémon: Liga Índigo" under "Esportes") is a kids' channel.
  return stored === 'sports' && !isSportsChannelName(c.name) && looksLikeKidsChannel(c.group, c.name) ? 'kids' : stored;
}

export function canonicalCategory(group: string, name = ''): CanonicalCategory {
  const match = (text: string) => CATEGORY_KEYWORDS.find(([, re]) => re.test(text))?.[0];
  const fromGroup = match(fold(group));
  if (fromGroup === 'adult') return fromGroup;
  // A sports channel by name is sports wherever the provider filed it (see SPORTS_CHANNEL_NAME).
  if (name && isSportsChannelName(name)) return 'sports';
  // Cartoons are kids' channels even under a sports group or with a sports word in the name (see KIDS_MARKER).
  if (looksLikeKidsChannel(group, name)) return 'kids';
  if (fromGroup && fromGroup !== 'entertainment') return fromGroup;
  const fromName = match(fold(name));
  if (fromName && fromName !== 'entertainment') return fromName;
  return fromGroup ?? fromName ?? 'general';
}

export const CATEGORY_LABELS: Record<CanonicalCategory, string> = {
  news: 'News', sports: 'Sports', movies: 'Movies', series: 'Series', documentary: 'Documentary', kids: 'Kids',
  music: 'Music', entertainment: 'Entertainment', lifestyle: 'Lifestyle', religion: 'Faith', adult: 'Adult', general: 'General',
};

/** Localised country name for display ("PT" → "Portugal"). */
/** One Intl.DisplayNames per locale (constructing one per call is slow on TV boxes). */
const displayNames = new Map<string, Intl.DisplayNames>();

export function countryName(code: string, locale?: string): string {
  try {
    let names = displayNames.get(locale ?? '');
    if (!names) { names = new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'region' }); displayNames.set(locale ?? '', names); }
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Native emoji flag for an ISO 3166-1 alpha-2 country code. Unknown values return an empty string. */
export function countryFlagEmoji(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (!COUNTRY_CODES.has(normalized)) return '';
  return String.fromCodePoint(...[...normalized].map((char) => 0x1f1e6 + char.charCodeAt(0) - 65));
}
