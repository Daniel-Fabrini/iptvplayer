import { useCallback } from 'react';
import { DEFAULT_LOCALE, localeStore, pick, useLocale, type Locale, type Msg, type Vars } from './core';
import * as common from './messages/common';
import * as about from './messages/about';
import * as categories from './messages/categories';
import * as parental from './messages/parental';
import * as backup from './messages/backup';
import * as live from './messages/live';
import * as vod from './messages/vod';
import * as home from './messages/home';
import * as player from './messages/player';
import * as sources from './messages/sources';
import * as organizeMsgs from './messages/organize';
import * as remindersMsgs from './messages/reminders';
import * as pairingMsgs from './messages/pairing';
import * as tv2Msgs from './messages/tv2';
import * as tvSearchMsgs from './messages/tvSearch';
import * as licenseMsgs from './messages/license';
import * as catOrderMsgs from './messages/categoryOrder';
import * as shellMsgs from './messages/shell';
import * as moviesMsgs from './messages/movies';
import * as seriesMsgs from './messages/series';
import * as guideMsgs from './messages/guide';
import * as sportsMsgs from './messages/sports';
import * as searchScreenMsgs from './messages/searchScreen';
import * as settingsMsgs from './messages/settings';
import * as onboardingMsgs from './messages/onboarding';
import * as subtitlesMsgs from './messages/subtitles';

export * from './core';

/**
 * Message areas. To add one: create messages/<area>.ts exporting `en`, `ptPT`, `ptBR` and `es`
 * (the translations typed `Record<keyof typeof en, Msg>`), then add it to AREAS.
 */
const AREAS = [common, about, categories, parental, backup, live, vod, home, player, sources, organizeMsgs, remindersMsgs, pairingMsgs, tv2Msgs, licenseMsgs, catOrderMsgs, tvSearchMsgs, shellMsgs, moviesMsgs, seriesMsgs, guideMsgs, sportsMsgs, searchScreenMsgs, settingsMsgs, onboardingMsgs, subtitlesMsgs] as const;

type Union<T> = T extends readonly (infer A)[] ? A : never;
type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;
type EnOf<A> = A extends { en: infer E } ? E : never;
export type MessageKey = keyof UnionToIntersection<EnOf<Union<typeof AREAS>>> & string;

export const CATALOG: Record<Locale, Record<string, Msg>> = {
  en: Object.assign({}, ...AREAS.map((a) => a.en)),
  'pt-PT': Object.assign({}, ...AREAS.map((a) => a.ptPT)),
  'pt-BR': Object.assign({}, ...AREAS.map((a) => a.ptBR)),
  es: Object.assign({}, ...AREAS.map((a) => a.es)),
};

/** Translates outside React (uses the current locale). Falls back to European Portuguese (the default), then English, then the key. */
export function t(key: MessageKey, vars?: Vars, locale: Locale = localeStore.get()): string {
  const msg = CATALOG[locale][key] ?? CATALOG[DEFAULT_LOCALE][key] ?? CATALOG.en[key];
  return msg === undefined ? key : pick(msg, locale, vars);
}

/** `t` bound to the current locale; components re-render when the language changes. */
export function useT() {
  const locale = useLocale();
  return useCallback((key: MessageKey, vars?: Vars) => t(key, vars, locale), [locale]);
}
