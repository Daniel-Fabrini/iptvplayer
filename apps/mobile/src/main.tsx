import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router-dom';
// One sans for the whole UI (Inter, self-hosted); Manrope 800 only for the PIPO wordmark.
import '@fontsource/manrope/800.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@nexus/ui/styles.css';
import './app.css';
import { routes } from './App';
import { DataProvider } from './data/DataContext';
import { directoryFallback } from './data/logoDirectory';
import { LocalizedUi } from './i18n/UiStrings';
import { DemoRepository, SourcesRepository, demoOptionsFromLocation } from './data/repository';
import { SourceManager } from './sources/SourceManager';
import { setImagePrimary, setImageRetry } from '@nexus/ui';
import { installSystemBack, nativeBridge, nativeFetch, NATIVE_FETCH_PATH } from './native/bridge';
import { installLicenseHook } from './state/license';

installSystemBack();
installLicenseHook();
// In the Android app, http:// artwork goes straight through the native shell (short timeouts, disk cache):
// the WebView would otherwise auto-upgrade it to https, which on many logo hosts hangs until a TLS timeout.
// https artwork that fails directly is fetched once more through the shell before the monogram is shown.
// A playlist logo that fails is replaced by the logo directory's, when it has one.
const viaShell = (u: string) => `${NATIVE_FETCH_PATH}?url=${encodeURIComponent(u)}&img=1`;
const isHttp = (u: string) => /^http:\/\//i.test(u);
setImagePrimary((src) => (nativeBridge() && isHttp(src) ? viaShell(src) : src));
setImageRetry((src) => {
  if (!/^https?:\/\//i.test(src)) return [];
  const dir = directoryFallback(src);
  const native = !!nativeBridge();
  const first = native && !isHttp(src) ? [viaShell(src)] : [];
  const dirFirst = dir ? (native && isHttp(dir) ? viaShell(dir) : dir) : undefined;
  const dirShell = dir && native && !isHttp(dir) ? [viaShell(dir)] : [];
  return [...first, ...(dirFirst ? [dirFirst] : []), ...dirShell];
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
