import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { LeaveSourceAdjustments } from '../src/blocks/hr/payroll-adjustments/leave-source';
import { AdjustmentOperations } from '../src/blocks/hr/payroll-adjustments/use-adjustments';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('switching correction records removes stale details and ignores late responses', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch,
    originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const pending = new Map<string, (response: Response) => void>();
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'leaveSource.list')
      return Response.json({
        code: 0,
        data: {
          items: [
            { id: 'a', requestId: 'List A', status: 'draft' },
            { id: 'b', requestId: 'List B', status: 'draft' },
          ],
          hasMore: false,
        },
      });
    if (body.action === 'leaveSource.detail')
      return new Promise<Response>((resolve) =>
        pending.set(body.data.id, resolve)
      );
    throw new Error('Unexpected request');
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    const ctx = { userId: 'user', companyId: 'company' };
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={new QueryClient()}>
          <AdjustmentOperations
            ctx={ctx}
            canWrite
            accessLost={false}
            onRecovered={() => {}}
          >
            <LeaveSourceAdjustments ctx={ctx} selectedId="" />
          </AdjustmentOperations>
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    const click = async (label: string) =>
      act(async () =>
        root
          .findAllByType('button')
          .find((b) => b.children.includes(label))!
          .props.onClick()
      );
    const output = () => JSON.stringify(renderer!.toJSON());
    const result = (id: string, name: string, cents: number) =>
      Response.json({
        code: 0,
        data: {
          id,
          requestId: name,
          status: 'approved',
          postingId: null,
          currentSettlement: null,
          preliminaryEstimate: { signedDeltaCents: cents },
          sourceReturns: [],
        },
      });
    await click('List A');
    await click('List B');
    await act(async () => pending.get('b')!(result('b', 'Detail B', -20000)));
    assert.match(output(), /Detail B/);
    assert.match(output(), /200\.00/);
    await act(async () => pending.get('a')!(result('a', 'Detail A', -10000)));
    assert.doesNotMatch(output(), /Detail A|100\.00/);
    assert.match(output(), /Detail B/);
    await click('List A');
    assert.doesNotMatch(output(), /Detail B|200\.00/);
    await act(async () =>
      pending.get('a')!(
        Response.json(
          { code: -1, message: 'Synthetic access changed' },
          { status: 409 }
        )
      )
    );
    assert.doesNotMatch(output(), /Detail A|Detail B/);
    assert.match(output(), /Synthetic access changed/);
    await click('List A');
    await act(async () =>
      pending.get('a')!(result('b', 'Wrong record', -30000))
    );
    assert.doesNotMatch(output(), /Wrong record|300\.00/);
    await click('List A');
    await act(async () => pending.get('a')!(result('a', 'Detail A', -10000)));
    assert.match(output(), /Detail A/);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    overwriteGetLocale(originalLocale);
  }
});

test('after a correction write the old detail stays hidden until the selected record reloads', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const oldWindow = (globalThis as any).window,
    oldStorage = (globalThis as any).sessionStorage;
  const memory = new Map<string, string>();
  (globalThis as any).window = {
    location: { origin: 'http://localhost', search: '' },
  };
  (globalThis as any).sessionStorage = {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => memory.set(k, v),
    removeItem: (k: string) => memory.delete(k),
  };
  overwriteGetLocale(() => 'en');
  const details: Array<(r: Response) => void> = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.action === 'leaveSource.list')
      return Response.json({
        code: 0,
        data: {
          items: [{ id: 'a', requestId: 'List A', status: 'draft' }],
          hasMore: false,
        },
      });
    if (body.action === 'leaveSource.detail')
      return new Promise<Response>((resolve) => details.push(resolve));
    if (body.action === 'leaveSource.draft.cancel')
      return Response.json({
        code: 0,
        data: { entity: 'adjustment', id: 'a', caseId: 'a', version: 2 },
      });
    throw new Error('Unexpected request');
  };
  let renderer: ReactTestRenderer | undefined;
  try {
    const ctx = { userId: 'user', companyId: 'company' };
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={new QueryClient()}>
          <AdjustmentOperations
            ctx={ctx}
            canWrite
            accessLost={false}
            onRecovered={() => {}}
          >
            <LeaveSourceAdjustments ctx={ctx} selectedId="" />
          </AdjustmentOperations>
        </QueryClientProvider>
      );
    });
    const root = renderer!.root;
    const button = (label: string) =>
      root.findAllByType('button').find((b) => b.children.includes(label))!;
    const data = (status: string) =>
      Response.json({
        code: 0,
        data: {
          id: 'a',
          requestId: 'Current A',
          status,
          version: 1,
          canApprove: false,
          postingId: null,
          currentSettlement: null,
          sourceReturns: [],
        },
      });
    await act(async () => button('List A').props.onClick());
    await act(async () => details.shift()!(data('draft')));
    await act(async () =>
      root.findByType('textarea').props.onChange({
        target: { value: 'Synthetic reason' },
        currentTarget: { value: 'Synthetic reason' },
        nativeEvent: {},
      })
    );
    await act(async () =>
      root
        .findByProps({ type: 'checkbox' })
        .props.onChange({ target: { checked: true } })
    );
    await act(async () => button('Cancel draft').props.onClick());
    assert.equal(details.length, 1);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Current A/);
    await act(async () => details.shift()!(data('cancelled')));
    assert.match(JSON.stringify(renderer!.toJSON()), /Current A/);
    assert.equal(root.findAllByType('textarea').length, 0);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = oldFetch;
    (globalThis as any).window = oldWindow;
    (globalThis as any).sessionStorage = oldStorage;
    overwriteGetLocale(oldLocale);
  }
});
