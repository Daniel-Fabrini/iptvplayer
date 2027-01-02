import { createContext, useContext, type ReactNode } from 'react';

/**
 * Words the design-system components need (button labels, accessible names). The app provides them
 * in the UI language with <UiStringsProvider>; the defaults are English.
 */
export interface UiStrings {
  retry: string;
  close: string;
  clearSearch: string;
  progress: string;
  watched: string;
  programmeProgress: string;
  mainNavigation: string;
  /** ", unavailable last time" suffix of a channel row's accessible name. */
  unavailableLastTime: string;
  /** Short "Unavailable" tag of a channel row whose stream failed the last time. */
  unavailable: string;
  nowPlaying: (title: string) => string;
  /** "Next: {title}" line under a channel's current programme. */
  upNext: (title: string) => string;
  lock: (name: string) => string;
  unlock: (name: string) => string;
  addFavorite: (name: string) => string;
  removeFavorite: (name: string) => string;
}

export const DEFAULT_UI_STRINGS: UiStrings = {
  retry: 'Try again',
  close: 'Close',
  clearSearch: 'Clear search',
  progress: 'Progress',
  watched: 'Watched',
  programmeProgress: 'Programme progress',
  mainNavigation: 'Main',
  unavailableLastTime: 'unavailable last time',
  unavailable: 'Unavailable',
  nowPlaying: (title) => `now: ${title}`,
  upNext: (title) => `Next: ${title}`,
  lock: (name) => `Lock ${name}`,
  unlock: (name) => `Unlock ${name}`,
  addFavorite: (name) => `Add ${name} to favorites`,
  removeFavorite: (name) => `Remove ${name} from favorites`,
};

const Ctx = createContext<UiStrings>(DEFAULT_UI_STRINGS);
export function UiStringsProvider({ value, children }: { value: UiStrings; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useUiStrings = (): UiStrings => useContext(Ctx);
