import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { act, create } from 'react-test-renderer';

import { useProjectCatalogNavigationGuard } from '../src/blocks/hr/tenant-templates/project-cost-catalog';
import { allowWorkspaceDraftNavigation } from '../src/blocks/hr/workspace/draft-navigation';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('project catalog router navigation preserves edits on cancel and blocks uncertain saves', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = (globalThis as any).window;
  const oldDocument = (globalThis as any).document;
  const oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let answer = false,
    confirms = 0;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => {
      confirms++;
      return answer;
    },
  });
  const root = createRootRoute();
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/' }),
    createRoute({ getParentRoute: () => root, path: '/next' }),
  ]);
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const router = createRouter({ routeTree, history });
  function Probe({ dirty, locked }: { dirty: boolean; locked: boolean }) {
    useProjectCatalogNavigationGuard(dirty, locked);
    return null;
  }
  let renderer: ReturnType<typeof create> | undefined;
  const show = (dirty: boolean, locked: boolean) => (
    <RouterContextProvider router={router}>
      <Probe dirty={dirty} locked={locked} />
    </RouterContextProvider>
  );
  try {
    await act(() => {
      renderer = create(show(true, false));
    });
    // TanStack's history intentionally skips blockers without a document (SSR).
    (globalThis as any).document = {};
    assert.equal(allowWorkspaceDraftNavigation(), false);
    assert.equal(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      false
    );
    assert.equal(confirms, 1);
    await act(async () => {
      history.push('/next');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/');
    assert.equal(confirms, 2);
    answer = true;
    assert.equal(allowWorkspaceDraftNavigation(), true);
    await act(async () => {
      history.push('/next');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/next');
    await act(() => renderer!.update(show(false, true)));
    await act(async () => {
      history.push('/');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/next');
    assert.equal(confirms, 4);
    assert.equal(allowWorkspaceDraftNavigation(), false);
    assert.equal(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      false
    );
    await act(() => renderer!.update(show(false, false)));
    assert.equal(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      true
    );
    assert.equal(allowWorkspaceDraftNavigation(), true);
    await act(async () => {
      history.push('/');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/');
  } finally {
    if (renderer) await act(() => renderer!.unmount());
    (globalThis as any).window = oldWindow;
    (globalThis as any).document = oldDocument;
    overwriteGetLocale(oldLocale);
  }
});
