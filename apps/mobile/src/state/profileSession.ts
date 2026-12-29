import { deleteProfile, switchProfile, type SwitchResult } from './parentalPin';
import { endIncognito } from './incognito';
import { clearRecentSearches } from './recentSearches';
import { activeProfileId, profileChanged, removeProfileData } from './profileScope';
import { resetSearchSession } from '../screens/search/searchSession';

/**
 * Profile changes as the UI makes them (profile panel, Parental settings). The rules themselves — moving into a
 * child profile is free, leaving one (or the fail-closed state) for an adult profile needs the PIN through the
 * attempt limiter — stay entirely in `switchProfile` (state/parentalPin.ts), unchanged. On top of a successful
 * switch nothing of the previous profile's session carries over: incognito ends (its memory is discarded), the
 * search screen starts from scratch (query, category, person, focus), and every per-profile store
 * (state/profileScope.ts: favourites, history, progress, lists, reminders, follows, track memory) re-reads the new
 * profile's data — the shell's reminder alarms become the new profile's.
 *
 * Native player events (progress, zapping times, track choices) are not drained from here: the Android shell
 * pushes its queue into the page itself when the app comes back from the native player (and when the page loads),
 * before the profile menu can be used, and each event is recorded for the profile active when it arrives. An event
 * the page could not take then is re-sent on the next resume / page load, so it is recorded for the profile active
 * at that moment.
 */
export async function switchToProfile(id: string, pin?: string): Promise<SwitchResult> {
  const r = await switchProfile(id, pin);
  if (r.ok) { endIncognito(); resetSearchSession(); profileChanged(); }
  return r;
}

/**
 * Deletes a profile (rules in `deleteProfile`) with everything it kept on this device: its recent searches and its
 * per-profile data (favourites, history, progress, lists, reminders, follows, track memory). If it was the active
 * one, the profile that takes over starts clean too (the search state is per profile; incognito follows the active
 * profile, see `isIncognito`) and its own data is loaded.
 */
export function removeProfile(id: string): void {
  const before = activeProfileId();
  deleteProfile(id);
  clearRecentSearches(id);
  removeProfileData(id);
  // Another profile took over: load its data (deleting a profile that was not active leaves the session as it is).
  if (activeProfileId() !== before) profileChanged();
}
