import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useNavigate, useNavigationType } from 'react-router-dom';
import { Avatar, Icon, IconButton, Monogram, PillNav, type IconName } from '@nexus/ui';
import { formatShortDate, formatTime, useLocale, useT, type MessageKey } from '../i18n';
import { useParental } from '../state/parentalPin';
import { useIncognito } from '../state/incognito';
import { ProfilePanel, profileName as nameOf } from './ProfilePanel';
import { remoteLikely } from './remoteNavigation';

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

/** Phone bottom tab bar: the four sections and Sports (Settings is the header's gear, as on TV, and in the profile panel). */
export const BOTTOM_TABS: readonly ShellTab[] = [
  ...HEADER_TABS.slice(0, 4),
  { key: 'sports', label: 'shell.sports', icon: 'sports', href: '#/sports' },
];

const SECTIONS = ['home', 'live', 'cinema', 'series', 'guide', 'sports', 'settings', 'search'] as const;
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

/**
 * The app header. TV / wide screens: PIPO monogram with the time and date · pill navigation (For you, Live,
 * Movies, Series, Guide, Sports) · search, Settings and the active profile. One remote focus row
 * (`data-nav-zone="topbar"`): Left/Right across every control, Down into the screen, and Up from a screen's
 * first row (or its category column) lands on the current tab (`aria-current="page"`).
 * Phones: a compact bar (title, search, profile) on the top-level screens; the bottom tab bar navigates.
 * Search opens the search screen (`/search`, Module 7; the button is the current entry there); the avatar opens the
 * profile panel beside it, and carries a small incognito mark while incognito mode is on.
 */
export function AppHeader({ active }: { active?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const par = useParental();
  const incognito = useIncognito();
  const [panelOpen, setPanelOpen] = useState(false);
  const avatarRef = useRef<HTMLButtonElement>(null);
  const profileName = nameOf(par.profile, t);
  const tabs = HEADER_TABS.map((x) => ({ ...x, label: t(x.label) }));
  const current = HEADER_TABS.find((x) => x.key === active);
  const go = (href: string) => (e: MouseEvent) => { e.preventDefault(); navigate(href.slice(1)); };
  // Always the global search screen, whatever the screen: the search buttons inside Live, Movies and Series stay
  // scoped to their own list. Back from it (remote) puts focus on the search button again, where the viewer left.
  const search = () => { if (active !== 'search') navigate('/search'); };
  const navType = useNavigationType();
  const lastSection = useRef(active);
  useEffect(() => {
    const left = lastSection.current === 'search' && active !== 'search';
    lastSection.current = active;
    if (!left || navType !== 'POP' || !remoteLikely()) return;
    const a = document.activeElement;
    if (!a || a === document.body) document.querySelector<HTMLElement>('.app-header__search')?.focus({ preventScroll: true });
  }, [active, navType]);
  return (<>
    <header className={`nx-tv-topbar app-header${active && TOP_LEVEL.has(active) ? '' : ' app-header--sub'}`} data-nav-zone="topbar">
      <div className="app-header__start">
        <Monogram size={30} />
        <HeaderClock />
        {current && <span className="app-header__title">{t(current.label)}</span>}
      </div>
      <PillNav className="app-header__nav" items={tabs} activeKey={active} label={t('nav.tv')} onNavigate={(x) => navigate(x.href.slice(1))} />
      <div className="app-header__end">
        <IconButton icon="search" label={t('shell.search')} className="app-header__action app-header__search" onClick={search}
          aria-current={active === 'search' ? 'page' : undefined} />
        <a href="#/settings" className="app-header__action app-header__settings" aria-label={t('nav.settings')} title={t('nav.settings')}
          aria-current={active === 'settings' ? 'page' : undefined} onClick={go('#/settings')}>
          <Icon name="settings" size={22} />
        </a>
        <button ref={avatarRef} type="button" className={`app-header__profile${incognito ? ' is-incognito' : ''}`}
          aria-label={incognito ? `${t('shell.profile', { name: profileName })}, ${t('incognito.on')}` : t('shell.profile', { name: profileName })} title={profileName}
          aria-haspopup="dialog" aria-expanded={panelOpen} onClick={() => setPanelOpen(true)}>
          <Avatar name={profileName} size={32} ring />
          {incognito && <span className="app-header__incognito" aria-hidden="true"><Icon name="incognito" size={12} /></span>}
        </button>
      </div>
    </header>
    <ProfilePanel open={panelOpen} onClose={() => setPanelOpen(false)} anchor={avatarRef} />
  </>);
}
