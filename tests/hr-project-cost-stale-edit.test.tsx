import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ProjectCostCatalog } from '../src/blocks/hr/tenant-templates/project-cost-catalog';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('a changed catalog record keeps the draft but blocks stale submission until reopened', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale,
    oldWindow = globalThis.window;
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => true,
  });
  overwriteGetLocale(() => 'en');
  let group = {
    id: 'g',
    code: 'G',
    name: 'Original',
    status: 'active',
    version: 1,
  };
  let links: any[] = [],
    writes = 0,
    visible = true;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      writes++;
      return Response.json({ code: 0, data: { id: 'g' } });
    }
    const kind = new URL(String(url), 'http://127.0.0.1').searchParams.get(
      'kind'
    );
    return Response.json({
      code: 0,
      data: {
        items:
          kind === 'group'
            ? visible
              ? [group]
              : []
            : kind === 'link'
              ? links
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
  const button = (name: string) =>
    renderer!.root
      .findAllByType('button')
      .find((x) => x.children.includes(name))!;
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
    await wait(() => renderer!.root.findAllByType('select').length > 0);
    await act(async () => {
      renderer!.root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'group' } });
    });
    await act(async () => {
      button('Edit').props.onClick();
    });
    await act(async () => {
      renderer!.root
        .findAllByType('input')
        .find((x) => x.props.value === 'Original')!
        .props.onChange({ target: { value: 'My draft' } });
    });
    links = [
      { id: 'l', groupId: 'g', projectId: 'p', status: 'active', version: 1 },
    ];
    await act(async () => {
      await client.refetchQueries({ queryKey: ['project-cost-catalog'] });
    });
    await wait(() => !button('Save').props.disabled);
    assert.equal(renderer!.root.findAllByProps({ role: 'alert' }).length, 0);
    group = { ...group, name: 'Changed elsewhere', version: 2 };
    await act(async () => {
      await client.refetchQueries({ queryKey: ['project-cost-catalog'] });
    });
    await wait(() => !!button('Save').props.disabled);
    assert.match(JSON.stringify(renderer!.toJSON()), /Your draft is kept/);
    assert.ok(
      renderer!.root
        .findAllByType('input')
        .some((x) => x.props.value === 'My draft')
    );
    await act(async () => {
      renderer!.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(writes, 0);
    await act(async () => {
      button('Cancel').props.onClick();
      button('Edit').props.onClick();
    });
    assert.ok(
      renderer!.root
        .findAllByType('input')
        .some((x) => x.props.value === 'Changed elsewhere')
    );
    assert.equal(button('Save').props.disabled, false);
    visible = false;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['project-cost-catalog'] });
    });
    await wait(() => !!button('Save').props.disabled);
    assert.match(
      JSON.stringify(renderer!.toJSON()),
      /no longer in the loaded list/
    );
    assert.ok(
      renderer!.root
        .findAllByType('input')
        .some((x) => x.props.value === 'Changed elsewhere')
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
    (globalThis as any).window = oldWindow;
  }
});
