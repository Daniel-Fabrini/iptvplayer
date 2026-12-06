import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@nexus/ui/styles.css';
import './app.css';
import { routes } from './App';
import { DataProvider } from './data/DataContext';
import { directoryFallback } from './data/logoDirectory';
import { LocalizedUi } from './i18n/UiStrings';
import { DemoRepository, SourcesRepository, demoOptionsFromLocation } from './data/repository';
import { SourceManager } from './sources/SourceManager';
import { setImageRetry } from '@nexus/ui';
import { installSystemBack, nativeBridge, nativeFetch, NATIVE_FETCH_PATH } from './native/bridge';
import { installLicenseHook } from './state/license';

installSystemBack();
installLicenseHook();
// In the Android app, artwork that fails directly (http:// upgraded to https, servers rejecting the
// WebView) is fetched once more through the native shell before the monogram is shown.
// A playlist logo that fails is replaced by the logo directory's, when it has one.
const viaShell = (u: string) => `${NATIVE_FETCH_PATH}?url=${encodeURIComponent(u)}`;
setImageRetry((src) => {
  if (!/^https?:\/\//i.test(src)) return [];
  const dir = directoryFallback(src);
  const native = !!nativeBridge();
  return [...(native ? [viaShell(src)] : []), ...(dir ? [dir] : []), ...(dir && native ? [viaShell(dir)] : [])];
});
const logoFetch = (u: string) => (nativeFetch() ?? ((x: string) => fetch(x)))(u);

// Hash routing keeps the static build deployable anywhere without server rewrites.
const router = createHashRouter(routes);
const repository = new SourcesRepository(new SourceManager({ fetch: nativeFetch() }), new DemoRepository(demoOptionsFromLocation()));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DataProvider repository={repository} logoFetch={logoFetch}>
      <LocalizedUi>
        <div className="app-frame">
          <RouterProvider router={router} />
        </div>
      </LocalizedUi>
    </DataProvider>
  </StrictMode>,
);
