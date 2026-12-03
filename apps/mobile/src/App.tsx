import { useEffect, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, type RouteObject } from 'react-router-dom';
import { Spinner, TabBar, type TabItem } from '@nexus/ui';
import { Splash } from './screens/Splash';
import { Home } from './screens/Home';
import { LiveTv } from './screens/LiveTv';
import { Cinema } from './screens/Cinema';
import { Sources } from './screens/Sources';
import { AddSource } from './screens/AddSource';
import { installRemoteNavigation } from './layout/remoteNavigation';

export const TABS: readonly TabItem[] = [
  { key: 'home', label: 'Home', icon: 'home', href: '#/home' },
  { key: 'live', label: 'Live TV', icon: 'live', href: '#/live' },
  { key: 'cinema', label: 'Cinema', icon: 'cinema', href: '#/cinema' },
];

function AppShell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const active = TABS.find((t) => pathname.startsWith(`/${t.key}`))?.key;
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => (mainRef.current ? installRemoteNavigation(mainRef.current) : undefined), []);
  return (
    <div className="shell">
      <main className="shell__content" id="main" ref={mainRef}>
        <Outlet />
      </main>
      <TabBar items={TABS} activeKey={active} onNavigate={(t) => navigate(t.href.slice(1))} />
    </div>
  );
}

export const routes: RouteObject[] = [
  { path: '/', element: <Splash /> },
  {
    element: <AppShell />,
    children: [
      { path: '/home', element: <Home /> },
      { path: '/live', element: <LiveTv /> },
      { path: '/cinema', element: <Cinema /> },
      { path: '/sources', element: <Sources /> },
      { path: '/sources/new', element: <AddSource /> },
    ],
  },
  // Lazy: keeps hls.js (~400 kB) out of the initial bundle.
  {
    path: '/player/:kind/:id',
    hydrateFallbackElement: <div className="player player--center"><Spinner size={40} /></div>,
    lazy: () => import('./player/PlayerScreen').then((m) => ({ Component: m.PlayerScreen })),
  },
  // Design-system gallery: development builds only (not part of the shipped app).
  ...(import.meta.env.DEV ? [{ path: '/components', lazy: () => import('./screens/ComponentGallery').then((m) => ({ Component: m.ComponentGallery })) }] : []),
  { path: '*', element: <Navigate to="/home" replace /> },
];
