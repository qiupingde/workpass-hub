import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SplitPlanDrafts } from '../src/blocks/hr/bank-export-workspace/split-plan-drafts';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('a denied refresh removes previously displayed payment draft details', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let denied = false;
  let release: (() => void) | undefined;
  globalThis.fetch = async () =>
    denied
      ? (await new Promise<void>((resolve) => {
          release = resolve;
        }),
        Response.json({ code: -1, message: 'Forbidden' }, { status: 403 }))
      : Response.json({
          code: 0,
          data: {
            active: {
              id: 'draft',
              version: 1,
              status: 'draft',
              paymentOn: '2030-01-01',
              amountCents: 12345,
              payrollVersion: 1,
              ruleId: 'rule',
              ruleVersion: 1,
              ruleRevision: 1,
              snapshot: {
                rule: { expectedAccounts: [] },
                allocations: [
                  { key: 'cash', method: 'cash', amountCents: 12345 },
                ],
              },
            },
            items: [
              {
                id: 'history',
                paymentOn: '2029-01-01',
                amountCents: 67890,
                ruleRevision: 1,
              },
            ],
            nextCursor: null,
          },
        });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let renderer: ReactTestRenderer | undefined;
  const wait = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
    assert.ok(check(), 'expected UI state');
  };
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <SplitPlanDrafts
            identityScope="synthetic-session"
            companyId="company"
            data={{ beneficiaries: [] } as any}
            payroll={{ id: 'payroll', personId: 'person', version: 1 } as any}
            preview={null}
            paymentOn="2030-01-01"
            canCreate
            busy={false}
            submit={async () => ({})}
          />
        </QueryClientProvider>
      );
    });
    await wait(() => JSON.stringify(renderer!.toJSON()).includes('123.45'));
    assert.match(JSON.stringify(renderer!.toJSON()), /678\.90/);
    denied = true;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = client.refetchQueries({ queryKey: ['hr-split-plans'] });
    });
    await wait(() => !!release);
    await wait(() => !JSON.stringify(renderer!.toJSON()).includes('123.45'));
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /678\.90/);
    await act(async () => {
      release!();
      await pending;
    });
    await wait(
      () => renderer!.root.findAllByProps({ role: 'alert' }).length > 0
    );
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /123\.45/);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /678\.90/);
    denied = false;
    await act(async () => {
      renderer!.root
        .findByProps({ role: 'alert' })
        .findByType('button')
        .props.onClick();
    });
    await wait(() => JSON.stringify(renderer!.toJSON()).includes('123.45'));
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    client.clear();
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
