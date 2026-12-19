import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  beginProjectTimeReportWrite,
  finishProjectTimeReportWrite,
  projectTimePendingKey,
  projectTimeReportKey,
} from '../src/blocks/hr/workspace/project-time-report-cache';

test('project report hides uncertain writes and refreshes only after all writes resolve', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const scope = { userId: 'user', sessionId: 'session', companyId: 'company' };
  const other = { ...scope, companyId: 'other' };
  let server = 180;
  let reads = 0;
  function View() {
    const pending = useQuery({
      queryKey: projectTimePendingKey(scope),
      queryFn: async (): Promise<string[]> => [],
      enabled: false,
      initialData: [],
      gcTime: Infinity,
    });
    const report = useQuery({
      queryKey: [...projectTimeReportKey(scope), 'date'],
      queryFn: async () => {
        reads++;
        return server;
      },
      enabled: pending.data.length === 0,
    });
    return (
      <span>
        {pending.data.length
          ? 'blocked'
          : report.isFetching
            ? 'loading'
            : String(report.data)}
      </span>
    );
  }
  let renderer: ReactTestRenderer | undefined;
  const wait = async (value: string) => {
    for (
      let i = 0;
      i < 100 && renderer?.root.findByType('span').children[0] !== value;
      i++
    )
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.equal(renderer?.root.findByType('span').children[0], value);
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <View />
        </QueryClientProvider>
      );
    });
    await wait('180');
    await act(async () => {
      beginProjectTimeReportWrite(client, scope, 'one');
      beginProjectTimeReportWrite(client, scope, 'two');
    });
    await wait('blocked');
    server = 170;
    await act(async () => {
      finishProjectTimeReportWrite(client, scope, 'one');
      finishProjectTimeReportWrite(client, other, 'two');
    });
    await wait('blocked');
    assert.deepEqual(client.getQueryData(projectTimePendingKey(scope)), [
      'two',
    ]);
    await act(async () => {
      finishProjectTimeReportWrite(client, scope, 'two');
    });
    await wait('170');
    assert.ok(reads >= 2);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
  }
});
