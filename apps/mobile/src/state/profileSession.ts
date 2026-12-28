import { deleteProfile, switchProfile, type SwitchResult } from './parentalPin';
import { endIncognito } from './incognito';
import { clearRecentSearches } from './recentSearches';
import { resetSearchSession } from '../screens/search/searchSession';

/**
 * Profile changes as the UI makes them (profile panel, Parental settings). The rules themselves — moving into a
 * child profile is free, leaving one (or the fail-closed state) for an adult profile needs the PIN through the
 * attempt limiter — stay entirely in `switchProfile` (state/parentalPin.ts), unchanged. On top of a successful
 * switch nothing of the previous profile's session carries over: incognito ends (its memory is discarded) and
 * the search screen starts from scratch (query, category, person, focus).
 */
export async function switchToProfile(id: string, pin?: string): Promise<SwitchResult> {
  const r = await switchProfile(id, pin);
  if (r.ok) { endIncognito(); resetSearchSession(); }
  return r;
}

/**
 * Deletes a profile (rules in `deleteProfile`) and the recent searches it had on this device. If it was the active
 * one, the profile that takes over starts clean too (the search state is per profile; incognito follows the active
 * profile, see `isIncognito`).
 */
export function removeProfile(id: string): void {
  deleteProfile(id);
  clearRecentSearches(id);
}
