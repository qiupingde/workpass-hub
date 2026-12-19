import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LeaveSourceAdjustments } from '../src/blocks/hr/payroll-adjustments/leave-source';
import { AdjustmentOperations } from '../src/blocks/hr/payroll-adjustments/use-adjustments';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('late or failed payroll correction previews cannot display an obsolete amount', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const pending: Array<(value: Response) => void> = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'leaveSource.list')
      return Response.json({ code: 0, data: { items: [], hasMore: false } });
    if (body.action === 'leaveSource.preview')
      return new Promise<Response>((resolve) => pending.push(resolve));
    throw new Error('Unexpected request');
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    const ctx = { userId: 'synthetic-user', companyId: 'synthetic-company' };
    const client = new QueryClient();
    const tree = (context: typeof ctx) => (
      <QueryClientProvider client={client}>
        <AdjustmentOperations
          ctx={context}
          canWrite
          accessLost={false}
          onRecovered={() => {}}
        >
          <LeaveSourceAdjustments ctx={context} selectedId="" />
        </AdjustmentOperations>
      </QueryClientProvider>
    );
    await act(async () => {
      renderer = create(tree(ctx));
    });
    const root = renderer!.root;
    const input = () => root.findAllByType('input')[0]!;
    const button = () =>
      root.findAllByType('button').find((b) => b.children.includes('Preview'))!;
    const output = () => JSON.stringify(renderer!.toJSON());
    const enter = async (value: string) =>
      act(async () =>
        input().props.onChange({
          target: { value },
          currentTarget: { value },
          nativeEvent: {},
        })
      );
    const preview = async () => act(async () => button().props.onClick());
    await enter('first');
    await preview();
    await enter('second');
    await act(async () =>
      pending.shift()!(
        Response.json({
          code: 0,
          data: {
            sourceFingerprint: 'old',
            preliminaryEstimate: { signedDeltaCents: -12000 },
          },
        })
      )
    );
    assert.doesNotMatch(output(), /120\.00/);
    await preview();
    await act(async () =>
      pending.shift()!(
        Response.json({
          code: 0,
          data: {
            sourceFingerprint: 'current',
            preliminaryEstimate: { signedDeltaCents: -6000 },
          },
        })
      )
    );
    assert.match(output(), /60\.00/);
    await preview();
    assert.doesNotMatch(output(), /60\.00/);
    await act(async () =>
      pending.shift()!(
        Response.json(
          { code: -1, message: 'Synthetic changed source' },
          { status: 409 }
        )
      )
    );
    assert.doesNotMatch(output(), /60\.00/);
    assert.match(output(), /Synthetic changed source/);
    await preview();
    await act(async () =>
      renderer!.update(tree({ ...ctx, companyId: 'another-company' }))
    );
    await act(async () =>
      pending.shift()!(
        Response.json({
          code: 0,
          data: {
            sourceFingerprint: 'old-company',
            preliminaryEstimate: { signedDeltaCents: -18000 },
          },
        })
      )
    );
    assert.doesNotMatch(output(), /180\.00/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
  }
});
