import { ALL, PAGE_SIZE, type RatingFilter } from '../vodModel';

/**
 * What the Movies screen looks like when the viewer comes back (from the player, the details page or another
 * tab): the category, search and filters, how many grid cards and rails were revealed, and where focus and the
 * scroll were when a title was opened. Kept for the app session only (like the rest of the view memory).
 */
export interface MoviesView {
  /** ALL, FAVOURITES, a genre, or a list (`listCategory(id)`). */
  category: string;
  query: string;
  year: number;
  rating: RatingFilter;
  /** Grid cards revealed. */
  limit: number;
  /** "All movies" as a grid (from "See all", a sort or a filter) instead of the rails. */
  browseAll: boolean;
  /** Rails rendered so far (they mount in batches as the viewer moves down). */
  railCount: number;
}

export const FIRST_RAILS = 5;
export const freshMoviesView = (): MoviesView => ({ category: ALL, query: '', year: 0, rating: '', limit: PAGE_SIZE, browseAll: false, railCount: FIRST_RAILS });

let view: MoviesView = freshMoviesView();
export const moviesView = {
  get: (): MoviesView => view,
  set(patch: Partial<MoviesView>) { view = { ...view, ...patch }; },
};

/** Where to put focus and the scroll back when a view (the catalogue, or one title's page) is shown again. */
export interface FocusMemory { scrollTop: number; restore?: string }
const focusMemory = new Map<string, FocusMemory>();
export const CATALOGUE = 'catalogue';
export const detailContext = (id: string) => `detail:${id}`;
export const rememberFocus = (context: string, memory: FocusMemory) => { focusMemory.set(context, memory); };
export const recallFocus = (context: string) => focusMemory.get(context);
export const forgetFocus = (context: string) => { focusMemory.delete(context); };

/** The selector that finds a card / control marked `data-restore-key`. */
export const restoreSelector = (key: string) => `[data-restore-key="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(key) : key}"]`;
/** The focusable control for a remembered selector: the element itself, or the first control inside it. */
export function findRestoreTarget(root: ParentNode | null | undefined, selector: string | undefined): HTMLElement | null {
  if (!root || !selector) return null;
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) return null;
  return el.matches('button, a[href], [tabindex]:not([tabindex="-1"])') ? el : el.querySelector<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])');
}

/** Forgets everything (tests). */
export function resetMoviesView() { view = freshMoviesView(); focusMemory.clear(); }
