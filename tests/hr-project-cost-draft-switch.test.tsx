import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProjectCostCatalog } from '../src/blocks/hr/tenant-templates/project-cost-catalog';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('switching a catalog type or record asks before discarding an unsaved draft', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  overwriteGetLocale(() => 'en');
  let approved = false,
    confirmations = 0;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => {
      confirmations++;
      return approved;
    },
  });
  globalThis.fetch = async (url) => {
    const kind = new URL(String(url), 'http://localhost').searchParams.get(
      'kind'
    );
    return Response.json({
      code: 0,
      data: {
        items:
          kind === 'project'
            ? [
                {
                  id: 'p1',
                  code: 'P1',
                  name: 'North',
                  version: 1,
                  status: 'active',
                },
                {
                  id: 'p2',
                  code: 'P2',
                  name: 'South',
                  version: 1,
                  status: 'active',
                },
              ]
            : [],
        nextCursor: null,
      },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (f: () => boolean) => {
    for (let i = 0; i < 100 && !f(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(f(), 'expected UI state');
  };
  const edits = () =>
    renderer!.root
      .findAllByType('button')
      .filter((b) => b.children.includes('Edit'));
  const field = (value: string) =>
    renderer!.root.findAllByType('input').find((x) => x.props.value === value)!;
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <QueryClientProvider client={client}>
            <ProjectCostCatalog userId="u" sessionId="s" companyId="c" />
          </QueryClientProvider>
        </ProjectCatalogTestRouter>
      );
    });
    await wait(() => edits().length === 2);
    await act(async () => {
      edits()[0].props.onClick();
    });
    assert.equal(confirmations, 0);
    await act(async () => {
      field('North').props.onChange({ target: { value: 'Unsaved draft' } });
    });
    assert.equal(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      false
    );
    await act(async () => {
      edits()[1].props.onClick();
    });
    assert.equal(confirmations, 1);
    assert.ok(field('Unsaved draft'));
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'group' } });
    });
    assert.equal(confirmations, 2);
    assert.ok(field('Unsaved draft'));
    await act(async () => {
      renderer!.root
        .findAllByType('button')
        .find((b) => b.children.includes('Cancel'))!
        .props.onClick();
    });
    assert.equal(confirmations, 3);
    assert.ok(field('Unsaved draft'));
    approved = true;
    await act(async () => {
      edits()[1].props.onClick();
    });
    assert.equal(confirmations, 4);
    assert.ok(field('South'));
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'group' } });
    });
    assert.equal(confirmations, 4);
    assert.equal(
      renderer!.root.findAllByType('select')[0].props.value,
      'group'
    );
    await act(async () => {
      renderer!.root
        .findAllByType('input')
        .find((x) => x.props.value === '')!
        .props.onChange({ target: { value: 'NEW' } });
    });
    approved = false;
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'project' } });
    });
    assert.equal(confirmations, 5);
    assert.ok(field('NEW'));
    assert.equal(
      renderer!.root.findAllByType('select')[0].props.value,
      'group'
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    (globalThis as any).window = oldWindow;
  }
});
