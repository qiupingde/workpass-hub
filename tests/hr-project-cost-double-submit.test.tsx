import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProjectCostCatalog } from '../src/blocks/hr/tenant-templates/project-cost-catalog';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('synchronous duplicate submissions send only one catalog mutation', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  let writes = 0,
    finish!: (value: Response) => void;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      writes++;
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    return Response.json({ code: 0, data: { items: [], nextCursor: null } });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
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
    for (
      let i = 0;
      i < 100 && !renderer!.root.findAllByType('form').length;
      i++
    ) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const inputs = renderer!.root.findAllByType('input');
    await act(async () => {
      inputs[0].props.onChange({ target: { value: 'P-DOUBLE' } });
      inputs[1].props.onChange({ target: { value: 'Synthetic project' } });
    });
    const form = renderer!.root.findByType('form');
    await act(async () => {
      form.props.onSubmit({ preventDefault() {} });
      form.props.onSubmit({ preventDefault() {} });
    });
    assert.equal(writes, 1);
    await act(async () => {
      finish(Response.json({ code: 0, data: { id: 'new', version: 1 } }));
    });
  } finally {
    if (renderer) await act(() => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
