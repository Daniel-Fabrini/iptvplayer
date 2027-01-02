import { useMemo, type ReactNode } from 'react';
import { UiStringsProvider, type UiStrings } from '@nexus/ui';
import { useT } from './index';

/** Gives the design-system components their words in the UI language. */
export function LocalizedUi({ children }: { children: ReactNode }) {
  const t = useT();
  const value = useMemo<UiStrings>(() => ({
    retry: t('common.retry'),
    close: t('common.close'),
    clearSearch: t('common.clearSearch'),
    progress: t('common.progress'),
    watched: t('ui.watched'),
    programmeProgress: t('ui.programmeProgress'),
    mainNavigation: t('nav.main'),
    unavailableLastTime: t('ui.unavailableLastTime'),
    unavailable: t('ui.unavailable'),
    nowPlaying: (title) => t('ui.nowPlaying', { title }),
    upNext: (title) => t('ui.upNext', { title }),
    lock: (name) => t('ui.lock', { name }),
    unlock: (name) => t('ui.unlock', { name }),
    addFavorite: (name) => t('ui.addFavorite', { name }),
    removeFavorite: (name) => t('ui.removeFavorite', { name }),
  }), [t]);
  return <UiStringsProvider value={value}>{children}</UiStringsProvider>;
}
