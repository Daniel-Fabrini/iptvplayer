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
import { matchdaySettings } from '../matchday/settings';
import { matchdayStore } from '../matchday/store';
import { inbox } from '../matchday/inbox';
import { timeZoneStore } from '../matchday/timezone';

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  library.reload();
  health.reload();
  localeStore.reload();
  resetParentalSession();
  matchdaySettings.reload(); // also resets the Matchday service
  matchdayStore.reload();
  inbox.reload();
  timeZoneStore.reload();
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
