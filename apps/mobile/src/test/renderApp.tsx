import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { routes } from '../App';
import { DataProvider } from '../data/DataContext';
import { DemoRepository, type ContentRepository } from '../data/repository';

export function renderApp(path = '/', repository: ContentRepository = new DemoRepository({ latency: 0, fail: false })) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(<DataProvider repository={repository}><RouterProvider router={router} /></DataProvider>);
  return { ...utils, router };
}
