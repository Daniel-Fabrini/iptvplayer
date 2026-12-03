/**
 * Links a match to channels in the viewer's own playlists, without guessing.
 *
 * Evidence accepted: a programme in that channel's guide that overlaps kick-off and whose title
 * (or subtitle/description) names BOTH teams. A channel called "Sport TV 1" with no such programme
 * is never linked: a sports channel shows many things, and rights differ by country. Manual links
 * made by the viewer are kept by the app and shown as such.
 */
import type { Channel, Programme } from './types';
import type { SportsMatch, SportsTeam } from './sports';

export interface GuideLookup {
  /** Programmes of a guide channel overlapping [from, to). */
  range(channelId: string | undefined, from: number, to: number): Programme[];
}

export interface BroadcastLink {
  channel: Channel;
  /** The guide programme that names both teams. */
  programme: Programme;
}

/** Words that clubs carry in some listings but not others ("FC Porto" / "Porto"). */
const NOISE = new Set(['fc', 'cf', 'sc', 'sl', 'cd', 'ac', 'afc', 'ssc', 'as', 'us', 'rc', 'rcd', 'ud', 'sd', 'cp', 'club', 'clube', 'de', 'do', 'da', 'futebol', 'football', 'calcio', 'sad', 'sv', 'vfb', 'vfl', 'tsg', 'bv', 'fk', 'sk', 'ec', 'se', 'cr', 'the']);

/** Common alternative names (normalised). Only additions: the provider's own names are always used. */
const ALIASES: Record<string, string[]> = {
  'manchester united': ['man united', 'man utd'],
  'manchester city': ['man city'],
  'tottenham hotspur': ['tottenham', 'spurs'],
  'wolverhampton wanderers': ['wolves'],
  'brighton hove albion': ['brighton'],
  'paris saint germain': ['psg', 'paris sg'],
  'internazionale milano': ['inter', 'inter milan'],
  'inter': ['internazionale'],
  'milan': ['ac milan'],
  'bayern munchen': ['bayern', 'bayern munich'],
  'borussia dortmund': ['dortmund', 'bvb'],
  'borussia monchengladbach': ['gladbach', 'monchengladbach'],
  'atletico madrid': ['atletico de madrid', 'atleti'],
  'sporting': ['sporting cp', 'sporting lisboa'],
  'benfica': ['sl benfica'],
  'porto': ['fc porto'],
  'braga': ['sc braga', 'sporting braga'],
  'vitoria guimaraes': ['vitoria sc', 'guimaraes'],
  'athletico paranaense': ['athletico pr'],
  'atletico mineiro': ['atletico mg', 'galo'],
  'sao paulo': ['spfc'],
  'vasco da gama': ['vasco'],
};

/** Lower case, no accents or punctuation, single spaces. */
export function normalizeText(s: string): string {
  return ` ${s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

const core = (s: string) => normalizeText(s).trim().split(' ').filter((w) => w && !NOISE.has(w)).join(' ');

/** Names a team may appear under in a guide: its names without club prefixes, plus known aliases. */
export function teamNames(team: SportsTeam): string[] {
  const out = new Set<string>();
  for (const n of [team.name, team.short]) {
    if (!n) continue;
    const c = core(n);
    // Single short words ("Inter", "Roma") are fine; 1–2 letter tokens would match anything.
    if (c.length >= 3) out.add(c);
    for (const a of ALIASES[c] ?? []) out.add(core(a));
  }
  for (const [k, list] of Object.entries(ALIASES)) if (list.some((a) => out.has(core(a)))) out.add(k);
  return [...out].filter((n) => n.length >= 3);
}

const mentions = (text: string, names: readonly string[]) => names.some((n) => text.includes(` ${n} `));

/** True when the programme's text names both teams. */
export function programmeNamesMatch(p: Programme, match: SportsMatch): boolean {
  const text = normalizeText([p.title, p.subtitle ?? '', p.description ?? ''].join(' '));
  const home = teamNames(match.home), away = teamNames(match.away);
  return home.length > 0 && away.length > 0 && mentions(text, home) && mentions(text, away);
}

/**
 * Channels whose guide shows this match around kick-off (from 30 min before to 2 h 30 after,
 * covering pre-match shows and extra time). One link per channel, earliest programme first.
 */
export function findBroadcasts(match: SportsMatch, channels: readonly Channel[], guide: GuideLookup | undefined): BroadcastLink[] {
  if (!guide || !match.home.name || !match.away.name) return [];
  const from = match.start - 30 * 60_000, to = match.start + 150 * 60_000;
  const out: BroadcastLink[] = [];
  for (const channel of channels) {
    if (!channel.epgId) continue;
    const p = guide.range(channel.epgId, from, to).find((x) => x.stop > match.start - 15 * 60_000 && programmeNamesMatch(x, match));
    if (p) out.push({ channel, programme: p });
  }
  return out.sort((a, b) => a.programme.start - b.programme.start || a.channel.name.localeCompare(b.channel.name));
}
