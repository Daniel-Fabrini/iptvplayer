import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { routes } from '../App';
import { DataProvider } from '../data/DataContext';
import { LocalizedUi } from '../i18n/UiStrings';
import { DemoRepository, SourcesRepository, type ContentRepository } from '../data/repository';
import { SourceManager } from '../sources/SourceManager';

export function renderApp(path = '/', repository: ContentRepository = new SourcesRepository(new SourceManager(), new DemoRepository({ latency: 0, fail: false }))) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(<DataProvider repository={repository}><LocalizedUi><RouterProvider router={router} /></LocalizedUi></DataProvider>);
  return { ...utils, router };
}
