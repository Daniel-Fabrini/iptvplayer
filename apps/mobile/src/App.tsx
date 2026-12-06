import { useEffect, useLayoutEffect, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useNavigationType, type RouteObject } from 'react-router-dom';
import { Icon, Monogram, Spinner, TabBar, Wordmark, type TabItem } from '@nexus/ui';
import { Splash } from './screens/Splash';
import { Home } from './screens/Home';
import { Welcome } from './screens/Welcome';
import { LiveTv } from './screens/LiveTv';
import { Cinema } from './screens/Cinema';
import { Series } from './screens/Series';
import { Sources } from './screens/Sources';
import { AddSource } from './screens/AddSource';
import { PairPhone } from './screens/PairPhone';
import { SourceDetail } from './screens/SourceDetail';
import { UpdateSettings } from './screens/UpdateSettings';
import { ManageChannels } from './screens/ManageChannels';
import { SourcePicker } from './screens/SourcePicker';
import { EpgMapping } from './screens/EpgMapping';
import { Diagnostics } from './screens/Diagnostics';
import { Settings } from './screens/Settings';
import { About } from './screens/About';
import { ParentalSettings } from './screens/ParentalSettings';
import { Backup } from './screens/Backup';
import { PlayerSettings } from './screens/PlayerSettings';
import { Organize } from './screens/Organize';
import { CustomGroupEditor, CustomGroups } from './screens/CustomGroups';
import { GroupRules } from './screens/GroupRules';
import { Cleanup } from './screens/Cleanup';
import { Reminders } from './screens/Reminders';
import { ReminderAgent } from './layout/ReminderAgent';
import { useT, type MessageKey } from './i18n';
import { LicenseGate } from './layout/License';
import { installRemoteNavigation, remoteRouteChanged } from './layout/remoteNavigation';

export const TABS: readonly (Omit<TabItem, 'label'> & { label: MessageKey })[] = [
  { key: 'home', label: 'nav.home', icon: 'home', href: '#/home' },
  { key: 'live', label: 'nav.live', icon: 'live', href: '#/live' },
  { key: 'cinema', label: 'nav.cinema', icon: 'cinema', href: '#/cinema' },
  { key: 'series', label: 'nav.series', icon: 'grid', href: '#/series' },
  { key: 'settings', label: 'nav.settings', icon: 'settings', href: '#/settings' },
];

/** Scroll offset of `<main>` per history entry (survives the player, which is outside the shell). */
const scrollMemory = new Map<string, number>();

function AppShell() {
  const navigate = useNavigate();
  const t = useT();
  const location = useLocation();
  const { pathname } = location;
  const active = TABS.find((x) => pathname.startsWith(`/${x.key}`))?.key ?? (pathname.startsWith('/sources') ? 'settings' : undefined);
  const tabs = TABS.map((x) => ({ ...x, label: t(x.label) }));
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => (mainRef.current ? installRemoteNavigation(mainRef.current) : undefined), []);
  const navType = useNavigationType();
  // Scroll position per history entry: Back restores it, any other navigation to a screen starts at the
  // top (the content area is shared by every route, so an offset must never carry over between screens).
  // Changes of the query only (a detail sheet opening over a grid) keep the position.
  const entry = useRef(location.key);
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const save = () => scrollMemory.set(entry.current, main.scrollTop);
    main.addEventListener('scroll', save, { passive: true });
    return () => main.removeEventListener('scroll', save);
  }, []);
  const lastPath = useRef<string | null>(null);
  useLayoutEffect(() => {
    const main = mainRef.current;
    entry.current = location.key;
    if (!main) return;
    if (lastPath.current === pathname) { // same screen, new query: keep the position
      if (!scrollMemory.has(location.key)) scrollMemory.set(location.key, main.scrollTop);
      return;
    }
    lastPath.current = pathname;
    const target = navType === 'POP' ? scrollMemory.get(location.key) ?? 0 : 0;
    main.scrollTop = target;
    scrollMemory.set(location.key, target);
    if (!target) return;
    // The screen may still be loading its data: try again once it has had time to render.
    const ids = [80, 400].map((ms) => window.setTimeout(() => { if (Math.abs(main.scrollTop - target) > 2) main.scrollTop = target; }, ms));
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Remote: initial focus on the new screen (its primary control), or the restored one after Back.
  useEffect(() => {
    // Retried while the screen's data loads, so the primary control (e.g. Home's Play) can take over.
    const ids = [60, 600, 1500].map((ms) => window.setTimeout(() => remoteRouteChanged(location.hash || pathname, navType === 'POP'), ms));
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [pathname, navType]);
  return (
    <div className="shell">
      <header className="nx-tv-topbar" data-nav-zone="topbar">
        <a className="nx-tv-brand" href="#/home" aria-label={t('nav.brandHome')} onClick={(e) => { e.preventDefault(); navigate('/home'); }}>
          <Monogram size={34} /><Wordmark size={16} />
        </a>
        <nav className="nx-tv-nav" aria-label={t('nav.tv')}>
          {tabs.map((item) => (
            <a key={item.key} href={item.href} className={`nx-tv-nav__item${active === item.key ? ' is-active' : ''}`}
              aria-current={active === item.key ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); navigate(item.href.slice(1)); }}>
              <Icon name={item.icon} size={19} /><span>{item.label}</span>
            </a>
          ))}
        </nav>
      </header>
      <main className="shell__content" id="main" ref={mainRef} data-nav-zone="main">
        <LicenseGate />
      </main>
      <ReminderAgent />
      <TabBar items={tabs} activeKey={active} onNavigate={(x) => navigate(x.href.slice(1))} />
    </div>
  );
}

