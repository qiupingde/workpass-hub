import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  projectCatalogText,
  ProjectCostCatalog,
} from '../src/blocks/hr/tenant-templates/project-cost-catalog';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { localizeHrError } from '../src/server/hr/error-localization';
import { hrDictionary, hrTextKey } from '../src/server/hr/localized-text';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('all supported languages have project catalog controls', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 25; i++) {
      const text = projectCatalogText(locale, i);
      assert.ok(typeof text === 'string' && text.trim(), `${locale}:${i}`);
      if (locale !== 'en' && i === 1)
        assert.notEqual(text, projectCatalogText('en', i), `${locale}:${i}`);
    }
});

test('project catalog errors are localized in every supported language', () => {
  for (const message of [
    'Project catalog changed. Refresh and try again.',
    'This project and work group are already linked.',
    'Project catalog record not found.',
    'Project catalog identity cannot be changed.',
    'Invalid project catalog filter.',
  ])
    for (const locale of supportedLocales) {
      const translation = hrDictionary(locale)[hrTextKey(message)];
      assert.ok(translation, `${locale}:${message}`);
      assert.equal(localizeHrError(new Error(message), locale), translation);
    }
});

test('catalog form retries an uncertain save with the same operation key', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const sent: any[] = [];
  let saved = false;
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      const data = JSON.parse(String(init.body));
      sent.push(data);
      if (sent.length === 1) throw Error('synthetic response lost');
      saved = true;
      return Response.json({ code: 0, data: { id: 'p1', version: 1 } });
    }
    const kind = new URL(String(url), 'http://127.0.0.1').searchParams.get(
      'kind'
    );
    return Response.json({
      code: 0,
      data: {
        items:
          kind === 'project' && saved
            ? [
                {
                  id: 'p1',
                  version: 1,
                  status: 'active',
                  code: 'P1',
                  name: 'Example',
                  nameTranslations: {},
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
    assert.ok(f(), 'Expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <ProjectCatalogTestRouter>
          <QueryClientProvider client={client}>
            <ProjectCostCatalog
              userId="user"
              sessionId="session"
              companyId="company"
            />
          </QueryClientProvider>
        </ProjectCatalogTestRouter>
      );
    });
    const root = renderer!.root;
    const button = (text: string) =>
      root.findAllByType('button').find((b) => b.children.includes(text));
    await wait(() => !!button('Save'));
    const inputs = root.findAllByType('input');
    await act(async () => {
      inputs[0].props.onChange({ target: { value: 'p1' } });
      inputs[1].props.onChange({ target: { value: 'Example' } });
    });
    await act(async () =>
      root.findByType('form').props.onSubmit({ preventDefault() {} })
    );
    await wait(() => !!button('Retry the same save'));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].data.code, 'P1');
    await act(async () => button('Retry the same save')!.props.onClick());
    await wait(
      () => saved && JSON.stringify(renderer!.toJSON()).includes('Example')
    );
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0]);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('editing a shared group identifies its linked projects and clears on cancel', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const rows: Record<string, unknown[]> = {
    project: [
      { id: 'p1', name: 'North', status: 'active', version: 1 },
      { id: 'p2', name: 'South', status: 'archived', version: 1 },
      { id: 'p3', name: 'Other', status: 'active', version: 1 },
    ],
    group: [
      { id: 'g1', code: 'G1', name: 'Shared', status: 'active', version: 1 },
      { id: 'g2', code: 'G2', name: 'Empty', status: 'active', version: 1 },
    ],
    link: [
      {
        id: 'l1',
        projectId: 'p1',
        groupId: 'g1',
        status: 'active',
        version: 1,
      },
      {
        id: 'l2',
        projectId: 'p2',
        groupId: 'g1',
        status: 'archived',
        version: 1,
      },
      {
        id: 'l3',
        projectId: 'p3',
        groupId: 'other',
        status: 'active',
        version: 1,
      },
    ],
    job: [],
  };
  globalThis.fetch = async (url) =>
    Response.json({
      code: 0,
      data: {
        items:
          rows[
            new URL(String(url), 'http://127.0.0.1').searchParams.get('kind')!
          ] ?? [],
        nextCursor: null,
      },
    });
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
      i < 100 && !renderer!.root.findAllByType('select').length;
      i++
    )
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    const root = renderer!.root;
    await act(async () =>
      root
        .findAllByType('select')[0]
        .props.onChange({ target: { value: 'group' } })
    );
    await act(async () =>
      root
        .findAllByType('button')
        .find((b) => b.children.includes('Edit'))!
        .props.onClick()
    );
    const note = root.findByProps({ role: 'note' });
    assert.match(
      JSON.stringify(note.findAllByType('p').map((p) => p.children)),
      /last load/
    );
    const names = note
      .findAllByType('li')
      .map((item) => item.children.join(''));
    assert.deepEqual(names, ['North', 'South']);
    await act(async () =>
      root
        .findAllByType('button')
        .find((b) => b.children.includes('Cancel'))!
        .props.onClick()
    );
    assert.equal(root.findAllByProps({ role: 'note' }).length, 0);
    await act(async () =>
      root
        .findAllByType('button')
        .filter((b) => b.children.includes('Edit'))[1]
        .props.onClick()
    );
    const emptyNote = root.findByProps({ role: 'note' });
    assert.equal(emptyNote.findAllByType('li').length, 0);
    assert.match(
      JSON.stringify(emptyNote.findAllByType('p').map((p) => p.children)),
      /No linked projects/
    );
    assert.match(
      JSON.stringify(emptyNote.findAllByType('p').map((p) => p.children)),
      /last load/
    );
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
