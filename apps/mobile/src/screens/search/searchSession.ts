import { onIncognitoEnd } from '../../state/incognito';
import { onProfileChange } from '../../state/profileScope';
import { moviesView, seriesView } from '../movies/moviesView';

/**
 * What the search screen shows when the viewer comes back to it (Back from a title, a channel or a person): the
 * query, the category chip, the person whose titles are open and the result that had focus. Memory only, and
 * owned by one viewer profile: a profile switch (state/profileSession.ts) or another profile reading it starts
 * from scratch, so nothing typed in one profile shows up in another. Everything typed while incognito is
 * discarded when incognito ends, here and in the Movies / Series catalogues' own searches.
 */
export type SearchCategory = 'all' | 'channel' | 'movie' | 'series' | 'person' | 'programme';

export interface SearchSessionState {
  profileId: string;
  query: string;
  category: SearchCategory;
  /** The person whose titles are shown (opened from a people result), if any. */
  person: string | null;
  /** `data-search-key` of the result focused last (focus goes back to it). */
  focus: string | null;
}

const fresh = (profileId: string): SearchSessionState => ({ profileId, query: '', category: 'all', person: null, focus: null });

let session: SearchSessionState | null = null;

/** The remembered state for this profile (a fresh one when it belonged to another profile or was reset). */
export function readSearchSession(profileId: string): SearchSessionState {
  return session && session.profileId === profileId ? session : fresh(profileId);
}

/** Saves part of the state for this profile (a state of another profile is replaced, never merged). */
export function writeSearchSession(profileId: string, patch: Partial<Omit<SearchSessionState, 'profileId'>>): void {
  session = { ...readSearchSession(profileId), ...patch, profileId };
}

/** Forgets everything (profile switch, incognito ended). */
export function resetSearchSession(): void { session = null; }

onIncognitoEnd(() => { resetSearchSession(); moviesView.reset(); seriesView.reset(); });
// A profile switch (state/profileSession.ts also resets the search session): the catalogues' own searches and
// filters start from scratch for the next profile too.
onProfileChange(() => { moviesView.reset(); seriesView.reset(); });
