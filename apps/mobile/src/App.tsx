import { useEffect, useLayoutEffect, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useNavigationType, type RouteObject } from 'react-router-dom';
import { Spinner, TabBar } from '@nexus/ui';
import { Splash } from './screens/Splash';
import { Home } from './screens/Home';
import { Welcome } from './screens/Welcome';
import { LiveTv } from './screens/LiveTv';
import { Cinema } from './screens/Cinema';
import { Series } from './screens/Series';
import { Guide } from './screens/Guide';
import { Sports } from './screens/Sports';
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
import { SportsSettings } from './screens/SportsSettings';
import { ParentalSettings } from './screens/ParentalSettings';
import { Backup } from './screens/Backup';
import { PlayerSettings } from './screens/PlayerSettings';
import { Organize } from './screens/Organize';
import { CustomGroupEditor, CustomGroups } from './screens/CustomGroups';
import { GroupRules } from './screens/GroupRules';
import { Cleanup } from './screens/Cleanup';
import { Reminders } from './screens/Reminders';
import { SearchScreen } from './screens/search/SearchScreen';
import { useParental } from './state/parentalPin';
import { pruneRecentSearches } from './state/recentSearches';
import { pruneProfileData } from './state/profileScope';
import { ReminderAgent } from './layout/ReminderAgent';
import { useT } from './i18n';
import { LicenseGate } from './layout/License';
import { OfflineBanner, RouteError } from './layout/LibraryStates';
import { installRemoteNavigation, remoteRouteChanged } from './layout/remoteNavigation';
import { AppHeader, BOTTOM_TABS, sectionOf } from './layout/AppHeader';

/** Scroll offset of `<main>` per history entry (survives the player, which is outside the shell). */
const scrollMemory = new Map<string, number>();

function AppShell() {
  const navigate = useNavigate();
  const t = useT();
  const location = useLocation();
  const { pathname } = location;
  const active = sectionOf(pathname);
  const tabs = BOTTOM_TABS.map((x) => ({ ...x, label: t(x.label) }));
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => (mainRef.current ? installRemoteNavigation(mainRef.current) : undefined), []);
  // A profile deleted by any path takes its recent searches and its per-profile data (favourites, history, lists,
  // reminders, follows) with it; the main profile's own keys are never pruned, and nothing while profiles are unreadable.
  const { profiles, profilesUnreadable } = useParental();
  useEffect(() => {
    if (profilesUnreadable || !profiles.length) return;
    const ids = profiles.map((p) => p.id);
    pruneRecentSearches(ids);
    pruneProfileData(ids);
  }, [profiles, profilesUnreadable]);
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
      <AppHeader active={active} />
      <main className="shell__content" id="main" ref={mainRef} data-nav-zone="main">
        <LicenseGate />
      </main>
      <ReminderAgent />
      <OfflineBanner />
      <TabBar items={tabs} activeKey={active} onNavigate={(x) => navigate(x.href.slice(1))} />
    </div>
  );
}

/**
 * Crash fallback (Module 10): a screen that throws while rendering, or whose code fails to load, shows RouteError instead
 * of the router's developer page. Inside the shell (the pathless route below) the header and tab bar stay usable.
 */
export const routes: RouteObject[] = [
  { path: '/', element: <Splash />, errorElement: <RouteError standalone /> },
  {
    element: <AppShell />,
    errorElement: <RouteError standalone />,
    children: [{ errorElement: <RouteError />, children: [
      { path: '/home', element: <Home /> },
      { path: '/welcome', element: <Welcome /> },
      { path: '/live', element: <LiveTv /> },
      { path: '/cinema', element: <Cinema /> },
      { path: '/series', element: <Series /> },
      { path: '/guide', element: <Guide /> },
      { path: '/sports', element: <Sports /> },
      { path: '/search', element: <SearchScreen /> },
      { path: '/settings', element: <Settings /> },
      { path: '/settings/about', element: <About /> },
      { path: '/settings/sports', element: <SportsSettings /> },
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
    ] }],
  },
  // Lazy: keeps hls.js (~400 kB) out of the initial bundle.
  // The player is outside the shell: the same licence gate applies (paywall once a production trial is over).
  {
    element: <LicenseGate />,
    errorElement: <RouteError standalone />,
    children: [{
      path: '/player/:kind/:id',
      errorElement: <RouteError standalone />,
      hydrateFallbackElement: <div className="player player--center"><Spinner size={40} /></div>,
      lazy: () => import('./player/PlayerScreen').then((m) => ({ Component: m.PlayerScreen })),
    }],
  },
  // Design-system gallery: development builds only (not part of the shipped app).
  ...(import.meta.env.DEV ? [{ path: '/components', lazy: () => import('./screens/ComponentGallery').then((m) => ({ Component: m.ComponentGallery })) }] : []),
  { path: '*', element: <Navigate to="/home" replace /> },
];
