import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useBankExports } from '../src/blocks/hr/bank-export-workspace/use-bank-exports';

test('bank data is fetched again and hidden when the same user starts a new session', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch;
  let bankRequests = 0;
  let release: (() => void) | undefined;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/hr/mobile'))
      return Response.json({
        code: 0,
        data: { company: { id: 'c', name: 'Company' }, companies: [] },
      });
    bankRequests++;
    const request = bankRequests;
    if (request === 2)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    return Response.json({
      code: 0,
      data: {
        marker: request === 1 ? 'private-first-session' : 'second-session',
        permissions: [],
      },
    });
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const session = (id: string) =>
    ({
      isPending: false,
      error: null,
      data: { user: { id: 'same-user' }, session: { id } },
    }) as any;
  function Probe({ id }: { id: string }) {
    const model = useBankExports(session(id));
    return (
      <div>
        {model.query.isFetching ? 'loading' : (model.query.data as any)?.marker}
      </div>
    );
  }
  let renderer: ReactTestRenderer | undefined;
  const render = (id: string) => (
    <QueryClientProvider client={client}>
      <Probe id={id} />
    </QueryClientProvider>
  );
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(check());
  };
  try {
    await act(async () => {
      renderer = create(render('session-a'));
    });
    await wait(() =>
      JSON.stringify(renderer!.toJSON()).includes('private-first-session')
    );
    await act(async () => {
      renderer!.update(render('session-b'));
    });
    assert.ok(
      !JSON.stringify(renderer!.toJSON()).includes('private-first-session')
    );
    await wait(() => !!release);
    await act(async () => {
      release!();
    });
    await wait(() =>
      JSON.stringify(renderer!.toJSON()).includes('second-session')
    );
    assert.equal(bankRequests, 2);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
  }
});
