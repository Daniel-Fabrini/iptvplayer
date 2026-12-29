/**
 * Team names as guides and Wikidata write them, reduced to one matching key (Sports hub, Module 6): the same key for
 * "FC Porto" / "Porto", "São Paulo FC" / "São Paulo", "Sporting CP" / "Sporting", "Clube de Regatas do Flamengo" /
 * "Flamengo"; common short forms expanded ("Man. City" = "Manchester City", "Man Utd" = "Manchester United", "Atl.
 * Mineiro" = "Atlético Mineiro", "PSG" = "Paris Saint-Germain", "St. Pauli" = "Saint Pauli"); and a Brazilian state
 * however written ("Atlético-MG" = "Atlético (MG)" = "Atlético/MG" = "Atlético Mineiro" = "Clube Atlético Mineiro").
 * Used to merge the airings of one match, to match follows, and to compare a guide's name with Wikidata's labels.
 * Pure text work: no list of clubs.
 */

/** Club-type words that are not part of a team's name for matching (pt / es / en / it / de abbreviations). */
export const TEAM_CLUB_WORDS: ReadonlySet<string> = new Set([
  'fc', 'sc', 'cf', 'sad', 'saf', 'afc', 'cfc', 'ac', 'cd', 'ud', 'sl', 'fk', 'sk', 'sv', 'bk', 'ssc', 'as', 'rc', 'cp', 'ec', 'cr', 'ca', 'cs',
  'gd', 'sd', 'rcd', 'us', 'bc', 'kk', 'vfb', 'vfl', 'tsg', 'fsv', 'sfc',
  'club', 'clube', 'futebol', 'football', 'calcio', 'futbol', 'esporte', 'esportes', 'esportivo', 'esportiva', 'sociedade', 'associacao', 'regatas',
]);

/** Brazilian states (UF) as a suffix: "Atlético-MG", "América (MG)", "Botafogo/SP". */
const UF = 'ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to';
const UF_SUFFIX = new RegExp(`(?:\\s*[-/]\\s*|\\s*\\(\\s*)(${UF})\\s*\\)?\\s*$`, 'i');
/** Written with a space only ("Atlético MG"): only these, in capitals (others are words or club abbreviations: SC, ES…). */
const UF_SPACED = /\s(MG|GO|PR|SP|RJ|RS|PB|PE|BA|CE|RN)\s*$/;
/** "Atlético Mineiro" is "Atlético-MG": the state's adjective as the last word of a longer name. */
const DEMONYM: Readonly<Record<string, string>> = {
  mineiro: 'mg', goianiense: 'go', paranaense: 'pr', gaucho: 'rs', catarinense: 'sc', baiano: 'ba', pernambucano: 'pe', cearense: 'ce',
  potiguar: 'rn', paraibano: 'pb', sergipano: 'se', alagoano: 'al', maranhense: 'ma', piauiense: 'pi', amazonense: 'am', paraense: 'pa',
  capixaba: 'es', tocantinense: 'to', rondoniense: 'ro', acreano: 'ac', amapaense: 'ap', roraimense: 'rr',
};
const JOINER = /^(?:do|da|de|del|dos|das|di)$/;
/** At the end of a name, "e" / "y" / "and" / "of" are left over from a club-type phrase ("de Futebol e Regatas"). */
const TAIL_JOINER = /^(?:do|da|de|del|dos|das|di|e|y|and|of)$/;

/** Lower case, no accents, no punctuation, single spaces. */
const words = (s: string): string[] => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

/** Short forms written for long names. */
function expand(w: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!, next = w[i + 1];
    if (x === 'atl' || x === 'athletico') out.push('atletico');
    else if (x === 'man' && (next === 'city' || next === 'utd' || next === 'united')) out.push('manchester');
    else if (x === 'utd') out.push('united');
    else if (x === 'psg') out.push('paris', 'saint', 'germain');
    else if (x === 'paris' && next === 'sg') { out.push('paris', 'saint', 'germain'); i++; }
    else if (x === 'st' && next) out.push('saint');
    else if (x === 'sheff') out.push('sheffield');
    else if (x === 'nottm') out.push('nottingham');
    else out.push(x);
  }
  return out;
}

/**
 * The matching key of a team's name (see the file's note). An athlete's name goes through the same steps (they
 * change nothing in a person's name but case and accents).
 */
export function teamNameKey(name: string): string {
  // "F.C." / "S.A.D." first lose their dots, so they read as the words "fc" / "sad"; "Atl." reads as "atl".
  let s = name.replace(/\b(\p{L})\.(?=\p{L}\.)/gu, '$1').replace(/\b(\p{L}{1,3})\.(?=\s|$|-)/gu, '$1').trim();
  let uf = '';
  const m = UF_SUFFIX.exec(s) ?? UF_SPACED.exec(s);
  if (m && m.index > 0) { uf = m[1]!.toLowerCase(); s = s.slice(0, m.index); }
  let w = expand(words(s));
  if (!uf && w.length >= 2 && DEMONYM[w[w.length - 1]!]) { uf = DEMONYM[w[w.length - 1]!]!; w = w.slice(0, -1); }
  const kept = w.filter((x) => !TEAM_CLUB_WORDS.has(x));
  // A name made only of such words ("SC") keeps them; joiners left at the edges go ("Clube de Regatas do Flamengo").
  const out = kept.length ? kept : w;
  while (out.length > 1 && JOINER.test(out[0]!)) out.shift();
  while (out.length > 1 && TAIL_JOINER.test(out[out.length - 1]!)) out.pop();
  if (uf && out.length) out.push(uf);
  return out.join(' ');
}

const UF_NAME: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(DEMONYM).map(([adj, uf]) => [uf, adj]));

/**
 * Other ways to search a team's name in Wikidata when the guide's spelling finds nothing: the long form of a short one
 * ("Man. City" → "Manchester City", "Atlético-MG" → "Atlético Mineiro", "PSG" → "Paris Saint-Germain"). Empty when the
 * name has no other form. Only text derived from the guide's own name.
 */
export function teamSearchNames(name: string): string[] {
  const out: string[] = [];
  const add = (s: string) => { const t = s.replace(/\s+/g, ' ').trim(); if (t && t !== name.trim() && !out.includes(t)) out.push(t); };
  let s = name.trim();
  const m = UF_SUFFIX.exec(s) ?? UF_SPACED.exec(s);
  if (m && m.index > 0) {
    const adj = UF_NAME[m[1]!.toLowerCase()];
    s = s.slice(0, m.index).trim();
    if (adj) add(`${s} ${adj.charAt(0).toUpperCase()}${adj.slice(1)}`);
  }
  const long = s.replace(/^Atl\.?\s/i, 'Atlético ').replace(/^Man\.?\s+(City|Utd|United)\b/i, (_, x: string) => `Manchester ${/^utd$/i.test(x) ? 'United' : x}`)
    .replace(/\bUtd\b\.?/i, 'United').replace(/^PSG$/i, 'Paris Saint-Germain').replace(/^St\.?\s/i, 'Saint ');
  if (long !== s) add(long);
  return out;
}
