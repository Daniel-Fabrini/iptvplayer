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
import { LocalizedUi } from './i18n/UiStrings';
import { DemoRepository, SourcesRepository, demoOptionsFromLocation } from './data/repository';
import { SourceManager } from './sources/SourceManager';
import { installSystemBack, nativeFetch } from './native/bridge';
import { installMatchday } from './matchday/runtime';

installSystemBack();
installMatchday();

// Hash routing keeps the static build deployable anywhere without server rewrites.
const router = createHashRouter(routes);
const repository = new SourcesRepository(new SourceManager({ fetch: nativeFetch() }), new DemoRepository(demoOptionsFromLocation()));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DataProvider repository={repository}>
      <LocalizedUi>
        <div className="app-frame">
          <RouterProvider router={router} />
        </div>
      </LocalizedUi>
    </DataProvider>
  </StrictMode>,
);
