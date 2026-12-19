import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ReassignmentCandidateManager } from '../src/blocks/hr/leave-workspace/reassignment-candidate-manager';
import { reassignmentRecoveryCopy } from '../src/blocks/hr/leave-workspace/reassignment-recovery-copy';
import { allowWorkspaceDraftNavigation } from '../src/blocks/hr/workspace/draft-navigation';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { ProjectCatalogTestRouter } from './project-catalog-test-router';

test('reassignment recovery copy exists for every supported locale', () => {
  for (const locale of supportedLocales)
    for (const value of reassignmentRecoveryCopy(locale))
      assert.ok(value.trim());
});

test('lost reassignment response stays retryable after queue refresh and reuses exact request', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldWindow = globalThis.window,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => false,
  });
  const requests: any[] = [];
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      requests.push(JSON.parse(String(init.body)));
      if (requests.length === 1) throw Error('synthetic response loss');
      if (requests.length === 2)
        return Response.json({ code: -1, message: 'Changed' }, { status: 409 });
      return Response.json({ code: 0, data: { id: 'request' } });
    }
    return Response.json({ code: 0, data: { items: [], nextCursor: null } });
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(
    ['leave-reassign-discovery', 'manager', 'session', 'company'],
    { available: true }
  );
  client.setQueryData(
    ['leave-reassign-queue', 'manager', 'session', 'company', undefined],
    {
      items: [
        {
          id: 'request',
          version: 2,
          personName: 'Synthetic employee',
          applicantUserId: 'applicant',
          startOn: '2030-01-07',
          endOn: '2030-01-07',
          currentStep: 1,
          stepCount: 1,
          occupiedUserIds: [],
          unavailable: [{ id: 'task', name: 'Former approver' }],
        },
      ],
      nextCursor: null,
    }
  );
  let ui: ReactTestRenderer | undefined;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(predicate(), 'expected UI state');
  };
  const button = (label: string) =>
    ui!.root.findAllByType('button').find((b) => b.children.includes(label));
  try {
    await act(async () => {
      ui = create(
        <ProjectCatalogTestRouter>
          <QueryClientProvider client={client}>
            <ReassignmentCandidateManager
              companyId="company"
              userId="manager"
              sessionId="session"
              approvers={[
                {
                  userId: 'replacement',
                  name: 'Synthetic replacement',
                  role: 'hr',
                },
              ]}
            />
          </QueryClientProvider>
        </ProjectCatalogTestRouter>
      );
    });
    await act(async () => {
      ui!.root
        .findByType('select')
        .props.onChange({ target: { value: 'replacement' } });
    });
    await act(async () => {
      ui!.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Synthetic reason' } });
    });
    await act(async () => {
      button('Reassign')!.props.onClick();
    });
    await wait(() => !!button('Retry the same request'));
    await wait(() => ui!.root.findAllByType('select').length === 0);
    assert.equal(allowWorkspaceDraftNavigation(), false);
    assert.equal(
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      false
    );
    await act(async () => {
      button('Retry the same request')!.props.onClick();
    });
    await wait(
      () =>
        requests.length === 2 &&
        !!button('Retry the same request') &&
        !button('Retry the same request')!.props.disabled
    );
    assert.deepEqual(requests[1], requests[0]);
    await act(async () => {
      button('Stop retrying')!.props.onClick();
    });
    assert.ok(button('Retry the same request'));
    await act(async () => {
      button('Retry the same request')!.props.onClick();
    });
    await wait(
      () => requests.length === 3 && !button('Retry the same request')
    );
    assert.deepEqual(requests[2], requests[0]);
    assert.equal(allowWorkspaceDraftNavigation(), true);
  } finally {
    await act(async () => ui?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});

test('invalid success remains uncertain and a later permission denial hides sensitive details', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldWindow = globalThis.window,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  (globalThis as any).window = Object.assign(new EventTarget(), {
    confirm: () => false,
  });
  let posts = 0;
  globalThis.fetch = async (_url, init) => {
    if (init?.method === 'POST') {
      if (++posts === 1)
        return Response.json({ code: 0, data: { id: 'other-request' } });
      return Response.json(
        { code: -1, message: 'Access denied' },
        { status: 403 }
      );
    }
    return Response.json({ code: 0, data: { items: [], nextCursor: null } });
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  client.setQueryData(
    ['leave-reassign-discovery', 'manager', 'session', 'company'],
    { available: true }
  );
  client.setQueryData(
    ['leave-reassign-queue', 'manager', 'session', 'company', undefined],
    {
      items: [
        {
          id: 'request',
          version: 2,
          personName: 'Private synthetic name',
          applicantUserId: 'applicant',
          startOn: '2030-01-07',
          endOn: '2030-01-07',
          currentStep: 1,
          stepCount: 1,
          occupiedUserIds: [],
          unavailable: [{ id: 'task', name: 'Former approver' }],
        },
      ],
      nextCursor: null,
    }
  );
  let ui: ReactTestRenderer | undefined;
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(predicate(), 'expected UI state');
  };
  const button = (label: string) =>
    ui!.root.findAllByType('button').find((b) => b.children.includes(label));
  try {
    await act(async () => {
      ui = create(
        <ProjectCatalogTestRouter>
          <QueryClientProvider client={client}>
            <ReassignmentCandidateManager
              companyId="company"
              userId="manager"
              sessionId="session"
              approvers={[
                { userId: 'replacement', name: 'Replacement', role: 'hr' },
              ]}
            />
          </QueryClientProvider>
        </ProjectCatalogTestRouter>
      );
    });
    await act(async () => {
      ui!.root
        .findByType('select')
        .props.onChange({ target: { value: 'replacement' } });
    });
    await act(async () => {
      ui!.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Private synthetic reason' } });
    });
    await act(async () => {
      button('Reassign')!.props.onClick();
    });
    await wait(
      () =>
        !!button('Retry the same request') &&
        !button('Retry the same request')!.props.disabled
    );
    await act(async () => {
      button('Retry the same request')!.props.onClick();
    });
    await wait(() => posts === 2 && !button('Retry the same request'));
    assert.doesNotMatch(JSON.stringify(ui!.toJSON()), /Private synthetic/);
    assert.equal(allowWorkspaceDraftNavigation(), true);
  } finally {
    await act(async () => ui?.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    overwriteGetLocale(oldLocale);
  }
});
