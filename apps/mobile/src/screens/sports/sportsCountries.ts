/**
 * National teams in guide titles (Sports hub, Module 6): a country's name as Portuguese (PT and BR), Spanish and English
 * guides write it → its ISO 3166-1 code. Both sides being countries makes a match international, and the event's
 * badges draw the countries' flags (the device's own emoji flags: no download, nothing looked up). England, Scotland,
 * Wales and Northern Ireland are national teams without an ISO code: international, drawn with initials.
 */

const DATA = `
pt portugal|br brasil brazil|es espanha espana spain|fr franca francia france|de alemanha alemania germany|it italia italy
nl holanda paises baixos paises bajos netherlands holland|be belgica belgium|hr croacia croatia|ch suica suiza switzerland|at austria
pl polonia poland|cz chequia republica checa czechia czech republic|sk eslovaquia slovakia|si eslovenia slovenia|hu hungria hungary
ro romenia rumania romania|bg bulgaria|gr grecia greece|tr turquia turkey turkiye|rs servia serbia|ba bosnia bosnia e herzegovina
me montenegro|mk macedonia do norte macedonia del norte north macedonia|al albania|ua ucrania ukraine|ru russia rusia|by bielorrussia belarus
dk dinamarca denmark|se suecia sweden|no noruega norway|fi finlandia finland|is islandia iceland|ie irlanda ireland republic of ireland
ee estonia|lv letonia latvia|lt lituania lithuania|ge georgia|am armenia|az azerbaijao azerbaiyan azerbaijan|il israel|cy chipre cyprus
lu luxemburgo luxembourg|mt malta|md moldavia moldova|kz cazaquistao kazajistan kazakhstan|xk kosovo
ar argentina|uy uruguai uruguay|py paraguai paraguay|cl chile|bo bolivia|pe peru|ec equador ecuador|co colombia|ve venezuela
mx mexico|us eua usa estados unidos united states|ca canada|cr costa rica|pa panama|hn honduras|sv el salvador|gt guatemala
jm jamaica|ht haiti|cu cuba|do republica dominicana dominican republic|pr porto rico puerto rico|tt trinidad e tobago trinidad and tobago
ma marrocos marruecos morocco|dz argelia algeria|tn tunisia tunez|eg egito egipto egypt|ng nigeria|gh gana ghana|sn senegal
cm camaroes camerun cameroon|ci costa do marfim costa de marfil ivory coast|ml mali|bf burkina faso|za africa do sul sudafrica south africa
ao angola|mz mocambique mozambique|cv cabo verde cape verde|gw guine-bissau guinea-bisau guinea-bissau|st sao tome e principe
cd rd congo congo dr|ke quenia kenia kenya|et etiopia ethiopia|zm zambia|zw zimbabue zimbabwe
jp japao japon japan|kr coreia do sul corea del sur south korea|kp coreia do norte corea del norte north korea|cn china
au australia|nz nova zelandia nueva zelanda new zealand|sa arabia saudita saudi arabia|qa catar qatar|ae emirados arabes unidos emiratos arabes unidos united arab emirates
ir irao ira iran|iq iraque irak iraq|jo jordania jordan|in india|th tailandia thailand|vn vietna vietnam|id indonesia|ph filipinas philippines
uz uzbequistao uzbekistan|fj fiji|ws samoa|to tonga
`;

/** Folded name → ISO code ('' for the home nations). */
const CODES = new Map<string, string>();
for (const line of DATA.trim().split('\n')) {
  for (const entry of line.split('|')) {
    const [code, ...rest] = entry.trim().split(' ');
    // Multi-word names are written with spaces in DATA: the code is the first token, the rest is one or more names
    // glued by the parser below (each name may have several words).
    const names = rest.join(' ');
    if (code) CODES.set(names, code.toUpperCase());
  }
}
// Several names per code on one entry ("espanha espana spain"): split them, keeping the known multi-word ones whole.
const MULTI = new Set(['paises baixos', 'paises bajos', 'republica checa', 'czech republic', 'bosnia e herzegovina', 'macedonia do norte', 'macedonia del norte',
  'north macedonia', 'republic of ireland', 'estados unidos', 'united states', 'costa rica', 'el salvador', 'republica dominicana', 'dominican republic',
  'porto rico', 'puerto rico', 'trinidad e tobago', 'trinidad and tobago', 'costa do marfim', 'costa de marfil', 'ivory coast', 'burkina faso',
  'africa do sul', 'south africa', 'cabo verde', 'cape verde', 'sao tome e principe', 'rd congo', 'congo dr', 'coreia do sul', 'corea del sur',
  'south korea', 'coreia do norte', 'corea del norte', 'north korea', 'nova zelandia', 'nueva zelanda', 'new zealand', 'arabia saudita', 'saudi arabia',
  'emirados arabes unidos', 'emiratos arabes unidos', 'united arab emirates']);
for (const [joined, code] of [...CODES]) {
  CODES.delete(joined);
  let rest = joined;
  while (rest) {
    const multi = [...MULTI].find((m) => rest === m || rest.startsWith(`${m} `));
    const name = multi ?? rest.split(' ')[0]!;
    CODES.set(name, code);
    rest = rest.slice(name.length).trim();
  }
}
for (const n of ['inglaterra', 'england', 'escocia', 'scotland', 'gales', 'pais de gales', 'wales', 'irlanda do norte', 'irlanda del norte', 'northern ireland']) CODES.set(n, '');

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

/** The country a national team's name stands for (age group, gender and "Seleção" ignored): its ISO code, '' for a home nation, undefined for anything else. */
export function countryCodeOf(name: string): string | undefined {
  const n = fold(name).replace(/\b(?:sub-?|u-?)\d{2}\b|\((?:f|m|fem|masc)\)|\b(?:selecao|seleccion|feminino|feminina|femenino|femenina|women|womens|masculino|masculina|men|olimpico|olimpica)\b/g, ' ')
    .replace(/[^a-z -]/g, ' ').replace(/\s+/g, ' ').trim();
  return n ? CODES.get(n) : undefined;
}

/** The device's emoji flag of an ISO 3166-1 alpha-2 code ('' when there is none). */
export const flagEmoji = (code: string): string => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');

/** Both sides are national teams (an international match). */
export const nationalTeams = (sides: readonly string[]): boolean => sides.length === 2 && sides.every((s) => countryCodeOf(s) !== undefined);

/** The two sides' flags when both are national teams with a flag; undefined otherwise (initials, or crests). */
export function nationalFlags(sides: readonly string[]): [string, string] | undefined {
  if (!nationalTeams(sides)) return undefined;
  const flags = sides.map((s) => flagEmoji(countryCodeOf(s)!));
  return flags[0] && flags[1] ? [flags[0], flags[1]] : undefined;
}
