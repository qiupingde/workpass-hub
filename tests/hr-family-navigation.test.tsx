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

import {
  familyNavigationNotice,
  familyRecoveryNotice,
  useFamilyCorrectionNavigationGuard,
} from '../src/blocks/hr/profile-change/family-navigation-guard';
import { allowWorkspaceDraftNavigation } from '../src/blocks/hr/workspace/draft-navigation';
import { supportedLocales } from '../src/config/locale';

test('family navigation notice exists in every supported language', () => {
  for (const locale of supportedLocales) {
    assert.ok(familyNavigationNotice(locale).trim());
    assert.ok(familyRecoveryNotice(locale).trim());
  }
});

test('family draft blocks app navigation and workspace changes until resolved', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldWindow = (globalThis as any).window,
    oldDocument = (globalThis as any).document;
  (globalThis as any).window = new EventTarget();
  const root = createRootRoute();
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/' }),
    createRoute({ getParentRoute: () => root, path: '/next' }),
  ]);
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const router = createRouter({ routeTree, history });
  function Probe({ locked }: { locked: boolean }) {
    useFamilyCorrectionNavigationGuard(locked);
    return null;
  }
  const show = (locked: boolean) => (
    <RouterContextProvider router={router}>
      <Probe locked={locked} />
    </RouterContextProvider>
  );
  let renderer: ReturnType<typeof create> | undefined;
  try {
    await act(() => {
      renderer = create(show(true));
    });
    (globalThis as any).document = {};
    assert.equal(allowWorkspaceDraftNavigation(), false);
    await act(async () => {
      history.push('/next');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/');
    await act(() => renderer!.update(show(false)));
    assert.equal(allowWorkspaceDraftNavigation(), true);
    await act(async () => {
      history.push('/next');
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(history.location.pathname, '/next');
  } finally {
    if (renderer) await act(() => renderer!.unmount());
    (globalThis as any).window = oldWindow;
    (globalThis as any).document = oldDocument;
  }
});
