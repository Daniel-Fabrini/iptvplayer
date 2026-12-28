import type { SportFilter } from './sportsModel';

/**
 * What the Sports hub remembers between visits (memory only, like Movies' view): the sport filter, "favourites only"
 * in the calendar, the day shown, and the control that opened an event's page (Back puts focus on it again).
 */
export interface SportsViewState {
  filter: SportFilter;
  favouritesOnly: boolean;
  /** Local midnight of the calendar day shown (0: today). */
  day: number;
}

let view: SportsViewState = { filter: 'all', favouritesOnly: false, day: 0 };
export const sportsView = {
  get: (): SportsViewState => view,
  set: (next: Partial<SportsViewState>) => { view = { ...view, ...next }; },
  reset: () => { view = { filter: 'all', favouritesOnly: false, day: 0 }; },
};

/** The control that opened an event's page and the hub's scroll offset then. */
let opener: { restore: string; scrollTop: number } | null = null;
export const rememberOpener = (restore: string, scrollTop: number) => { opener = { restore, scrollTop }; };
export const takeOpener = () => { const o = opener; opener = null; return o; };

/** Selector of a card or button marked with `data-restore-key`. */
export const restoreSelector = (key: string) => `[data-restore-key="${key.replace(/["\\]/g, '\\$&')}"]`;
