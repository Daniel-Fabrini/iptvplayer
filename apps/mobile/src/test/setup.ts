import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { idb } from '../storage/idb';
import { _resetSecretBox } from '../storage/secretBox';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { library } from '../state/library';
import { health } from '../state/health';
import { localeStore } from '../i18n';
import { resetParentalSession } from '../state/parentalPin';
import { organize } from '../state/organize';
import { channelPrefs } from '../state/channelPrefs';
import { reminders } from '../state/reminders';
import { mediaLists } from '../state/mediaLists';
import { _resetIncognito } from '../state/incognito';
import { reloadRecentSearches } from '../state/recentSearches';
import { resetSearchSession } from '../screens/search/searchSession';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  // Before the per-profile stores reload (they ask which profile is active: the default main profile now).
  resetParentalSession();
  library.reload();
  health.reload();
  localeStore.reload();
  organize.reload();
  channelPrefs.reload();
  reminders.replace([]);
  mediaLists.reload();
  _resetIncognito(); // a fresh app start: incognito off (it is never stored)
  reloadRecentSearches();
  resetSearchSession();
  // Every test starts with no cached parental snapshot (the reloads above read it; a test may change storage directly).
  resetParentalSession();
  window.location.hash = '';
  // Fresh, empty IndexedDB per test.
  idb._reset();
  _resetSecretBox();
  globalThis.indexedDB = new IDBFactory();
});

// jsdom lacks these browser APIs.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
}
Element.prototype.scrollIntoView ??= function () {};
Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: () => Promise.resolve() });
Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: () => {} });
Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: () => {} });
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
