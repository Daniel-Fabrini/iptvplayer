import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Icon, IconButton, Monogram, PillNav, type IconName } from '@nexus/ui';
import { useChannels, useEpg, useMedia } from '../data/DataContext';
import { formatShortDate, formatTime, useLocale, useT, type MessageKey } from '../i18n';
import { MAIN_PROFILE_ID, useParental } from '../state/parentalPin';
import { isAdultMedia } from '../screens/vodModel';
import { GlobalSearch } from './GlobalSearch';
import { useNow } from './common';

export interface ShellTab { key: string; label: MessageKey; icon: IconName; href: string; iconOnly?: boolean }

/** App header (TV / wide screens): four text tabs, then Guide and Sports as icon tabs. */
export const HEADER_TABS: readonly ShellTab[] = [
  { key: 'home', label: 'shell.forYou', icon: 'home', href: '#/home' },
  { key: 'live', label: 'shell.live', icon: 'live', href: '#/live' },
  { key: 'cinema', label: 'shell.movies', icon: 'cinema', href: '#/cinema' },
  { key: 'series', label: 'shell.series', icon: 'grid', href: '#/series' },
  { key: 'guide', label: 'shell.guide', icon: 'guide', href: '#/guide', iconOnly: true },
  { key: 'sports', label: 'shell.sports', icon: 'sports', href: '#/sports', iconOnly: true },
];

/** Phone bottom tab bar: the four sections and Settings. */
export const BOTTOM_TABS: readonly ShellTab[] = [
  ...HEADER_TABS.slice(0, 4),
  { key: 'settings', label: 'nav.settings', icon: 'settings', href: '#/settings' },
];

const SECTIONS = ['home', 'live', 'cinema', 'series', 'guide', 'sports', 'settings'] as const;
/** Top-level screens: on phones the compact header (title, search, profile) is shown only there. */
const TOP_LEVEL = new Set(['home', 'live', 'cinema', 'series', 'guide', 'sports']);

/** The section a route belongs to (its tab), e.g. /settings/about → settings; sources live under Settings. */
export function sectionOf(pathname: string): string | undefined {
  const key = SECTIONS.find((k) => pathname === `/${k}` || pathname.startsWith(`/${k}/`));
  return key ?? (pathname === '/sources' || pathname.startsWith('/sources/') ? 'settings' : undefined);
}

/** Current time, re-rendered on every minute boundary (and at once when the app comes back to the foreground). */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const schedule = () => {
      id = setTimeout(() => { setNow(Date.now()); schedule(); }, 60_000 - (Date.now() % 60_000) + 20);
    };
    schedule();
    const onVisible = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); clearTimeout(id); schedule(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(id); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  return now;
}

/** "12:14 · dom., 28 dez": localized, tabular digits, updated every minute (its own component: only it re-renders). */
export function HeaderClock() {
  const locale = useLocale();
  const t = useT();
  const now = useMinuteClock();
  return (
    <time className="app-clock" dateTime={new Date(now).toISOString()} title={t('shell.clock')}>
      <span className="app-clock__time">{formatTime(now, locale)}</span>
      <span className="app-clock__sep" aria-hidden="true">·</span>
      <span className="app-clock__date">{formatShortDate(now, locale)}</span>
    </time>
  );
}

/** The global search (channels, films, series and programmes), the same on every screen. */
function LibrarySearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const channels = useChannels();
  const epg = useEpg();
  const media = useMedia();
  const par = useParental();
  const now = useNow();
  const [query, setQuery] = useState('');
  const visible = useMemo(() => (channels.data ?? []).filter((c) => !par.restricted(c)), [channels.data, par]);
  const catalogue = useMemo(() => (media.data ?? []).filter((m) => par.adultUnlocked || !isAdultMedia(m)), [media.data, par.adultUnlocked]);
  return <GlobalSearch open={open} onClose={() => { setQuery(''); onClose(); }} query={query} onQuery={setQuery} channels={visible} epg={epg.data} media={catalogue} now={now} />;
}

/**
 * The app header. TV / wide screens: PIPO monogram with the time and date · pill navigation (For you, Live,
 * Movies, Series, Guide, Sports) · search, Settings and the active profile. One remote focus row
 * (`data-nav-zone="topbar"`): Left/Right across every control, Down into the screen, and Up from a screen's
 * first row (or its category column) lands on the current tab (`aria-current="page"`).
 * Phones: a compact bar (title, search, profile) on the top-level screens; the bottom tab bar navigates.
 */
export function AppHeader({ active }: { active?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchUsed, setSearchUsed] = useState(false);
  const profile = par.profile;
  const profileName = profile.id === MAIN_PROFILE_ID && !profile.name ? t('parental.mainProfile') : profile.name || t('parental.childNameDefault');
  const tabs = HEADER_TABS.map((x) => ({ ...x, label: t(x.label) }));
  const current = HEADER_TABS.find((x) => x.key === active);
  const go = (href: string) => (e: MouseEvent) => { e.preventDefault(); navigate(href.slice(1)); };
  // Always the global search (channels, films and series together), whatever the screen: the search
  // buttons inside Live, Movies and Series stay scoped to their own list.
  const search = () => { setSearchUsed(true); setSearchOpen(true); };
  return (<>
    <header className={`nx-tv-topbar app-header${active && TOP_LEVEL.has(active) ? '' : ' app-header--sub'}`} data-nav-zone="topbar">
      <div className="app-header__start">
        <Monogram size={30} />
        <HeaderClock />
        {current && <span className="app-header__title">{t(current.label)}</span>}
      </div>
      <PillNav className="app-header__nav" items={tabs} activeKey={active} label={t('nav.tv')} onNavigate={(x) => navigate(x.href.slice(1))} />
      <div className="app-header__end">
        <IconButton icon="search" label={t('shell.search')} className="app-header__action" onClick={search} />
        <a href="#/settings" className="app-header__action app-header__settings" aria-label={t('nav.settings')} title={t('nav.settings')}
          aria-current={active === 'settings' ? 'page' : undefined} onClick={go('#/settings')}>
          <Icon name="settings" size={22} />
        </a>
        <a href="#/settings/parental" className="app-header__profile" aria-label={t('shell.profile', { name: profileName })} title={profileName}
          onClick={go('#/settings/parental')}>
          <Avatar name={profileName} size={32} ring />
        </a>
      </div>
    </header>
    {searchUsed && <LibrarySearch open={searchOpen} onClose={() => setSearchOpen(false)} />}
  </>);
}
