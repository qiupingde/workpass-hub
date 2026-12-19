import type { ReactNode } from 'react';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';

export function ProjectCatalogTestRouter({
  children,
}: {
  children: ReactNode;
}) {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  return (
    <RouterContextProvider router={router}>{children}</RouterContextProvider>
  );
}
