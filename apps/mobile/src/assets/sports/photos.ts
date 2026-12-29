/**
 * Sports photographs (CREDITS.md): one per discipline, bundled (Vite fingerprints them), drawn behind an event's card
 * and hero only when the guide has no image of its own. They are plain URLs: the browser fetches one only when a card
 * or hero that shows it is rendered (lazily, see SportArt) — never at start-up.
 */
import football from './football.webp';
import basketball from './basketball.webp';
import motorsport from './motorsport.webp';
import combat from './combat.webp';
import tennis from './tennis.webp';
import volleyball from './volleyball.webp';
import other from './other.webp';
import type { Discipline } from '../../screens/sports/sportsModel';

/**
 * The photograph of each discipline. Seven are bundled (CREDITS.md); every other sport — futsal, handball, hockey,
 * beach volleyball (the volleyball photo is an indoor hall)… — uses the neutral "other" one (an athletics track) rather
 * than another sport's picture: a stadium behind a volleyball match was exactly the device test's complaint.
 */
export const SPORT_PHOTOS: Record<Discipline, string> = {
  football, basketball, volleyball, motorsport, combat, tennis, other,
  futsal: other, beachvolleyball: other, handball: other, americanfootball: other, icehockey: other, rollerhockey: other,
  baseball: other, rugby: other, golf: other, cycling: other, athletics: other, swimming: other, esports: other,
};

export interface PhotoCredit { discipline: Discipline; author: string; licence: string; source: string }

/** Credits shown in Settings → Sobre (the CC BY ones must be credited; the CC0 one is listed too). */
export const SPORT_PHOTO_CREDITS: readonly PhotoCredit[] = [
  { discipline: 'football', author: 'martha_chapa95', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'basketball', author: 'Dejan Krsmanovic', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'volleyball', author: 'Bugeater', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'motorsport', author: '35mmMan', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'combat', author: 'Richard Presley', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'tennis', author: 'dcJohn', licence: 'CC BY 2.0', source: 'Flickr' },
  { discipline: 'other', author: 'Roy Harryman', licence: 'CC0 1.0', source: 'Flickr' },
];