export const routes: RouteObject[] = [
  { path: '/', element: <Splash /> },
  {
    element: <AppShell />,
    children: [
      { path: '/home', element: <Home /> },
      { path: '/welcome', element: <Welcome /> },
      { path: '/live', element: <LiveTv /> },
      { path: '/cinema', element: <Cinema /> },
      { path: '/series', element: <Series /> },
      { path: '/settings', element: <Settings /> },
      { path: '/settings/about', element: <About /> },
      { path: '/settings/parental', element: <ParentalSettings /> },
      { path: '/settings/backup', element: <Backup /> },
      { path: '/settings/player', element: <PlayerSettings /> },
      { path: '/settings/organize', element: <Organize /> },
      { path: '/settings/reminders', element: <Reminders /> },
      { path: '/settings/organize/groups', element: <CustomGroups /> },
      { path: '/settings/organize/groups/:gid', element: <CustomGroupEditor /> },
      { path: '/settings/organize/rules', element: <GroupRules /> },
      { path: '/settings/organize/cleanup', element: <Cleanup /> },
      { path: '/sources', element: <Sources /> },
      { path: '/sources/new', element: <AddSource /> },
      { path: '/sources/pair', element: <PairPhone /> },
      { path: '/sources/:id', element: <SourceDetail /> },
      { path: '/settings/updates', element: <UpdateSettings /> },
      { path: '/sources/:id/manage', element: <ManageChannels /> },
      { path: '/sources/:id/epg', element: <EpgMapping /> },
      { path: '/sources/:id/diagnostics', element: <Diagnostics /> },
      { path: '/settings/diagnostics', element: <SourcePicker tool="diagnostics" title="diag.title" prompt="diag.pick" includeDemo={false} /> },
      { path: '/settings/channels', element: <SourcePicker tool="manage" title="manage.title" prompt="manage.pick" includeDemo /> },
    ],
  },
  // Lazy: keeps hls.js (~400 kB) out of the initial bundle.
  // The player is outside the shell: the same licence gate applies (paywall once a production trial is over).
  {
    element: <LicenseGate />,
    children: [{
      path: '/player/:kind/:id',
      hydrateFallbackElement: <div className="player player--center"><Spinner size={40} /></div>,
      lazy: () => import('./player/PlayerScreen').then((m) => ({ Component: m.PlayerScreen })),
    }],
  },
  // Design-system gallery: development builds only (not part of the shipped app).
  ...(import.meta.env.DEV ? [{ path: '/components', lazy: () => import('./screens/ComponentGallery').then((m) => ({ Component: m.ComponentGallery })) }] : []),
  { path: '*', element: <Navigate to="/home" replace /> },
];
